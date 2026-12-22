'use strict';
// Usage: node report.js <session-id> [plugin-data-dir] — prints a JSON report for the /context-health skill.
const fs = require('fs');
const os = require('os');
const path = require('path');
const S = require('../lib/signals');
const { catchUp } = require('../lib/transcript');
const store = require('../lib/store');
const { scan } = require('../lib/folder');

const [id, data] = process.argv.slice(2);
if (data) process.env.CLAUDE_PLUGIN_DATA = data;
const cwd = process.cwd();
const root = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
const folder = scan(cwd);
let session = 'transcript not found; only the folder was checked';
if (/^[\w-]+$/.test(id || '')) {
  const file = fs.readdirSync(root).map((d) => path.join(root, d, `${id}.jsonl`)).find((f) => fs.existsSync(f));
  if (file) {
    const state = catchUp(S.newState(), file);
    const measured = data && store.load(`window-${id}`);
    if (measured) S.setMeasuredWindow(state, measured);
    const r = S.evaluate(state, folder.points);
    session = { score: r.score, level: ['ok', 'watch', 'high'][r.level], signals: r.signals, tokens: state.tokens,
      contextLimitUsed: S.limit(state), compactions: state.compactions, userTurns: state.turns };
  }
}
const d = folder.details;
for (const k of ['missing', 'broken', 'copies', 'large']) if (d[k].length > 20) d[k] = [...d[k].slice(0, 20), `... ${d[k].length - 20} more`];
console.log(JSON.stringify({ session, folder: { issues: folder.issues, details: d } }, null, 1));
