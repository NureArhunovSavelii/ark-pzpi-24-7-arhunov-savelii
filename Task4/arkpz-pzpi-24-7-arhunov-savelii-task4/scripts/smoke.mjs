import 'node:process';
import { randomUUID } from 'node:crypto';

import {createInterface} from 'node:readline/promises';
import fs from 'node:fs';
const BASE = process.env.API_BASE;
const PASS = process.env.DEMO_PASSWORD;
if(!process.env.HC_RUN || !PASS || !/^http:\/\/127\.0\.0\.1:\d+\/api$/.test(BASE)) throw Error('Use demo.ps1');
const interactive=process.env.HC_SHOW==='yes';
const reader=interactive ? createInterface({input:process.stdin,output:process.stdout}):null;
async function pause(title){
 if(reader) await reader.question(title+' [Enter] ');
}
const spec=await (await fetch(BASE.replace('/api','/docs-json'))).json();
const operations=Object.entries(spec.paths).flatMap(([path,ops])=>Object.keys(ops).map(method=>method.toUpperCase()+' '+path));
console.log(operations);
if(!interactive)fs.writeFileSync('docs/openapi.json',JSON.stringify(spec,null,2));
const seen=new Set();
await pause('Вхід і реєстрація пристрою');
let passed = 0;
const checks = [];
function ok(name, result) { if (!result) throw new Error(`FAIL: ${name}`); passed++; checks.push(name); console.log(`PASS ${passed}: ${name}`); }
async function api(method, path, body, token, extra = {}) {
  const route=method+' /api'+path.replace(/[a-f0-9-]{36}/g,'{id}');
  seen.add(route);
  const r = await fetch(BASE + path, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra }, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => ({}));
  if(interactive) console.log(route,r.status);
  return { status: r.status, data };
}
async function login(email) {
  const r = await api('POST', '/auth/login', { email, password: PASS });
  if (r.status !== 201) throw new Error(`Unable to login ${email}: ${JSON.stringify(r.data)}`);
  return r.data.accessToken;
}

const admin = await login('admin@example.test');
const family = await login('family@example.test');
const caregiver = await login('caregiver@example.test');
ok('Авторизація трьох ролей', !!admin && !!family && !!caregiver);
let r = await api('GET', '/journal');
ok('Неавторизований запит заблоковано (401)', r.status === 401);
r = await api('POST', '/devices', { name: 'Forbid' }, caregiver);
ok('Роль доглядальника не може створювати пристрої (403)', r.status === 403);
r = await api('POST', '/devices', { name: 'ESP32 Lab2 ' + randomUUID().slice(0, 8) }, admin);
ok('Адміністратор реєструє пристрій', r.status === 201 && !!r.data.id && !!r.data.apiToken);
const deviceId = r.data.id, deviceToken = r.data.apiToken;
ok('Список пристроїв', (await api('GET','/devices',undefined,family)).data.some(d=>d.id===deviceId && !d.tokenHash));
await pause('Події та повторення');
const eventId = randomUUID();
const event = { deviceId, eventId, type: 'HELP_BUTTON', happenedAt: new Date().toISOString() };
r = await api('POST', '/iot/events', event, undefined, { 'x-device-token': deviceToken });
ok('IoT кнопка створює запит допомоги', r.status === 201 && r.data.created && !!r.data.helpRequestId);
const requestId = r.data.helpRequestId;
r = await api('POST', '/iot/events', event, undefined, { 'x-device-token': deviceToken });
ok('Повторна подія не створює дубліката', r.status === 201 && r.data.created === false && r.data.helpRequestId === requestId);
const send = body=>api('POST','/iot/events',body,undefined,{'x-device-token':deviceToken});
const temp={...event,eventId:randomUUID(),type:'TEMPERATURE',temperatureC:22.6};
const pair=await Promise.all([send(temp),send(temp)]);
ok('Одночасні запити',pair.filter(x=>x.data.created===true).length===1 && pair.some(x=>x.data.created===false));
ok('Конфлікт температури',(await send({...temp,temperatureC:23})).status===409);
ok('Конфлікт типу',(await send({...event,type:'DOOR_OPEN'})).status===409);
ok('Конфлікт часу',(await send({...event,happenedAt:'2020-01-01T00:00:00Z'})).status===409);
ok('Відсутнє значення',(await send({...temp,temperatureC:null})).status===400);
r=pair[0];
ok('Дані температури зберігаються', r.status === 201 && r.data.event.temperatureC === 22.6);
r = await api('POST', '/iot/events', { deviceId, eventId: randomUUID(), type: 'DOOR_OPEN', happenedAt: new Date().toISOString() }, undefined, { 'x-device-token': deviceToken });
ok('Подія геркона зберігається', r.status === 201 && r.data.event.type === 'DOOR_OPEN');
console.log({eventId,requestId});
ok('Три події',(await api('GET','/iot/events',undefined,family)).data.filter(e=>e.deviceId===deviceId).length===3);
ok('Один запит',(await api('GET','/requests',undefined,caregiver)).data.filter(e=>e.deviceId===deviceId).length===1);
await pause('Прийняття запиту і візит');
r = await api('PATCH', `/requests/${requestId}/decision`, { decision: 'accept' }, caregiver);
ok('Доглядальник приймає запит', r.status === 200 && r.data.status === 'accepted');
r = await api('POST', '/visits', { requestId, scheduledAt: new Date().toISOString() }, family);
ok('Родич планує візит і отримує QR-код', r.status === 201 && !!r.data.id && !!r.data.qrCode);
const visitId = r.data.id, qrCode = r.data.qrCode;
console.log({visitId});
ok('План візитів',(await api('GET','/visits',undefined,caregiver)).data.some(v=>v.id===visitId));
ok('Неправильний QR',(await api('POST',`/visits/${visitId}/check-in`,{qrCode:'incorrect'},caregiver)).status===400);
r = await api('POST', `/visits/${visitId}/check-in`, { qrCode }, caregiver);
ok('QR-код підтверджує прибуття', r.status === 201 && r.data.status === 'checked_in');
r = await api('POST', `/visits/${visitId}/submit`, { tasks: [{ title: 'Перевірити продукти', done: true }, { title: 'Полити квіти', done: true }] }, caregiver);
ok('Доглядальник синхронізує чеклист', r.status === 201 && r.data.status === 'submitted');
await pause('Підтвердження родичем та журнал');
r = await api('POST', `/visits/${visitId}/review`, { approved: true, comment: 'Виконано' }, family);
ok('Родич підтверджує візит', r.status === 201 && r.data.status === 'confirmed');
r = await api('GET', '/journal', undefined, family);
ok('Дії збережені в журналі БД', r.status === 200 && r.data.some(x => x.action === 'visit.confirmed' && x.entityId === visitId));
r = await api('GET', '/summaries', undefined, family);
ok('Зведення використовує підтверджені записи', r.status === 200 && r.data.visitsConfirmed >= 1 && r.data.generator === 'deterministic_template');
console.log(r.data.text, r.data.generator);
ok('Покриття основних операцій ЛР2', operations.filter(route => !route.includes('/admin/') && !route.includes('/account/') && !route.includes('/notifications') && !route.includes('/reopen') && route !== 'GET /api/visits/{id}').every(route=>seen.has(route)));
reader?.close();
console.log(`\nУСПІХ: ${passed} перевірок, використано Postgres через REST API.`);
