import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { RoleClient } from './role-client.mjs';

const [run, role] = process.argv.slice(2);
const client = await RoleClient.connect(run, role);
const lock = path.join(client.dir, 'client.lock');
try {
  const fd = fs.openSync(lock, 'wx', 0o600); fs.writeFileSync(fd, String(process.pid)); fs.closeSync(fd);
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
  const recovery = path.join(client.dir, 'recovery.lock');
  const fd = fs.openSync(recovery, 'wx', 0o600);
  try {
    const pid = Number(fs.readFileSync(lock, 'utf8'));
    if (!Number.isInteger(pid) || pid <= 0) throw new Error('Invalid lock');
    try { process.kill(pid, 0); throw new Error('Client is already running'); } catch (probe) { if (probe.code !== 'ESRCH') throw probe; }
    fs.unlinkSync(lock);
    const next = fs.openSync(lock, 'wx', 0o600); fs.writeFileSync(next, String(process.pid)); fs.closeSync(next);
  } finally { fs.closeSync(fd); fs.unlinkSync(recovery); }
}
const reader = createInterface({ input: process.stdin, output: process.stdout });
const display = (label, data) => console.log(label, JSON.stringify(data));
const prompt = () => client.state.language === 'uk' ? 'role> ' : 'role-en> ';
try {
  console.log('HomeCare Assist •', role, '• user', client.userId, '•', Intl.DateTimeFormat('uk-UA', { dateStyle: 'medium', timeStyle: 'medium' }).format(new Date()));
  console.log('status | lang uk/en | notifications | requests | visits | detail ID | accept ID | reject ID | schedule ID | checkin ID place [code] | network on/off | draft ID | sync | review ID revision approve/reject | journal | summary | settings days | quit');
  while (true) {
    let input;
    try { input = await reader.question(prompt()); } catch { break; }
    const [command, ...args] = input.trim().split(/\s+/);
    try {
      if (command === 'quit') break;
      if (command === 'status') display('STATUS', { role, userId: client.userId, ...client.state });
      else if (command === 'lang') { client.setLanguage(args[0]); display('LANGUAGE', args[0]); }
      else if (['notifications', 'requests', 'visits', 'journal', 'summary'].includes(command)) {
        const route = command === 'summary' ? '/summaries' : '/' + command;
        const data = await client.api('GET', route);
        display(command.toUpperCase(), data);
        if (command === 'visits') for (const visit of data) console.log('LOCAL TIME', visit.id, new Date(visit.scheduledAt).toLocaleString(client.state.language === 'uk' ? 'uk-UA' : 'en-US'));
      } else if (command === 'detail') display('DETAIL', await client.api('GET', '/visits/' + args[0]));
      else if (['accept', 'reject'].includes(command)) display('DECISION', await client.api('PATCH', '/requests/' + args[0] + '/decision', { decision: command }));
      else if (command === 'schedule') display('SCHEDULE', await client.schedule(args[0]));
      else if (command === 'checkin') display('CHECKIN', await client.checkin(args[0], args[1], args[2]));
      else if (command === 'network' && ['on', 'off'].includes(args[0])) { client.setNetwork(args[0] === 'on'); display('NETWORK', client.state.network); }
      else if (command === 'draft') display('DRAFT', client.draft(args[0], [{ title: 'Перевірити продукти', done: true }, { title: 'Полити рослини', done: true }, { title: 'Підготувати ліки за списком', done: false }]));
      else if (command === 'sync') display('SYNC', await client.sync());
      else if (command === 'review' && ['approve', 'reject'].includes(args[2])) display('REVIEW', await client.api('POST', '/visits/' + args[0] + '/review', { approved: args[2] === 'approve', expectedRevision: Number(args[1]), comment: args[2] === 'reject' ? 'Потрібне уточнення' : 'Перевірено' }));
      else if (command === 'settings') display('SETTINGS', await client.api('PATCH', '/admin/settings', { summaryDays: Number(args[0]) }));
      else console.log('Невідома команда / Unknown command');
    } catch (error) { console.error('ERROR', error.message); }
  }
} finally {
  reader.close();
  if (fs.existsSync(lock) && fs.readFileSync(lock, 'utf8') === String(process.pid)) fs.unlinkSync(lock);
}
