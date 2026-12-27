import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { RoleClient, request } from '../client/role-client.mjs';

const run = process.env.HC_RUN;
if (!/^[a-z][a-z0-9]{0,20}$/.test(run ?? '') || !/^https:\/\/127\.0\.0\.1:\d+\/api$/.test(process.env.API_BASE ?? '') || process.env.DB_NAME !== 'hc2_' + run) throw new Error('Use isolated HTTPS profile');
const profileDir = path.resolve('.lab', 'lab2-' + run);
const profile = JSON.parse(fs.readFileSync(path.join(profileDir, 'profile.json'), 'utf8'));
if (profile.dir !== profileDir || profile.run !== run) throw new Error('Wrong profile');
let count = 0;
function check(name, value) {
  if (!value) throw new Error('FAIL ' + name);
  console.log('PASS', ++count, name);
}
async function cli(file, args, commands, prompt) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [file, ...args], { stdio: ['pipe', 'pipe', 'pipe'] });
    let output = '', errors = '', buffer = '', sent = 0;
    child.stdout.on('data', chunk => {
      const text = chunk.toString();
      output += text;
      buffer += text;
      const match = buffer.match(prompt);
      if (match && sent < commands.length) {
        buffer = buffer.slice(match.index + match[0].length);
        const command = commands[sent++];
        setTimeout(() => child.stdin.write(command + '\n'), command.startsWith('temp ') ? 160 : 10);
      }
    });
    child.stderr.on('data', chunk => { errors += chunk.toString(); });
    child.on('error', reject);
    child.on('close', code => code === 0 && sent === commands.length ? resolve({ output, errors }) : reject(new Error('CLI failed: ' + errors)));
  });
}
const role = (who, commands) => cli('client/cli.mjs', [run, who], commands, /role(?:-en)?> /);
const iot = commands => cli('iot/cli.mjs', [run], commands, /iot> /);
const adminResult = await role('admin', ['settings 1', 'settings 7', 'quit']);
check('admin changes period 1 then 7', adminResult.output.includes('"summaryDays":1') && adminResult.output.includes('"summaryDays":7'));
await iot(['config 3 100 300 uk', 'temp 20', 'temp 22', 'temp 24', 'network off', 'button', 'quit']);
const iotFile = path.join(profileDir, 'iot', 'state.json');
const offlineIot = JSON.parse(fs.readFileSync(iotFile, 'utf8'));
const button = offlineIot.queue.find(item => item.event.type === 'HELP_BUTTON')?.event;
check('IoT button persisted offline', !!button && offlineIot.network === false);
const family = await RoleClient.connect(run, 'family');
const before = await family.api('GET', '/iot/events');
check('offline IoT event absent on server', !before.some(event => event.externalId === button.eventId));
await iot(['status', 'network on', 'status', 'quit']);
const sentIot = JSON.parse(fs.readFileSync(iotFile, 'utf8'));
const events = await family.api('GET', '/iot/events');
const event = events.find(item => item.externalId === button.eventId);
const temperature = events.find(item => item.type === 'TEMPERATURE' && item.temperatureC === 22);
const requests = await family.api('GET', '/requests');
const help = requests.find(item => item.eventId === event?.id);
check('restarted IoT delivers exactly one request', sentIot.queue.length === 0 && events.filter(item => item.externalId === button.eventId).length === 1 && requests.filter(item => item.eventId === event.id).length === 1 && !!help);
check('server received average temperature 22', !!temperature);
const caregiver = await RoleClient.connect(run, 'caregiver');
const notifications = await caregiver.api('GET', '/notifications');
const notification = notifications.find(item => item.requestId === help.id);
const latency = notification ? new Date(notification.createdAt).getTime() - new Date(event.receivedAt).getTime() : null;
check('caregiver sees one addressed notification', notifications.filter(item => item.requestId === help.id).length === 1);
console.log('Notification timestamp delta ms:', latency);
const accepted = await role('caregiver', ['lang en', 'notifications', 'accept ' + help.id, 'quit']);
check('caregiver accepts request in role client', accepted.output.includes('"status":"accepted"') && accepted.output.includes('role-en>'));
const scheduled = await role('family', ['requests', 'schedule ' + help.id, 'visits', 'quit']);
const match = scheduled.output.match(/SCHEDULE (\{[^\r\n]*\})/);
const visit = match && JSON.parse(match[1]);
check('family schedules visit in role client', !!visit?.id && visit.requestId === help.id && scheduled.output.includes('LOCAL TIME'));
const handoff = JSON.parse(fs.readFileSync(path.join(profileDir, 'roles', 'handoff.json'), 'utf8'));
if (!handoff[visit.id]) throw new Error('Missing local visit code');
const drafted = await role('caregiver', ['visits', 'checkin ' + visit.id + ' home-room ' + handoff[visit.id], 'network off', 'draft ' + visit.id, 'quit']);
const offlineCaregiver = await RoleClient.connect(run, 'caregiver');
const pending = offlineCaregiver.state.queue[0];
const detailBefore = await family.api('GET', '/visits/' + visit.id);
check('caregiver check-in and offline draft retained', drafted.output.includes('"status":"checked_in"') && !!pending && offlineCaregiver.state.network === false && detailBefore.submissions.length === 0);
const emptySummary = await family.api('GET', '/summaries');
if (emptySummary.completionPercent !== null) throw new Error('Expected no confirmed visit');
offlineCaregiver.setNetwork(true);
let drop = true;
offlineCaregiver.transport = async (...args) => {
  const result = await request(...args);
  if (drop && args[0] === 'POST' && args[1].endsWith('/submit')) { drop = false; throw new Error('Simulated lost response'); }
  return result;
};
const lost = await offlineCaregiver.sync();
const retained = JSON.parse(fs.readFileSync(offlineCaregiver.file, 'utf8'));
const resent = await role('caregiver', ['status', 'sync', 'quit']);
const familyDetail = await family.api('GET', '/visits/' + visit.id);
const caregiverAfter = await RoleClient.connect(run, 'caregiver');
check('offline retry returns one revision', lost.pending === 1 && retained.queue[0]?.submissionId === pending.submissionId && resent.output.includes('"pending":0') && caregiverAfter.state.queue.length === 0 && familyDetail.submissions.length === 1 && familyDetail.submissions[0].submissionId === pending.submissionId);
const reviewed = await role('family', ['detail ' + visit.id, 'review ' + visit.id + ' 1 approve', 'journal', 'summary', 'quit']);
const finalVisit = await family.api('GET', '/visits/' + visit.id);
const finalRequests = await family.api('GET', '/requests');
const journal = await family.api('GET', '/journal');
const summary = await family.api('GET', '/summaries');
const actions = ['iot.event_received', 'request.created', 'request.accepted', 'visit.scheduled', 'visit.checked_in', 'visit.submitted', 'request.completed', 'visit.confirmed'];
check('family confirms, journal and summary match', reviewed.output.includes('"status":"confirmed"') && finalVisit.status === 'confirmed' && finalRequests.find(item => item.id === help.id)?.status === 'completed' && actions.every(action => journal.some(entry => entry.action === action)) && summary.tasksDone === 2 && summary.tasksTotal === 3 && summary.completionPercent === 66.7 && summary.isLLMGenerated === false);
let familyDraftRejected = false;
try { family.draft(visit.id, pending.tasks); } catch { familyDraftRejected = true; }
check('family cannot submit caregiver checklist', familyDraftRejected);
const negativeDir = path.join(profileDir, 'roles', 'negative-test');
fs.mkdirSync(negativeDir);
const negative = new RoleClient(profileDir, negativeDir, caregiverAfter.base, caregiverAfter.ca, caregiverAfter.token, caregiverAfter.userId, caregiverAfter.role);
negative.state.queue.push({ ...pending, tasks: [{ title: 'Conflicting payload', done: true }], blocked: null });
negative.save();
const conflict = await negative.sync();
const unchanged = await family.api('GET', '/visits/' + visit.id);
check('409 conflict retains draft without changing server', conflict.pending === 1 && conflict.blocked === 'HTTP 409' && unchanged.submissions.length === 1);
console.log('TRACE', JSON.stringify({ eventId: button.eventId, requestId: help.id, visitId: visit.id, submissionId: pending.submissionId, completionPercent: summary.completionPercent, generator: summary.generator }));
console.log('Lab5 checks passed:', count);
