'use strict';
const crypto = require('crypto');
const path = require('path');
const C = require('./config');

const hash = (s) => crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 12);
const points = (steps, v) => (steps.find(([min]) => v >= min) || [0, 0])[1];
const EDITS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

function newState() {
  return { offset: 0, seq: 0, turns: 0, tokens: 0, maxTokens: 0, window: 0, compactLimit: 0,
    compactions: 0, pending: {}, recent: [], lastWarn: null };
}

// A person saying no is not the model failing.
function isRefusal(text) {
  return /doesn't want to (proceed|take this action)|request interrupted|tool use was rejected|permission to use .* denied|denied by/i.test(text);
}

// Last non-empty line carries the message in tracebacks; digits vary between runs.
function errorSignature(text) {
  const lines = String(text).replace(/<\/?tool_use_error>/g, '').split('\n').map((l) => l.trim())
    .filter((l) => l && !/^Exit code \d+$/i.test(l));
  if (!lines.length) return null;
  return hash(lines[lines.length - 1].replace(/\d+/g, 'N').slice(0, 200));
}

function label(name, input) {
  if (input.file_path) return `${name} ${path.win32.basename(input.file_path)}`;
  if (typeof input.command === 'string') {
    // Program name only: full commands may contain secrets and state is written to disk.
    const word = input.command.trim().split(/\s+/)[0] || '';
    return `${name} ${/^[\w./\\:-]{1,40}$/.test(word) ? path.win32.basename(word) : ''}`.trim();
  }
  return name;
}

function toolStart(state, id, name, input = {}) {
  const file = input.file_path || input.notebook_path;
  const t = { id, key: hash(name + JSON.stringify(input)), label: label(name, input) };
  if (file) t.file = hash(path.win32.normalize(file).toLowerCase());
  if (name === 'Read' && file) t.kind = 'read';
  if (EDITS.has(name) && file) {
    t.kind = 'edit';
    if (name === 'Edit') { t.from = hash(input.old_string); t.to = hash(input.new_string); }
  }
  state.pending[id] = t;
}

function toolEnd(state, id, isError, text) {
  const t = state.pending[id];
  if (!t) return;
  delete state.pending[id];
  if (isError && isRefusal(text)) return;
  t.seq = ++state.seq;
  if (isError) { t.fail = true; t.sig = errorSignature(text); }
  else {
    // Success of the same call ends that failure streak.
    for (const r of state.recent) if (r.fail && r.key === t.key) r.fail = false;
  }
  state.recent.push(t);
  state.recent = state.recent.filter((r) => r.seq > state.seq - C.recentTools);
}

function context(state, tokens) {
  if (!tokens) return;
  state.tokens = tokens;
  state.maxTokens = Math.max(state.maxTokens, tokens);
}

function compact(state, meta = {}) {
  state.compactions++;
  if (meta.trigger === 'auto' && meta.preTokens) state.compactLimit = meta.preTokens;
  state.tokens = meta.postTokens || 0;
  // Re-reading or re-editing after compaction is expected.
  state.recent = state.recent.filter((r) => r.kind !== 'read');
}

// Usable size: the reported window, or where auto-compaction was seen to happen if lower.
function limit(state) {
  const window = state.window || (state.maxTokens > 200000 ? 1000000 : 200000);
  return state.compactLimit ? Math.min(window, state.compactLimit) : window;
}

// The engine's own auto-compact window beats anything inferred from the transcript.
function setMeasuredWindow(state, window) {
  state.window = window;
  state.compactLimit = 0;
}

function top(items, keyOf) {
  const m = new Map();
  for (const i of items) {
    const k = keyOf(i);
    if (!k) continue;
    const e = m.get(k) || { n: 0 };
    e.n++; e.label = i.label;
    m.set(k, e);
  }
  return [...m.values()].sort((a, b) => b.n - a.n)[0] || { n: 0 };
}

function evaluate(state, folderPoints = 0) {
  const out = [];
  const add = (id, pts, text, fix) => { if (pts) out.push({ id, points: pts, text, fix }); };

  const fails = state.recent.filter((r) => r.fail);
  const byCall = top(fails, (r) => r.key);
  const bySig = top(fails, (r) => r.sig);
  const f = byCall.n >= bySig.n ? byCall : bySig;
  add('failures', points(C.sameFailure, f.n), `${f.label}: same failure ${f.n} times`,
    'ask Claude to stop retrying and find the cause first');

  const lastEdit = {};
  for (const r of state.recent) if (r.kind === 'edit' && !r.fail) lastEdit[r.file] = r.seq;
  const reads = top(state.recent.filter((r) => r.kind === 'read' && !r.fail && r.seq > (lastEdit[r.file] || 0)), (r) => r.key);
  add('reads', points(C.sameRead, reads.n), `${reads.label}: same part read ${reads.n} times with no edit in between`,
    'restate the key facts from that file in your next message');

  const edits = state.recent.filter((r) => r.kind === 'edit' && !r.fail);
  const reverts = edits.filter((e, i) => e.from && e.from !== e.to &&
    edits.slice(0, i).some((p) => p.file === e.file && p.from === e.to && p.to === e.from));
  add('reverts', points(C.reverts, reverts.length), `${reverts.length && reverts[reverts.length - 1].label}: edits undone ${reverts.length} time(s)`,
    'spell out the result you want before more edits');

  const churn = top(edits, (r) => r.file);
  if (churn.n >= C.churn.edits && fails.length >= C.churn.failures) {
    add('churn', C.churn.points, `${churn.label}: edited ${churn.n} times amid ${fails.length} failures`,
      'ask for the cause and a plan before more edits');
  }

  const ratio = state.tokens / limit(state);
  add('context', points(C.contextRatio, ratio), `context ${Math.round(ratio * 100)}% full (${Math.round(state.tokens / 1000)}k tokens)`,
    'finish this step, then /compact, or summarize and /clear');
  add('compactions', points(C.compactions, state.compactions), `context compacted ${state.compactions} time(s); early details may be lost`,
    'restate key requirements, or start a new session with a summary');
  add('folder', Math.min(C.folderMax, folderPoints), 'the folder has files that may confuse Claude', 'run /context-health for the list');

  out.sort((a, b) => b.points - a.points);
  const score = Math.min(100, out.reduce((s, x) => s + x.points, 0));
  return { score, level: score >= C.highAt ? 2 : score >= C.warnAt ? 1 : 0, signals: out, ratio };
}

// Warn when the level rises, a new kind of signal joins, or enough turns have passed.
function shouldWarn(state, result) {
  if (!result.level) { state.lastWarn = null; return false; }
  const ids = result.signals.map((s) => s.id);
  const w = state.lastWarn;
  const yes = !w || result.level > w.level || ids.some((i) => !w.ids.includes(i)) ||
    state.turns - w.turn >= C.repeatWarningAfterTurns;
  if (yes) state.lastWarn = { level: result.level, turn: state.turns, ids: [...new Set([...ids, ...(w ? w.ids : [])])] };
  return yes;
}

function format(result) {
  const head = result.level === 2 ? 'High risk of degraded answers' : 'Answers may be starting to degrade';
  return [`[context-health] ${head} (risk ${result.score}/100)`,
    ...result.signals.slice(0, 3).map((s) => `  - ${s.text}`),
    `  Suggestion: ${result.signals[0].fix}`].join('\n');
}

module.exports = { newState, toolStart, toolEnd, context, compact, evaluate, shouldWarn, format, limit, setMeasuredWindow, hash };
