'use strict';
// Reads { sessionId, transcriptPath, cwd, tokens, window } on stdin, prints { score, level, compactions }.
// Saves only the measured window: hook.js owns the session state.
const fs = require('fs');
const S = require('../lib/signals');
const { catchUp } = require('../lib/transcript');
const store = require('../lib/store');

const input = JSON.parse(fs.readFileSync(0, 'utf8'));
const state = store.load(`session-${input.sessionId}`) || S.newState();
if (input.transcriptPath && fs.existsSync(input.transcriptPath)) catchUp(state, input.transcriptPath);
if (input.window) {
  store.save(`window-${input.sessionId}`, input.window);
  S.setMeasuredWindow(state, input.window);
}
if (typeof input.tokens === 'number') state.tokens = input.tokens;
const { score, level } = S.evaluate(state, (store.load(store.projectKey(input.cwd)) || {}).points);
console.log(JSON.stringify({ score, level, compactions: state.compactions }));
