'use strict';
// Hook entry point. Must never break a session: any error exits 0 silently
// (set CONTEXT_HEALTH_DEBUG=1 to see errors on stderr).
const fs = require('fs');
const S = require('../lib/signals');
const { catchUp } = require('../lib/transcript');
const { scan } = require('../lib/folder');
const store = require('../lib/store');

function run(input) {
  if (input.agent_id) return null; // subagents have their own context
  const projectKey = store.projectKey(input.cwd);
  if (input.hook_event_name === 'SessionStart') {
    const { issues, points } = scan(input.cwd);
    const ids = issues.map((i) => i.text).join('|');
    const before = store.load(projectKey);
    store.save(projectKey, { points, ids });
    if (!issues.length || (before && before.ids === ids)) return null; // say it once per change
    return ['[context-health] This folder has things that may confuse Claude', ...issues.map((i) => `  - ${i.text}`),
      '  Details: /context-health'].join('\n');
  }
  const name = `session-${input.session_id}`;
  const state = store.load(name) || S.newState();
  catchUp(state, input.transcript_path);
  const size = input.context_window && input.context_window.context_window_size;
  if (size) state.window = size;
  const measured = store.load(`window-${input.session_id}`); // written by status.js
  if (measured) S.setMeasuredWindow(state, measured);
  // The transcript can lag behind this event. Count the failure on a copy; the saved
  // state picks it up from the transcript later, so it is never counted twice.
  const view = structuredClone(state);
  if (input.hook_event_name === 'PostToolUseFailure' && !input.is_interrupt &&
      !view.recent.some((r) => r.id === input.tool_use_id)) {
    if (!view.pending[input.tool_use_id]) S.toolStart(view, input.tool_use_id, input.tool_name, input.tool_input);
    S.toolEnd(view, input.tool_use_id, true, input.error || '');
  }
  const result = S.evaluate(view, (store.load(projectKey) || {}).points);
  const warn = S.shouldWarn(view, result);
  state.lastWarn = view.lastWarn;
  store.save(name, state);
  return warn ? S.format(result) : null;
}

try {
  const message = run(JSON.parse(fs.readFileSync(0, 'utf8')));
  if (message) process.stdout.write(JSON.stringify({ systemMessage: message }));
} catch (e) {
  if (process.env.CONTEXT_HEALTH_DEBUG) console.error(e);
}
