import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [run, mode] = process.argv.slice(2);
if (!/^[a-z][a-z0-9]{0,20}$/.test(run) || !['Show', 'Lab3ShowTLS'].includes(mode)) throw Error('Specify a new profile and Show or Lab3ShowTLS');
execFileSync(process.execPath, ['scripts/stand.mjs', run, 'Prepare'], { stdio: 'inherit' });
let server;
let serverExit;
if (mode === 'Show') {
  server = spawn(process.execPath, ['scripts/stand.mjs', run, 'Start'], { stdio: ['ignore', 'pipe', 'inherit'] });
  serverExit = new Promise(resolve => server.on('close', resolve));
  await new Promise((resolve, reject) => {
    server.stdout.on('data', chunk => {
      if (chunk.toString().includes('/docs')) resolve();
    });
    server.on('close', code => reject(new Error('Server exited before ready: ' + code)));
  });
}
const child = spawn(process.execPath, ['scripts/stand.mjs', run, mode], { stdio: ['pipe', 'pipe', 'inherit'] });
let received = '';
let pauses = 0;
child.stdout.on('data', chunk => {
  const text = chunk.toString();
  process.stdout.write(text);
  received += text;
  while (received.includes('[Enter] ')) {
    received = received.slice(received.indexOf('[Enter] ') + '[Enter] '.length);
    pauses++;
    child.stdin.write('\n');
  }
});
const code = await new Promise(resolve => child.on('close', resolve));
if (server) {
  fs.writeFileSync(path.resolve('.lab', 'lab2-' + run, 'stop'), 'stop');
  if (await serverExit !== 0) process.exitCode = 1;
}
console.log('Demonstration exit:', code, 'pauses:', pauses);
if (code !== 0 || pauses !== 4) process.exitCode = 1;
