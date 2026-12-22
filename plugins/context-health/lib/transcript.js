'use strict';
const fs = require('fs');
const S = require('./signals');

const textOf = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((p) => p.text || '').join('\n') : '');

// Feed one transcript entry into the state. Returns what kind of moment it was, for replay.
function applyLine(state, line) {
  if (!/"type":\s*"(assistant|user|system)"/.test(line)) return null;
  let j;
  try { j = JSON.parse(line); } catch { return null; }
  if (j.isSidechain) return null;
  if (j.type === 'system' && j.subtype === 'compact_boundary') { S.compact(state, j.compactMetadata); return 'compact'; }
  const msg = j.message;
  if (!msg) return null;
  if (j.type === 'assistant') {
    const u = msg.usage;
    if (u && msg.model !== '<synthetic>') {
      S.context(state, (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.output_tokens || 0));
    }
    for (const p of Array.isArray(msg.content) ? msg.content : []) {
      if (p.type === 'tool_use') S.toolStart(state, p.id, p.name, p.input);
    }
    return null;
  }
  if (j.type !== 'user') return null;
  const results = Array.isArray(msg.content) ? msg.content.filter((p) => p.type === 'tool_result') : [];
  let failed = false;
  for (const p of results) {
    S.toolEnd(state, p.tool_use_id, !!p.is_error, textOf(p.content));
    failed = failed || !!p.is_error;
  }
  if (results.length) return failed ? 'failure' : null;
  // Slash commands carry no promptSource; background-task notices are marked "system".
  const typed = j.promptSource ? j.promptSource !== 'system' : /^\s*<command-message>/.test(textOf(msg.content));
  if (typed && !j.isMeta && !j.isCompactSummary) { state.turns++; return 'prompt'; }
  return null;
}

// Read only what was appended since last time; an unfinished last line waits for the next call.
function catchUp(state, file) {
  const fd = fs.openSync(file, 'r');
  try {
    if (fs.fstatSync(fd).size < state.offset) Object.assign(state, S.newState());
    const buf = Buffer.alloc(4 * 1024 * 1024);
    let rest = Buffer.alloc(0);
    let pos = state.offset;
    for (let n; (n = fs.readSync(fd, buf, 0, buf.length, pos)) > 0;) {
      pos += n;
      const data = Buffer.concat([rest, buf.subarray(0, n)]);
      const end = data.lastIndexOf(10);
      if (end < 0) { rest = data; continue; }
      for (const line of data.toString('utf8', 0, end).split('\n')) applyLine(state, line);
      state.offset += end + 1;
      rest = Buffer.from(data.subarray(end + 1));
    }
  } finally { fs.closeSync(fd); }
  return state;
}

module.exports = { applyLine, catchUp, textOf };
