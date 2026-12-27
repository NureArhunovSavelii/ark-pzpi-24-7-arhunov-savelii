import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';

const run = process.argv[2];
if (!/^[a-z][a-z0-9]{0,20}$/.test(run ?? '')) throw new Error('Invalid run');
const dir = path.resolve('.lab', 'lab2-' + run);
const profile = JSON.parse(fs.readFileSync(path.join(dir, 'profile.json'), 'utf8'));
if (profile.dir !== dir || profile.run !== run) throw new Error('Wrong profile');
async function readAndStop() {
  const server = spawn(process.execPath, ['scripts/stand.mjs', run, 'Start'], { stdio: ['ignore', 'pipe', 'inherit'] });
  const exit = new Promise(resolve => server.on('close', resolve));
  await new Promise((resolve, reject) => {
    server.stdout.on('data', chunk => { if (chunk.toString().includes('/docs')) resolve(); });
    server.on('close', code => reject(new Error('Server exited before ready: ' + code)));
  });
  let output;
  try {
    output = execFileSync(process.execPath, ['scripts/stand.mjs', run, 'Status'], { encoding: 'utf8' });
  } finally {
    fs.writeFileSync(path.join(dir, 'stop'), 'stop');
  }
  if (await exit !== 0) throw new Error('Server did not stop');
  const pairs = output.match(/[0-9a-f-]{36} => [0-9a-f-]{36}/g) ?? [];
  return { pairs, completed: output.includes('completed') && output.includes('confirmed') };
}
const first = await readAndStop();
const second = await readAndStop();
if (!first.completed || !second.completed || !first.pairs.length || JSON.stringify(first.pairs) !== JSON.stringify(second.pairs)) throw new Error('Profile changed after restart');
console.log('PASS profile persisted across two stop/start cycles:', run, first.pairs.length, 'linked events');
