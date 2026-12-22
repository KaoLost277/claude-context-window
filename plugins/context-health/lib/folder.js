'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const C = require('./config').folder;

const SKIP = new Set(['node_modules', '.git', '.venv', 'venv', '__pycache__', 'dist', 'build', 'out', '.next', 'target', 'vendor', '.cache', '.claude']);
const NAMES = ['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', path.join('.claude', 'CLAUDE.md')];
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

function instructionFiles(cwd, home) {
  const found = new Map();
  const missing = [];
  const visit = (file, depth, from) => {
    const key = path.resolve(file).toLowerCase();
    if (found.has(key)) return;
    const text = read(file);
    if (text === null) { if (from) missing.push({ from, ref: file }); return; }
    found.set(key, { file: path.resolve(file), text });
    if (depth >= 5) return;
    const prose = text.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
    for (const m of prose.matchAll(/(?:^|\s)@((?:~|\.{1,2}|[A-Za-z]:)?[\\/]?[\w.\\/-]+\.md)\b/g)) {
      const ref = m[1].replace(/^~/, home);
      visit(path.isAbsolute(ref) ? ref : path.join(path.dirname(file), ref), depth + 1, file);
    }
  };
  visit(path.join(home, '.claude', 'CLAUDE.md'), 0);
  for (let d = path.resolve(cwd); ; d = path.dirname(d)) {
    for (const n of NAMES) visit(path.join(d, n), 0);
    if (d === path.dirname(d)) break;
  }
  return { files: [...found.values()], missing };
}

function brokenPaths(files, cwd) {
  const out = [];
  for (const { file, text } of files) {
    // Only explicit relative paths with an extension; bare names and patterns are too ambiguous.
    for (const m of text.replace(/```[\s\S]*?```/g, '').matchAll(/`((?:\.{1,2}[\\/])?[\w.-]+(?:[\\/][\w.-]+)+\.[a-z]{1,5})`/gi)) {
      if ([path.dirname(file), cwd].every((d) => !fs.existsSync(path.join(d, m[1])))) out.push({ from: file, ref: m[1] });
    }
  }
  return out;
}

function duplicateLines(files) {
  const seen = new Map();
  for (const { file, text } of files) {
    for (const l of new Set(text.split('\n').map((x) => x.trim()).filter((x) => x.length >= 40))) {
      seen.set(l, [...(seen.get(l) || []), file]);
    }
  }
  const dup = [...seen.values()].filter((f) => f.length > 1);
  return { count: dup.length, files: [...new Set(dup.flat())] };
}

const COPY = /(?: *\(\d+\)|[ _.-]+(?:copy|old|backup|bak|final\d*|v\d+|สำเนา))+$/i;
function copyBase(name) {
  const n = name.replace(/\.(bak|old|orig)$/i, '');
  const ext = path.extname(n);
  const stem = path.basename(n, ext);
  const base = stem.replace(COPY, '');
  return { key: ((base || stem) + ext).toLowerCase(), marked: n !== name || (base !== '' && base !== stem) };
}

function walk(cwd) {
  const copies = [], large = [];
  const start = Date.now();
  let entries = 0, truncated = false;
  const queue = [[cwd, 0]];
  while (queue.length) {
    const [dir, depth] = queue.shift();
    let list;
    try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    const groups = new Map();
    for (const e of list) {
      if (++entries > C.maxEntries || Date.now() - start > C.maxMs) { truncated = true; break; }
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { // junctions report as symlinks and are not followed
        if (!SKIP.has(e.name.toLowerCase()) && depth < C.maxDepth) queue.push([full, depth + 1]);
        continue;
      }
      if (!e.isFile()) continue;
      const { key, marked } = copyBase(e.name);
      const g = groups.get(key) || { names: [], marked: false };
      g.names.push(path.relative(cwd, full)); g.marked = g.marked || marked;
      groups.set(key, g);
      const cap = /\.log$/i.test(e.name) ? C.logBytes : /\.(txt|json|jsonl|csv|xml|sql|html|map)$/i.test(e.name) ? C.dataBytes : 0;
      if (cap) {
        try { const { size } = fs.statSync(full); if (size > cap) large.push({ file: path.relative(cwd, full), mb: +(size / 1048576).toFixed(1) }); } catch {}
      }
    }
    for (const g of groups.values()) if (g.marked && g.names.length > 1) copies.push(g.names);
    if (truncated) break;
  }
  return { copies, large: large.sort((a, b) => b.mb - a.mb), entries, truncated };
}

function scan(cwd, home = os.homedir()) {
  const { files, missing } = instructionFiles(cwd, home);
  const broken = brokenPaths(files, cwd);
  const dup = duplicateLines(files);
  const chars = files.reduce((s, f) => s + f.text.length, 0);
  // Home and drive roots are not projects; walking them is slow and meaningless.
  const isProject = !same(cwd, home) && path.dirname(path.resolve(cwd)) !== path.resolve(cwd);
  const w = isProject ? walk(cwd) : { copies: [], large: [], entries: 0, truncated: false };
  const issues = [];
  const add = (id, points, text) => issues.push({ id, points, text });
  if (missing.length) add('missing-import', 10, `instruction files import ${missing.length} missing file(s)`);
  if (chars > C.instructionChars) add('long-instructions', 10, `instruction files total ${Math.round(chars / 1000)}k characters`);
  if (dup.count >= C.duplicateLines) add('duplicate-instructions', 5, `${dup.count} lines are repeated across instruction files`);
  if (broken.length) add('broken-paths', 5, `instruction files mention ${broken.length} path(s) that do not exist`);
  if (w.copies.length) add('copies', 5, `${w.copies.length} group(s) of files look like versions of each other`);
  if (w.large.length) add('large-files', 5, `${w.large.length} large log or data file(s)`);
  return { issues, points: issues.reduce((s, i) => s + i.points, 0),
    details: { instructionFiles: files.map((f) => ({ file: f.file, chars: f.text.length })), missing, broken, duplicates: dup, ...w } };
}

module.exports = { scan, copyBase };
