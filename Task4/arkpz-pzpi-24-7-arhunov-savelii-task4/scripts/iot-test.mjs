import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { Simulator, requestJson } from '../iot/simulator.mjs';

const run = process.env.HC_RUN;
if (!/^[a-z][a-z0-9]{0,20}$/.test(run ?? '') || !/^https:\/\/127\.0\.0\.1:\d+\/api$/.test(process.env.API_BASE ?? '')) throw new Error('Use isolated HTTPS profile');
const profileDir = path.resolve('.lab', 'lab2-' + run);
const profile = JSON.parse(fs.readFileSync(path.join(profileDir, 'profile.json'), 'utf8'));
if (profile.dir !== profileDir || profile.run !== run || process.env.DB_NAME !== 'hc2_' + run) throw new Error('Wrong profile');
const base = process.env.API_BASE;
const ca = fs.readFileSync(path.join(profileDir, 'ca.pem'));
const password = process.env.DEMO_PASSWORD;
let count = 0;
function check(name, ok) {
  if (!ok) throw new Error('FAIL ' + name);
  console.log('PASS', ++count, name);
}
async function post(route, body, bearer) { return requestJson(base + route, body, ca, null, bearer); }
async function get(route, bearer) {
  const response = await fetch(base + route, { headers: { authorization: 'Bearer ' + bearer } });
  return { status: response.status, data: await response.json() };
}
const admin = await post('/auth/login', { email: 'admin@example.test', password });
const family = await post('/auth/login', { email: 'family@example.test', password });
check('role authorization over HTTPS', admin.status === 201 && family.status === 201);
const registration = await post('/devices', { name: 'IoT test ' + randomUUID(), carePlace: 'home-room' }, admin.data.accessToken);
check('real device registration', registration.status === 201);
const device = { base, id: registration.data.id, apiToken: registration.data.apiToken };
const dir = path.join(profileDir, 'iot');
fs.mkdirSync(dir);
fs.writeFileSync(path.join(dir, 'credentials.json'), JSON.stringify(device), { flag: 'wx', mode: 0o600 });
let sim = new Simulator(dir, device, ca, base);
sim.configure({ window: 3, intervalMs: 100, debounceMs: 300, language: 'uk' });
let rejected = false;
try { sim.configure({ window: 0 }); } catch { rejected = true; }
check('invalid settings unchanged', rejected && sim.state.settings.window === 3);
sim.setNetwork(false);
const start = Date.now();
const button = sim.button(start);
check('button debounce', !!button && sim.button(start + 50) === null);
const door = sim.door(true, start + 500);
check('door open transition once', !!door && sim.door(true, start + 510) === null);
const a = sim.temperature(20, start + 1000), b = sim.temperature(22, start + 1100);
const c = sim.temperature(24, start + 1200), d = sim.temperature(26, start + 1300);
check('three samples average 22', a.event === null && b.event === null && c.average === 22);
check('sliding average 24', d.average === 24);
check('polling interval', sim.temperature(30, start + 1301).skipped);
sim.configure({ window: 1 });
check('window reset and window 1', sim.state.samples.length === 0 && sim.temperature(26, start + 1500).average === 26);
const queued = sim.state.queue.map(item => item.event.eventId);
const prior = await get('/iot/events', family.data.accessToken);
check('offline has no server event', !prior.data.some(item => item.externalId === button.eventId));
sim = new Simulator(dir, device, ca, base);
check('restart preserves queue and settings', sim.state.network === false && sim.state.settings.window === 1 && JSON.stringify(sim.state.queue.map(item => item.event.eventId)) === JSON.stringify(queued));
sim.setNetwork(true);
await sim.flush();
check('queued events delivered', sim.state.queue.length === 0 && sim.state.indicator === 'sent');
let events = await get('/iot/events', family.data.accessToken);
let requests = await get('/requests', family.data.accessToken);
check('server received original ids', queued.every(id => events.data.filter(item => item.externalId === id).length === 1));
check('exactly one request from initial button', requests.data.filter(item => item.eventId === events.data.find(e => e.externalId === button.eventId)?.id).length === 1);
let lost = true;
const sender = async (...args) => {
  const response = await requestJson(...args);
  if (lost) { lost = false; throw new Error('Simulated lost response'); }
  return response;
};
sim.sender = sender;
const lostButton = sim.button(start + 3000);
await sim.flush();
check('lost response retains event', sim.state.queue[0]?.event.eventId === lostButton.eventId);
sim = new Simulator(dir, device, ca, base);
await sim.flush();
events = await get('/iot/events', family.data.accessToken);
requests = await get('/requests', family.data.accessToken);
const lostEvent = events.data.find(e => e.externalId === lostButton.eventId);
check('retry returns duplicate without extra request', sim.state.queue.length === 0 && events.data.filter(e => e.externalId === lostButton.eventId).length === 1 && requests.data.filter(r => r.eventId === lostEvent.id).length === 1);
const notificationResponse = await get('/notifications', family.data.accessToken);
check('retry sends one family notification', notificationResponse.data.filter(item => item.requestId === requests.data.find(r => r.eventId === lostEvent.id).id).length === 1);
const invalidAuth = sim.button(start + 4000);
sim.device = { ...device, apiToken: 'invalid' };
await sim.flush();
check('invalid device key is blocked and retained', sim.state.queue[0]?.event.eventId === invalidAuth.eventId && sim.state.queue[0]?.blocked === 'HTTP 401');
sim.device = device;
sim.retryBlocked();
await sim.flush();
check('manual retry after credential repair', sim.state.queue.length === 0);
const conflict = sim.temperature(25, start + 5000).event;
await requestJson(base + '/iot/events', conflict, ca, device.apiToken);
const originalTemperature = conflict.temperatureC;
sim.state.queue[0].event.temperatureC = 24;
sim.save();
await sim.flush();
check('conflict 409 is blocked and retained', sim.state.queue[0]?.blocked === 'HTTP 409');
sim.state.queue[0].event.temperatureC = originalTemperature;
sim.save();
sim.retryBlocked();
await sim.flush();
check('same payload duplicate acknowledged', sim.state.queue.length === 0);
let tlsFailed = false;
try { await requestJson(base + '/iot/events', { ...conflict, eventId: randomUUID() }, Buffer.from(''), device.apiToken); } catch { tlsFailed = true; }
check('untrusted CA rejected', tlsFailed);
const status = sim.status();
check('status excludes credentials', !JSON.stringify(status).includes(device.apiToken));
const fullDir = path.join(profileDir, 'iot-capacity-test');
fs.mkdirSync(fullDir);
const full = new Simulator(fullDir, device, ca, base);
full.setNetwork(false);
for (let index = 0; index < 100; index++) full.button(start + index * 400);
let fullRejected = false;
try { full.button(start + 100 * 400); } catch { fullRejected = true; }
const reopenedFull = new Simulator(fullDir, device, ca, base);
check('full buffer is retained and rejects new event', fullRejected && reopenedFull.state.queue.length === 100);

async function runCli(commands) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['iot/cli.mjs', run], { stdio: ['pipe', 'pipe', 'pipe'] });
    let output = '', errors = '', buffer = '', sent = 0;
    child.stdout.on('data', chunk => {
      const text = chunk.toString();
      output += text;
      buffer += text;
      while (buffer.includes('iot> ') && sent < commands.length) {
        buffer = buffer.slice(buffer.indexOf('iot> ') + 5);
        const command = commands[sent++];
        if (command === '__terminate__') child.kill();
        else child.stdin.write(command + '\n');
      }
    });
    child.stderr.on('data', chunk => { errors += chunk.toString(); });
    child.on('error', reject);
    child.on('close', code => (code === 0 || commands.at(-1) === '__terminate__') && sent === commands.length ? resolve(output) : reject(new Error('CLI failed: ' + errors)));
  });
}
await new Promise(resolve => setTimeout(resolve, 4200));
await runCli(['network off', 'button', '__terminate__']);
const beforeRestart = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'));
const savedId = beforeRestart.queue[0]?.event.eventId;
check('separate CLI saves offline button', !!savedId && beforeRestart.network === false);
await runCli(['status', 'network on', 'status', 'quit']);
const afterRestart = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'));
events = await get('/iot/events', family.data.accessToken);
check('separate process restart sends same id once', afterRestart.queue.length === 0 && events.data.filter(e => e.externalId === savedId).length === 1);
const firstCli = spawn(process.execPath, ['iot/cli.mjs', run], { stdio: ['pipe', 'pipe', 'pipe'] });
await new Promise((resolve, reject) => {
  firstCli.stdout.on('data', chunk => { if (chunk.toString().includes('iot> ')) resolve(); });
  firstCli.on('error', reject);
  firstCli.on('exit', () => reject(new Error('First CLI exited before lock check')));
});
const secondCode = await new Promise((resolve, reject) => {
  const second = spawn(process.execPath, ['iot/cli.mjs', run], { stdio: 'ignore' });
  second.on('error', reject);
  second.on('close', resolve);
});
const firstExit = new Promise(resolve => firstCli.on('close', resolve));
firstCli.stdin.write('quit\n');
check('second process cannot share a profile', secondCode !== 0 && await firstExit === 0);
console.log('IoT checks passed:', count);
