import { spawn } from 'node:child_process';
import { readdirSync, unwatchFile, watchFile } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const serverDir = import.meta.dirname;
const runner = import.meta.filename;
const entry = resolve(serverDir, 'index.mjs');
let child;
let stopping = false;
let restarting = false;
let files = [];

function start() {
  for (const file of files) unwatchFile(file, onChange);
  files = readdirSync(serverDir, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
    .map(entry => resolve(entry.parentPath, entry.name))
    .filter(file => file !== runner);
  for (const file of files) watchFile(file, { interval: 350 }, onChange);

  child = spawn(process.execPath, ['--env-file-if-exists=.env', entry, '--dev'], {
    cwd: root,
    stdio: 'inherit',
  });
  child.once('error', error => {
    console.error(error.message);
    stop(1);
  });
  child.once('exit', (code, signal) => {
    child = undefined;
    if (restarting && !stopping) {
      restarting = false;
      start();
    } else {
      stop(stopping ? 0 : code ?? (signal ? 1 : 0));
    }
  });
}

function onChange(current, previous) {
  if (stopping || restarting || current.mtimeMs === previous.mtimeMs) return;
  restarting = true;
  console.log('后端代码已更新，正在重启学习工作台…');
  child.kill();
}

function stop(code) {
  stopping = true;
  for (const file of files) unwatchFile(file, onChange);
  process.exitCode = code;
  child?.kill();
}

process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
start();
