import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const run = process.env.HC_RUN;
if (!/^[a-z][a-z0-9]{0,20}$/.test(run ?? '') || !/^https:\/\/127\.0\.0\.1:\d+\/api$/.test(process.env.API_BASE ?? '')) throw new Error('Use isolated HTTPS profile');
const profileDir = path.resolve('.lab', 'lab2-' + run);
const profile = JSON.parse(fs.readFileSync(path.join(profileDir, 'profile.json'), 'utf8'));
if (profile.dir !== profileDir || profile.run !== run || process.env.DB_NAME !== 'hc2_' + run) throw new Error('Wrong profile');
const file = path.join(profileDir, 'iot', 'state.json');
if (fs.existsSync(file)) throw new Error('Use a new device profile');

async function cli(commands) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['iot/cli.mjs', run], { stdio: ['pipe', 'pipe', 'pipe'] });
    let output = '', errors = '', buffer = '', sent = 0;
    child.stdout.on('data', chunk => {
      const text = chunk.toString();
      output += text;
      buffer += text;
      if (buffer.includes('iot> ') && sent < commands.length) {
        buffer = buffer.slice(buffer.indexOf('iot> ') + 5);
        const command = commands[sent++];
        setTimeout(() => child.stdin.write(command + '\n'), command.startsWith('temp ') ? 160 : 10);
      }
    });
    child.stderr.on('data', chunk => { errors += chunk.toString(); });
    child.on('error', reject);
    child.on('close', code => code === 0 && sent === commands.length ? resolve({ output, errors }) : reject(new Error('CLI failed: ' + errors)));
  });
}
const first = await cli(['network off', 'config 3 100 300 uk', 'temp 20', 'temp 22', 'temp 24', 'config 1 100 300 uk', 'temp 26', 'config 0 100 300 uk', 'status', 'door open', 'door open', 'button', 'status', 'quit']);
const before = JSON.parse(fs.readFileSync(file, 'utf8'));
const events = before.queue.map(item => item.event);
if (events.length !== 4 || events.filter(e => e.type === 'DOOR_OPEN').length !== 1 || !events.some(e => e.type === 'TEMPERATURE' && e.temperatureC === 22) || !events.some(e => e.type === 'TEMPERATURE' && e.temperatureC === 26) || before.settings.window !== 1 || !first.output.includes('average') || !first.errors.includes('Invalid settings')) throw new Error('Unexpected offline events');
const ids = events.map(e => e.eventId);
const second = await cli(['status', 'network on', 'status', 'quit']);
const after = JSON.parse(fs.readFileSync(file, 'utf8'));
if (after.queue.length !== 0 || !ids.every(id => second.output.includes(id))) throw new Error('Restart did not acknowledge the same events');
const login = await fetch(process.env.API_BASE + '/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'family@example.test', password: profile.demo }) });
const family = await login.json();
const reply = await fetch(process.env.API_BASE + '/iot/events', { headers: { authorization: 'Bearer ' + family.accessToken } });
const received = await reply.json();
if (!ids.every(id => received.filter(event => event.externalId === id).length === 1)) throw new Error('Server records mismatch');
console.log('PASS CLI registration through real HTTPS');
console.log('PASS settings, averages, and door transition via CLI');
console.log('PASS process restart retained queue and resent same event IDs');
console.log('PASS server has exactly one record per event');
