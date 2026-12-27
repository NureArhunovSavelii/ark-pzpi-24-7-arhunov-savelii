import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import { spawn, execFileSync } from 'node:child_process';
import { certificateInfo } from './certificates.mjs';

const run = process.argv[2];
if (!/^[a-z][a-z0-9]{0,20}$/.test(run)) throw Error('Invalid run');
const dir = path.resolve('.lab', 'lab2-' + run);
const config = JSON.parse(fs.readFileSync(path.join(dir, 'profile.json')));
if (config.dir !== dir || config.run !== run) throw Error('Wrong profile');
const before = certificateInfo(dir);
execFileSync(process.execPath, ['scripts/stand.mjs', run, 'RotateCert'], { stdio: 'inherit' });
const after = certificateInfo(dir);
if (before.fingerprint256 === after.fingerprint256) throw Error('Certificate did not change');
const child = spawn(process.execPath, ['scripts/stand.mjs', run, 'StartTLS'], { stdio: ['ignore', 'pipe', 'inherit'] });
let started = false;
child.stdout.on('data', chunk => {
  const text = chunk.toString();
  if (started || !text.includes('https://')) return;
  started = true;
  const url = 'https://127.0.0.1:' + config.api + '/docs-json';
  const untrusted = https.get(url, response => { response.resume(); console.error('Unexpected trusted certificate'); process.exitCode = 1; fs.writeFileSync(path.join(dir,'stop'),'stop'); });
  untrusted.on('error', () => {
    const request = https.get(url, { ca: fs.readFileSync(path.join(dir,'ca.pem')) }, response => {
      response.resume();
      if (response.statusCode !== 200) process.exitCode = 1;
      else console.log('PASS rotated certificate trusted with profile CA');
      fs.writeFileSync(path.join(dir,'stop'),'stop');
    });
    request.on('error', error => { console.error(error.message); process.exitCode = 1; fs.writeFileSync(path.join(dir,'stop'),'stop'); });
  });
});
child.on('exit', code => {
  if (!started || code !== 0) { console.error('TLS server did not stop cleanly', code); process.exitCode = 1; }
});
