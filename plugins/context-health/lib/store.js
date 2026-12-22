'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { hash } = require('./signals');

const dir = () => process.env.CLAUDE_PLUGIN_DATA || path.join(os.tmpdir(), 'context-health');
const fileFor = (name) => path.join(dir(), `${String(name).replace(/[^\w-]/g, '_')}.json`);

function load(name) { try { return JSON.parse(fs.readFileSync(fileFor(name), 'utf8')); } catch { return null; } }
// Write then rename, so parallel hooks never see half a file.
function save(name, value) {
  fs.mkdirSync(dir(), { recursive: true });
  const tmp = `${fileFor(name)}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value));
  fs.renameSync(tmp, fileFor(name));
}
const projectKey = (cwd) => `project-${hash(String(cwd).toLowerCase())}`;
module.exports = { load, save, projectKey };
