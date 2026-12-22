'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const S = require('../lib/signals');
const { catchUp, applyLine } = require('../lib/transcript');
const { scan, copyBase } = require('../lib/folder');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ch-test-'));
let n = 0;
const call = (st, name, input, err) => { const id = `t${++n}`; S.toolStart(st, id, name, input); S.toolEnd(st, id, !!err, err || 'ok'); };
const ids = (st) => S.evaluate(st).signals.map((s) => s.id);
const assistant = (id, name, input, tokens = 1000) => JSON.stringify({ type: 'assistant', message: { model: 'm', usage: { input_tokens: tokens }, content: [{ type: 'tool_use', id, name, input }] } });
const result = (id, content, is_error) => JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error }] } });

test('same failure three times warns once', () => {
  const st = S.newState();
  for (let i = 0; i < 3; i++) call(st, 'Bash', { command: 'npm test' }, `Exit code 1\nfailed in ${i}ms`);
  const r = S.evaluate(st);
  assert.equal(r.level, 1);
  assert.equal(S.shouldWarn(st, r), true);
  assert.equal(S.shouldWarn(st, S.evaluate(st)), false);
});
test('different commands with the same error count together', () => {
  const st = S.newState();
  for (const c of ['a', 'b', 'c']) call(st, 'Bash', { command: c }, 'Exit code 1\nModuleNotFoundError: x');
  assert.deepEqual(ids(st), ['failures']);
});
test('unrelated failures, refusals and later success do not count', () => {
  const st = S.newState();
  for (const c of ['a', 'b', 'c']) call(st, 'Bash', { command: c }, `error ${c}`);
  for (let i = 0; i < 4; i++) call(st, 'Bash', { command: 'x' }, "The user doesn't want to proceed with this tool use.");
  for (let i = 0; i < 4; i++) call(st, 'Bash', { command: 'y' }, 'boom');
  call(st, 'Bash', { command: 'y' });
  assert.deepEqual(ids(st), []);
});
test('repeated reads count unless the file changed or context was compacted', () => {
  const st = S.newState(), f = { file_path: 'C:\\p\\a.js' };
  for (let i = 0; i < 3; i++) call(st, 'Read', f);
  assert.deepEqual(ids(st), ['reads']);
  call(st, 'Edit', { ...f, old_string: '1', new_string: '2' });
  assert.deepEqual(ids(st), []);
  for (let i = 0; i < 3; i++) call(st, 'Read', f);
  S.compact(st, {});
  assert.ok(!ids(st).includes('reads'));
});
test('edit reverted to earlier text is detected', () => {
  const st = S.newState(), f = { file_path: 'a.js' };
  for (const [a, b] of [['1', '2'], ['2', '1'], ['1', '2']]) call(st, 'Edit', { ...f, old_string: a, new_string: b });
  assert.equal(S.evaluate(st).signals[0].id, 'reverts');
  assert.equal(S.evaluate(st).level, 1);
});
test('observed auto-compaction lowers the usable limit', () => {
  const st = S.newState(); st.window = 1000000;
  S.compact(st, { trigger: 'auto', preTokens: 360000, postTokens: 50000 });
  assert.equal(S.limit(st), 360000);
});
test('incremental reading equals one full read, including a split last line and Thai text', () => {
  const f = path.join(tmp(), 't.jsonl');
  const text = [assistant('1', 'Bash', { command: 'ก' }), result('1', 'พัง', true), assistant('2', 'Bash', { command: 'ก' }), result('2', 'พัง', true)].join('\n') + '\n';
  const bytes = Buffer.from(text);
  const a = S.newState();
  fs.writeFileSync(f, bytes.subarray(0, 150)); catchUp(a, f);
  fs.writeFileSync(f, bytes.subarray(0, bytes.length - 9)); catchUp(a, f);
  fs.writeFileSync(f, bytes); catchUp(a, f);
  assert.deepEqual(a, catchUp(S.newState(), f));
  assert.equal(a.recent.length, 2);
  assert.equal(a.offset, bytes.length);
});
test('turns count typed prompts and slash commands only', () => {
  const st = S.newState();
  const user = (content, extra) => applyLine(st, JSON.stringify({ type: 'user', message: { content }, ...extra }));
  user('hi', { promptSource: 'typed' });
  user('<command-message>x</command-message>');
  user('<task-notification>', { promptSource: 'system' });
  user('<local-command-stdout>');
  user('summary', { promptSource: 'typed', isCompactSummary: true });
  assert.equal(st.turns, 2);
});
test('folder scan finds problems and ignores clean projects', () => {
  const home = tmp(), d = tmp();
  fs.writeFileSync(path.join(d, 'CLAUDE.md'), 'see @docs/none.md and `src/gone.js` and `src/here.js`, mail a@b.md\n');
  fs.mkdirSync(path.join(d, 'src')); fs.writeFileSync(path.join(d, 'src', 'here.js'), '');
  for (const x of ['report.py', 'report_final2.py', 'step1.py', 'step2.py']) fs.writeFileSync(path.join(d, x), '');
  fs.writeFileSync(path.join(d, 'x.log'), Buffer.alloc(1.5 * 1024 * 1024));
  const r = scan(d, home);
  assert.deepEqual(r.issues.map((i) => i.id), ['missing-import', 'broken-paths', 'copies', 'large-files']);
  assert.equal(r.details.broken.length, 1);
  assert.equal(r.details.copies.length, 1);
  assert.deepEqual(scan(tmp(), home).issues, []);
});
test('copy names', () => {
  for (const x of ['a_old.js', 'a (1).js', 'a_v2.js', 'a.js.bak', 'a - Copy.js', 'a_final_v3.js']) assert.deepEqual(copyBase(x), { key: 'a.js', marked: true }, x);
  for (const x of ['threshold.js', 'step2.js', 'old.js']) assert.equal(copyBase(x).marked, false, x);
});
test('hook end to end: warns on Stop, stays silent on bad input, stores no commands', () => {
  const d = tmp(), data = tmp(), t = path.join(d, 't.jsonl');
  const lines = [];
  for (let i = 0; i < 3; i++) lines.push(assistant(`${i}`, 'Bash', { command: 'curl -H SECRET123' }), result(`${i}`, 'boom', true));
  fs.writeFileSync(t, lines.join('\n') + '\n');
  const hook = (input) => spawnSync(process.execPath, [path.join(__dirname, '../scripts/hook.js')], { input, encoding: 'utf8', env: { ...process.env, CLAUDE_PLUGIN_DATA: data } });
  const input = JSON.stringify({ hook_event_name: 'Stop', session_id: 's1', cwd: d, transcript_path: t });
  assert.match(JSON.parse(hook(input).stdout).systemMessage, /same failure 3 times/);
  assert.equal(hook(input).stdout, '');
  // Third failure not yet in the transcript: warn now, and not again at Stop.
  fs.writeFileSync(t, lines.slice(0, 4).join('\n') + '\n');
  const late = { session_id: 's2', cwd: d, transcript_path: t };
  assert.match(JSON.parse(hook(JSON.stringify({ ...late, hook_event_name: 'PostToolUseFailure', tool_use_id: '2', tool_name: 'Bash', tool_input: { command: 'curl -H SECRET123' }, error: 'boom' })).stdout).systemMessage, /same failure 3 times/);
  fs.writeFileSync(t, lines.join('\n') + '\n');
  assert.equal(hook(JSON.stringify({ ...late, hook_event_name: 'Stop' })).stdout, '');
  // The status script agrees with the hook and uses the engine's window.
  const status = spawnSync(process.execPath, [path.join(__dirname, '../scripts/status.js')], { input: JSON.stringify({ sessionId: 's1', transcriptPath: t, cwd: d, tokens: 300000, window: 400000 }), encoding: 'utf8', env: { ...process.env, CLAUDE_PLUGIN_DATA: data } });
  assert.deepEqual(JSON.parse(status.stdout), { score: 60, level: 1, compactions: 0 });
  const bad = hook('not json'); assert.equal(bad.status, 0); assert.equal(bad.stdout, '');
  assert.ok(!fs.readdirSync(data).some((f) => fs.readFileSync(path.join(data, f), 'utf8').includes('SECRET123')));
});
test('status line text, and silence when the script fails', async () => {
  const { register } = await import('../hooks/register.ts'); // Node strips the types
  const run = async (stdout) => {
    const hooks = {}, lines = [];
    register((name, hook) => { hooks[name] = hook; });
    await hooks['session.start']({
      clock: { now: async () => 1 },
      session: { usage: async () => ({ context: { tokens: 288000, window: 1000000, breakdown: { rawMaxTokens: 400000 } } }),
        info: async () => ({ transcriptPath: '/t' }), id: async () => 's', cwd: async () => '/' },
      process: { hookEnv: async () => ({}), run: async () => ({ stdout }) },
      ui: { status: (t) => lines.push(t) },
    }, {}, async () => ({}));
    return lines;
  };
  assert.deepEqual(await run('{"score":25,"level":0,"compactions":1}'), ['health 25/100 normal · ctx 72% · compact 1']);
  assert.deepEqual(await run(''), []);
});
