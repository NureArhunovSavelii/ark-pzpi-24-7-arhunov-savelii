import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import pg from 'pg';
const reader = process.env.HC_SHOW === 'yes' ? createInterface({ input: process.stdin, output: process.stdout }) : null;
async function pause(title) { if (reader) await reader.question(title + ' [Enter] '); }

const base = process.env.API_BASE;
const password = process.env.DEMO_PASSWORD;
if (!process.env.HC_RUN || !password || !/^https?:\/\/127\.0\.0\.1:\d+\/api$/.test(base)) throw Error('Use isolated stand');
let count = 0;
function check(name, value) {
  if (!value) throw Error('FAIL ' + name);
  console.log('PASS', ++count, name);
}
async function call(method, route, body, token, headers = {}) {
  const response = await fetch(base + route, {
    method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: 'Bearer ' + token } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, body: await response.json() };
}
async function login(email) {
  const response = await call('POST', '/auth/login', { email, password });
  check('login ' + email, response.status === 201);
  return response.body.accessToken;
}
const admin = await login('admin@example.test');
const family = await login('family@example.test');
const caregiver = await login('caregiver@example.test');
await pause('Права та налаштування');
let response = await call('GET', '/summaries', null, family);
check('empty result', response.status === 200 && response.body.completionPercent === null);
response = await call('PATCH', '/admin/settings', { summaryDays: 7 }, family);
check('family cannot change settings', response.status === 403);
response = await call('PATCH', '/admin/settings', { summaryDays: 7 }, admin);
check('admin changes period', response.status === 200 && response.body.summaryDays === 7);
response = await call('PATCH', '/admin/settings', { summaryDays: 0 }, admin);
check('invalid period refused', response.status === 400);
response = await call('GET', '/admin/export', null, admin);
const exported = response.body;
check('export versioned settings', exported.format === 'homecare-settings' && exported.settings.summaryDays === 7);
response = await call('POST', '/admin/import/preview', { ...exported, version: 99 }, admin);
check('invalid version rejected', response.status === 400);
response = await call('POST', '/admin/import/preview', exported, admin);
check('import preview', response.status === 201 && response.body.valid && !response.body.applied);
response = await call('POST', '/admin/import/apply', exported, admin);
check('import settings', response.status === 201 && response.body.applied);
response = await call('POST', '/devices', { name: 'Lab3 test', carePlace: 'home-room' }, admin);
await pause('Повідомлення та редакції візиту');
const device = response.body;
response = await call('POST', '/admin/import/apply', exported, admin);
check('import blocked on populated domain', response.status === 400);
response = await call('POST', '/iot/events', { deviceId: device.id, eventId: randomUUID(), type: 'HELP_BUTTON', happenedAt: new Date().toISOString() }, null, { 'x-device-token': device.apiToken });
const requestId = response.body.helpRequestId;
response = await call('GET', '/notifications', null, caregiver);
check('recipient notification', response.body.filter(item => item.requestId === requestId).length === 1);
await call('PATCH', '/requests/' + requestId + '/decision', { decision: 'accept' }, caregiver);
response = await call('POST', '/visits', { requestId, scheduledAt: new Date().toISOString() }, family);
const visit = response.body;
response = await call('POST', '/visits/' + visit.id + '/check-in', { qrCode: visit.qrCode, carePlace: 'wrong-place' }, caregiver);
check('wrong care place rejected', response.status === 400);
response = await call('POST', '/visits/' + visit.id + '/check-in', { qrCode: visit.qrCode, carePlace: 'home-room' }, caregiver);
check('correct care place accepted', response.status === 201);
const submit = { submissionId: randomUUID(), clientSubmittedAt: new Date().toISOString(), tasks: [{ title: 'One', done: true }, { title: 'Two', done: true }, { title: 'Three', done: false }] };
response = await call('POST', '/visits/' + visit.id + '/submit', submit, caregiver);
check('first submission', response.status === 201 && response.body.revision === 1);
response = await call('POST', '/visits/' + visit.id + '/submit', submit, caregiver);
check('retry idempotent', response.status === 201 && response.body.revision === 1);
response = await call('POST', '/visits/' + visit.id + '/submit', { ...submit, tasks: [{ title: 'Changed', done: true }] }, caregiver);
check('changed payload rejected', response.status === 409);
response = await call('POST', '/visits/' + visit.id + '/submit', { ...submit, clientSubmittedAt: '2020-01-01T00:00:00.000Z' }, caregiver);
check('changed client time rejected', response.status === 409);
response = await call('GET', '/visits/' + visit.id, null, family);
check('family sees revision', response.status === 200 && response.body.submissions.length === 1);
response = await call('GET', '/summaries', null, family);
check('unconfirmed excluded', response.body.tasksTotal === 0 && response.body.completionPercent === null);
const reviews = await Promise.all([
  call('POST', '/visits/' + visit.id + '/review', { approved: true }, family),
  call('POST', '/visits/' + visit.id + '/review', { approved: true }, family),
]);
check('concurrent review is applied once', reviews.filter(item => item.status === 201 && item.body.status === 'confirmed').length === 1 && reviews.filter(item => item.status === 409).length === 1);
response = await call('GET', '/summaries', null, family);
check('two out of three', response.body.tasksDone === 2 && response.body.tasksTotal === 3 && response.body.completionPercent === 66.7);
console.log('Підтверджені задачі:', response.body.tasksDone, '/', response.body.tasksTotal, '=', response.body.completionPercent, '%');
response = await call('POST', '/iot/events', { deviceId: device.id, eventId: randomUUID(), type: 'HELP_BUTTON', happenedAt: new Date().toISOString() }, null, { 'x-device-token': device.apiToken });
const oldRequest = response.body.helpRequestId;
await call('PATCH', '/requests/' + oldRequest + '/decision', { decision: 'accept' }, caregiver);
response = await call('POST', '/visits', { requestId: oldRequest, scheduledAt: new Date().toISOString() }, family);
const oldVisit = response.body;
await call('POST', '/visits/' + oldVisit.id + '/check-in', { qrCode: oldVisit.qrCode }, caregiver);
await call('POST', '/visits/' + oldVisit.id + '/submit', { submissionId: randomUUID(), tasks: [{ title: 'Earlier', done: true }] }, caregiver);
await call('POST', '/visits/' + oldVisit.id + '/review', { approved: true }, family);
if (process.env.DB_HOST !== '127.0.0.1' || process.env.DB_NAME !== 'hc2_' + process.env.HC_RUN) throw Error('Wrong fixture database');
const db = new pg.Client({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT), database: process.env.DB_NAME, user: process.env.DB_USERNAME, password: process.env.DB_PASSWORD });
await db.connect();
try {
  const marker = await db.query("SELECT shobj_description(oid, 'pg_database') label FROM pg_database WHERE datname=current_database()");
  if (marker.rows[0].label !== 'hc2:' + process.env.HC_RUN) throw Error('Wrong fixture marker');
  await db.query('UPDATE visits SET "confirmedAt" = now() - interval \'5 days\' WHERE id = $1 AND status = \'confirmed\'', [oldVisit.id]);
} finally { await db.end(); }
response = await call('GET', '/summaries', null, family);
check('seven day period three out of four', response.body.tasksDone === 3 && response.body.tasksTotal === 4 && response.body.completionPercent === 75);
console.log('Сім днів:', response.body.tasksDone, '/', response.body.tasksTotal, '=', response.body.completionPercent, '%');
const yesterday = new Date(Date.now() - 86400000).toISOString();
response = await call('GET', '/summaries?from=' + encodeURIComponent(yesterday), null, family);
check('explicit one day period', response.body.tasksDone === 2 && response.body.tasksTotal === 3 && response.body.completionPercent === 66.7);
console.log('Один день:', response.body.tasksDone, '/', response.body.tasksTotal, '=', response.body.completionPercent, '%');
await pause('Зауваження, повторна редакція і обчислення');
response = await call('POST', '/visits/' + visit.id + '/reopen', {}, family);
check('confirmed cannot reopen', response.status === 409);
response = await call('POST', '/iot/events', { deviceId: device.id, eventId: randomUUID(), type: 'HELP_BUTTON', happenedAt: new Date().toISOString() }, null, { 'x-device-token': device.apiToken });
const secondRequest = response.body.helpRequestId;
await call('PATCH', '/requests/' + secondRequest + '/decision', { decision: 'accept' }, caregiver);
response = await call('POST', '/visits', { requestId: secondRequest, scheduledAt: new Date().toISOString() }, family);
const secondVisit = response.body;
await call('POST', '/visits/' + secondVisit.id + '/check-in', { qrCode: secondVisit.qrCode }, caregiver);
await call('POST', '/visits/' + secondVisit.id + '/submit', { submissionId: randomUUID(), tasks: [{ title: 'Old', done: true }] }, caregiver);
await call('POST', '/visits/' + secondVisit.id + '/review', { approved: false, comment: 'Please correct' }, family);
response = await call('POST', '/visits/' + secondVisit.id + '/reopen', {}, family);
check('reopen rejected visit', response.body.status === 'checked_in');
response = await call('POST', '/visits/' + secondVisit.id + '/submit', { submissionId: randomUUID(), tasks: [{ title: 'Revised', done: false }] }, caregiver);
check('second revision', response.body.revision === 2);
response = await call('POST', '/visits/' + secondVisit.id + '/review', { approved: true, expectedRevision: 1 }, family);
check('stale review rejected', response.status === 409);
response = await call('POST', '/visits/' + secondVisit.id + '/review', { approved: true, expectedRevision: 2 }, family);
check('revised visit confirmed', response.body.status === 'confirmed');
response = await call('GET', '/visits/' + secondVisit.id, null, family);
check('history retained', response.body.submissions.length === 2);
response = await call('GET', '/summaries', null, family);
check('only current revision counted', response.body.tasksDone === 3 && response.body.tasksTotal === 5 && response.body.completionPercent === 60);
response = await call('GET', '/admin/users', null, admin);
await pause('Адміністрування, згода та доступ');
const user = response.body.find(item => item.email === 'caregiver@example.test');
check('user list hides password hash', !JSON.stringify(response.body).includes('passwordHash'));
response = await call('POST', '/admin/users', { email: 'temp@example.test', name: 'Temporary', password: password, role: 'family' }, admin);
check('create user', response.status === 201 && !response.body.passwordHash);
const temporaryUser = response.body;
const temporaryToken = await login('temp@example.test');
response = await call('PATCH', '/admin/users/' + temporaryUser.id + '/role', { role: 'caregiver' }, admin);
check('change user role', response.status === 200 && response.body.role === 'caregiver');
response = await call('GET', '/requests', null, temporaryToken);
check('old role token blocked', response.status === 401);
const newTemporaryToken = await login('temp@example.test');
response = await call('GET', '/visits/' + visit.id, null, newTemporaryToken);
check('other caregiver visit forbidden', response.status === 403);
response = await call('GET', '/requests', null, newTemporaryToken);
check('other caregiver completed requests hidden', !response.body.some(item => item.id === requestId));
response = await call('PATCH', '/account/consent', { consent: false }, newTemporaryToken);
check('revoke consent', response.status === 200 && !response.body.consent);
response = await call('GET', '/requests', null, newTemporaryToken);
check('revoked user blocked', response.status === 401);
response = await call('PATCH', '/account/consent', { consent: true }, newTemporaryToken);
check('renew consent', response.status === 200 && response.body.consent);
response = await call('PATCH', '/admin/devices/' + device.id + '/active', { active: false }, admin);
check('deactivate device', response.status === 200 && !response.body.active);
response = await call('POST', '/iot/events', { deviceId: device.id, eventId: randomUUID(), type: 'HELP_BUTTON', happenedAt: new Date().toISOString() }, null, { 'x-device-token': device.apiToken });
check('disabled device rejected', response.status === 401);
response = await call('PATCH', '/admin/users/' + user.id + '/active', { active: false }, admin);
check('deactivate caregiver', response.status === 200 && !response.body.active);
response = await call('GET', '/requests', null, caregiver);
check('old token blocked', response.status === 401);
response = await call('PATCH', '/admin/users/' + user.id + '/active', { active: true }, admin);
check('reactivate caregiver', response.status === 200 && response.body.active);
response = await call('GET', '/journal', null, family);
check('admin actions audited', response.body.some(item => item.action === 'admin.settings_changed') && response.body.some(item => item.action === 'admin.user_active_changed'));
console.log('Lab3 checks passed:', count);
reader?.close();
