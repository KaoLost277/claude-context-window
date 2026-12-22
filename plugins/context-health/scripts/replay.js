'use strict';
// Usage: node replay.js <transcript.jsonl>... — shows when warnings would have fired. Prints no conversation text.
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const S = require('../lib/signals');
const { applyLine, textOf } = require('../lib/transcript');

// Independent rough label: the person's next messages push back.
const PUSHBACK = /ไม่ใช่|ยังไม่|บอกไปแล้ว|บอกแล้ว|ผิด|เหมือนเดิม|ไม่ได้|ทำไม|พัง|แย่|\b(wrong|still|again|not what|broken|doesn't work|incorrect)\b/i;

(async () => {
  const total = { sessions: 0, turns: 0, warnings: 0, warnedSessions: 0, ids: {}, after: [0, 0], base: [0, 0] };
  for (const file of process.argv.slice(2)) {
    const st = S.newState();
    const prompts = [], warns = [];
    const check = () => {
      const r = S.evaluate(st);
      if (S.shouldWarn(st, r)) warns.push({ turn: st.turns, score: r.score, ids: r.signals.map((s) => s.id) });
    };
    for await (const line of readline.createInterface({ input: fs.createReadStream(file) })) {
      const before = { ...st };
      const kind = applyLine(st, line);
      if (kind === 'failure') check();
      if (kind === 'prompt') {
        const now = st.turns; st.turns = before.turns; if (now > 1) check(); st.turns = now; // = Stop of previous turn
        prompts.push(PUSHBACK.test(textOf(JSON.parse(line).message.content).slice(0, 400)));
      }
    }
    if (st.turns < 1) continue;
    check();
    total.sessions++; total.turns += st.turns; total.warnings += warns.length; if (warns.length) total.warnedSessions++;
    for (const w of warns) for (const i of w.ids) total.ids[i] = (total.ids[i] || 0) + 1;
    const warned = new Set(warns.map((w) => w.turn));
    prompts.forEach((p, i) => { if (!i) return; const b = warned.has(i) ? total.after : total.base; b[1]++; if (p) b[0]++; });
    if (warns.length) console.log(path.basename(file).slice(0, 8), `turns=${st.turns} compactions=${st.compactions}`, warns.map((w) => `t${w.turn}:${w.score}[${w.ids}]`).join(' '));
  }
  const pct = ([a, b]) => `${a}/${b}` + (b ? ` (${Math.round((100 * a) / b)}%)` : '');
  console.log(JSON.stringify(total));
  console.log(`pushback in next message: after a warning ${pct(total.after)}, otherwise ${pct(total.base)}`);
})();
