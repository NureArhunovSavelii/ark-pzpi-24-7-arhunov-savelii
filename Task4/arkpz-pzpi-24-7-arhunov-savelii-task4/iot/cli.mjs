import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Simulator, requestJson } from './simulator.mjs';

const run = process.argv[2];
if (!/^[a-z][a-z0-9]{0,20}$/.test(run ?? '')) throw new Error('Вкажіть ім’я профілю малими латинськими літерами та цифрами');
const profileDir = path.resolve('.lab', 'lab2-' + run);
const profile = JSON.parse(fs.readFileSync(path.join(profileDir, 'profile.json'), 'utf8'));
if (profile.dir !== profileDir || profile.run !== run) throw new Error('Невірний профіль');
const dir = path.join(profileDir, 'iot');
fs.mkdirSync(dir, { recursive: true });
const lock = path.join(dir, 'process.lock');
try {
  const fd = fs.openSync(lock, 'wx', 0o600);
  fs.writeFileSync(fd, String(process.pid));
  fs.closeSync(fd);
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
  const recovery = path.join(dir, 'recovery.lock');
  const recoveryFd = fs.openSync(recovery, 'wx', 0o600);
  try {
    const pid = Number(fs.readFileSync(lock, 'utf8'));
    if (!Number.isInteger(pid) || pid <= 0) throw new Error('Невідома блокировка процесу');
    try { process.kill(pid, 0); throw new Error('Симулятор цього профілю вже запущено'); }
    catch (probe) {
      if (probe.code !== 'ESRCH') throw probe;
    }
    fs.unlinkSync(lock);
    const fd = fs.openSync(lock, 'wx', 0o600);
    fs.writeFileSync(fd, String(process.pid));
    fs.closeSync(fd);
  } finally {
    fs.closeSync(recoveryFd);
    fs.unlinkSync(recovery);
  }
}
let reader;
let timer;
let simulator;
try {
  const base = 'https://127.0.0.1:' + profile.api + '/api';
  const ca = fs.readFileSync(path.join(profileDir, 'ca.pem'));
  const credentials = path.join(dir, 'credentials.json');
  let device;
  if (fs.existsSync(credentials)) {
    device = JSON.parse(fs.readFileSync(credentials, 'utf8'));
    if (device.base !== base) throw new Error('Адреса сервера не відповідає профілю');
  } else {
    const login = await requestJson(base + '/auth/login', { email: 'admin@example.test', password: profile.demo }, ca);
    if (login.status !== 201 || !login.data.accessToken) throw new Error('Вхід адміністратора не виконано');
    const registration = await requestJson(base + '/devices', { name: 'Симулятор ' + run, carePlace: 'home-room' }, ca, null, login.data.accessToken);
    if (registration.status !== 201 || !registration.data.id || !registration.data.apiToken) throw new Error('Пристрій не зареєстровано');
    device = { base, id: registration.data.id, apiToken: registration.data.apiToken };
    fs.writeFileSync(credentials, JSON.stringify(device), { flag: 'wx', mode: 0o600 });
  }
  simulator = new Simulator(dir, device, ca, base);
  const label = (uk, en) => simulator.state.settings.language === 'uk' ? uk : en;
  const showStatus = () => {
    const status = simulator.status();
    const indicators = {
      ready: label('готовий', 'ready'), sent: label('відправлено', 'sent'),
      offline: label('немає зв’язку', 'connection error'), error: label('помилка', 'error'),
    };
    console.log(label('СТАН', 'STATUS'), JSON.stringify({ ...status, indicatorText: indicators[status.indicator] }));
  };
  console.log('СИМУЛЯЦІЯ / SIMULATION. Пристрій / Device:', device.id);
  console.log(label('Команди:', 'Commands:'), 'status | config N interval debounce uk/en | temp °C | button | door open/close | network on/off | flush | retry | quit');
  showStatus();
  timer = setInterval(() => simulator.flush().catch(error => console.error(error.message)), 2000);
  reader = createInterface({ input: process.stdin, output: process.stdout });
  while (true) {
    let input;
    try { input = await reader.question('iot> '); } catch { break; }
    const [command, ...args] = input.trim().split(/\s+/);
    try {
      if (command === 'quit') break;
      if (command === 'status') showStatus();
      else if (command === 'config') {
        const settings = simulator.configure({ window: Number(args[0]), intervalMs: Number(args[1]), debounceMs: Number(args[2]), language: args[3] });
        console.log(label('НАЛАШТУВАННЯ', 'SETTINGS'), JSON.stringify(settings));
      }
      else if (command === 'temp') {
        const result = simulator.temperature(Number(args[0]));
        console.log('TEMPERATURE', JSON.stringify(result), '°F', Number(args[0]) * 9 / 5 + 32);
      } else if (command === 'button') console.log('BUTTON', JSON.stringify(simulator.button()));
      else if (command === 'door' && ['open', 'close'].includes(args[0])) console.log('DOOR', JSON.stringify(simulator.door(args[0] === 'open')));
      else if (command === 'network' && ['on', 'off'].includes(args[0])) { simulator.setNetwork(args[0] === 'on'); console.log('NETWORK', args[0]); }
      else if (command === 'retry') { simulator.retryBlocked(); console.log('RETRY'); }
      else if (command !== 'flush') console.log(label('Невідома команда', 'Unknown command'));
      if (simulator.state.network) await simulator.flush();
    } catch (error) { console.error('ERROR', error.message); }
  }
} finally {
  if (timer) clearInterval(timer);
  if (reader) reader.close();
  while (simulator?.busy) await new Promise(resolve => setTimeout(resolve, 50));
  if (fs.existsSync(lock) && fs.readFileSync(lock, 'utf8') === String(process.pid)) fs.unlinkSync(lock);
}
