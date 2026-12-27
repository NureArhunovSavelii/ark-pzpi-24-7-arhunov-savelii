import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import { randomUUID } from 'node:crypto';

function atomicJson(file, data) {
  const tmp = file + '.' + randomUUID() + '.tmp';
  const fd = fs.openSync(tmp, 'wx', 0o600);
  try { fs.writeFileSync(fd, JSON.stringify(data, null, 2)); fs.fsyncSync(fd); }
  finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
}

export function request(method, url, ca, token, body) {
  return new Promise((resolve, reject) => {
    const req = https.request(url, {
      method, ca, timeout: 5000,
      headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: 'Bearer ' + token } : {}) },
    }, response => {
      let raw = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { raw += chunk; if (raw.length > 2000000) req.destroy(new Error('Response too large')); });
      response.on('end', () => {
        try { resolve({ status: response.statusCode, data: JSON.parse(raw) }); }
        catch { reject(new Error('Invalid JSON response')); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('Timeout')));
    req.on('error', reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
}

export class RoleClient {
  static async connect(run, role) {
    if (!/^[a-z][a-z0-9]{0,20}$/.test(run) || !['admin', 'family', 'caregiver'].includes(role)) throw new Error('Invalid profile or role');
    const profileDir = path.resolve('.lab', 'lab2-' + run);
    const profile = JSON.parse(fs.readFileSync(path.join(profileDir, 'profile.json'), 'utf8'));
    if (profile.dir !== profileDir || profile.run !== run) throw new Error('Wrong profile');
    const ca = fs.readFileSync(path.join(profileDir, 'ca.pem'));
    const base = 'https://127.0.0.1:' + profile.api + '/api';
    const login = await request('POST', base + '/auth/login', ca, null, { email: role + '@example.test', password: profile.demo });
    if (login.status !== 201 || login.data.role !== role || !login.data.userId) throw new Error('Role login failed');
    const dir = path.join(profileDir, 'roles', login.data.userId);
    fs.mkdirSync(dir, { recursive: true });
    return new RoleClient(profileDir, dir, base, ca, login.data.accessToken, login.data.userId, role);
  }

  constructor(profileDir, dir, base, ca, token, userId, role, transport = request) {
    Object.assign(this, { profileDir, dir, base, ca, token, userId, role, transport });
    this.file = path.join(dir, 'state.json');
    this.state = fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, 'utf8')) : { userId, role, network: true, language: 'uk', queue: [] };
    if (this.state.userId !== userId || this.state.role !== role || !Array.isArray(this.state.queue)) throw new Error('Wrong local user state');
  }

  save() { atomicJson(this.file, this.state); }
  setNetwork(online) { this.state.network = online; this.save(); }
  setLanguage(language) {
    if (!['uk', 'en'].includes(language)) throw new Error('Invalid language');
    this.state.language = language;
    this.save();
  }

  async api(method, route, body) {
    if (!this.state.network) throw new Error('Клієнт офлайн / Client offline');
    const result = await this.transport(method, this.base + route, this.ca, this.token, body);
    if (result.status >= 400) throw new Error('HTTP ' + result.status + ' ' + (result.data.message ?? ''));
    return result.data;
  }

  async schedule(requestId) {
    if (this.role !== 'family') throw new Error('Family role required');
    const visit = await this.api('POST', '/visits', { requestId, scheduledAt: new Date().toISOString() });
    const file = path.join(this.profileDir, 'roles', 'handoff.json');
    const handoff = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    handoff[visit.id] = visit.qrCode;
    atomicJson(file, handoff);
    return { id: visit.id, requestId: visit.requestId, caregiverId: visit.caregiverId, scheduledAt: visit.scheduledAt, status: visit.status };
  }

  async checkin(id, carePlace, manualCode) {
    if (this.role !== 'caregiver') throw new Error('Caregiver role required');
    const handoff = manualCode ? {} : JSON.parse(fs.readFileSync(path.join(this.profileDir, 'roles', 'handoff.json'), 'utf8'));
    const qrCode = manualCode || handoff[id];
    if (!qrCode) throw new Error('Visit code not found in local handoff');
    return this.api('POST', '/visits/' + id + '/check-in', { qrCode, carePlace });
  }

  draft(visitId, tasks) {
    if (this.role !== 'caregiver') throw new Error('Caregiver role required');
    if (!/^[0-9a-f-]{36}$/i.test(visitId) || !Array.isArray(tasks) || !tasks.length || tasks.some(t => typeof t.title !== 'string' || typeof t.done !== 'boolean')) throw new Error('Invalid checklist');
    if (this.state.queue.some(item => item.visitId === visitId)) throw new Error('Pending checklist already exists');
    const item = { visitId, submissionId: randomUUID(), clientSubmittedAt: new Date().toISOString(), tasks, blocked: null };
    this.state.queue.push(item);
    this.save();
    return { visitId, submissionId: item.submissionId, tasks: item.tasks };
  }

  async sync() {
    if (this.role !== 'caregiver') throw new Error('Caregiver role required');
    if (!this.state.network) throw new Error('Клієнт офлайн / Client offline');
    const receipts = [];
    while (this.state.queue.length) {
      const item = this.state.queue[0];
      if (item.blocked) break;
      try {
        const response = await this.transport('POST', this.base + '/visits/' + item.visitId + '/submit', this.ca, this.token,
          { submissionId: item.submissionId, clientSubmittedAt: item.clientSubmittedAt, tasks: item.tasks });
        if (response.status === 201 && response.data.submissionId === item.submissionId) {
          receipts.push(response.data);
          this.state.queue.shift();
          this.save();
        } else {
          if ([400, 401, 403, 404, 409].includes(response.status)) { item.blocked = 'HTTP ' + response.status; this.save(); }
          break;
        }
      } catch {
        break;
      }
    }
    return { receipts, pending: this.state.queue.length, blocked: this.state.queue[0]?.blocked ?? null };
  }
}
