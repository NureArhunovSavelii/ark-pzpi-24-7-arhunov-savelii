import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import { randomUUID } from 'node:crypto';

const CAPACITY = 100;

function atomicJson(file, data) {
  const tmp = file + '.' + randomUUID() + '.tmp';
  const fd = fs.openSync(tmp, 'wx', 0o600);
  try {
    fs.writeFileSync(fd, JSON.stringify(data, null, 2));
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
}

export function validSettings(settings) {
  return Number.isInteger(settings.window) && settings.window >= 1 && settings.window <= 10
    && Number.isInteger(settings.intervalMs) && settings.intervalMs >= 100 && settings.intervalMs <= 60000
    && Number.isInteger(settings.debounceMs) && settings.debounceMs >= 50 && settings.debounceMs <= 2000
    && ['uk', 'en'].includes(settings.language);
}

export function requestJson(url, body, ca, token, bearer) {
  return new Promise((resolve, reject) => {
    const request = https.request(url, {
      method: 'POST', ca, timeout: 5000,
      headers: { 'content-type': 'application/json', ...(token ? { 'x-device-token': token } : {}), ...(bearer ? { authorization: 'Bearer ' + bearer } : {}) },
    }, response => {
      let raw = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { raw += chunk; if (raw.length > 200000) request.destroy(new Error('Response too large')); });
      response.on('end', () => {
        try { resolve({ status: response.statusCode, data: JSON.parse(raw) }); }
        catch { reject(new Error('Invalid JSON response')); }
      });
    });
    request.on('timeout', () => request.destroy(new Error('Timeout')));
    request.on('error', reject);
    request.end(JSON.stringify(body));
  });
}

export class Simulator {
  constructor(dir, device, ca, base, sender = requestJson) {
    this.dir = dir;
    this.device = device;
    this.ca = ca;
    this.base = base;
    this.sender = sender;
    this.file = path.join(dir, 'state.json');
    this.busy = false;
    this.state = fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, 'utf8')) : {
      settings: { window: 3, intervalMs: 100, debounceMs: 300, language: 'uk' },
      queue: [], samples: [], door: 'closed', network: true, lastButton: null, lastSample: null, indicator: 'ready',
    };
    if (!validSettings(this.state.settings) || !Array.isArray(this.state.queue)) throw new Error('Invalid saved state');
    this.save();
  }

  save() { atomicJson(this.file, this.state); }

  configure(settings) {
    const next = { ...this.state.settings, ...settings };
    if (!validSettings(next)) throw new Error('Invalid settings');
    if (next.window !== this.state.settings.window) this.state.samples = [];
    this.state.settings = next;
    this.save();
    return next;
  }

  enqueue(type, now, temperatureC) {
    if (this.state.queue.length >= CAPACITY) throw new Error('Queue full');
    const event = { deviceId: this.device.id, eventId: randomUUID(), type, happenedAt: new Date(now).toISOString() };
    if (temperatureC !== undefined) event.temperatureC = temperatureC;
    this.state.queue.push({ event, blocked: null });
    return event;
  }

  button(now = Date.now()) {
    if (!Number.isFinite(now)) throw new Error('Invalid time');
    if (this.state.lastButton !== null && now - this.state.lastButton < this.state.settings.debounceMs) return null;
    const event = this.enqueue('HELP_BUTTON', now);
    this.state.lastButton = now;
    this.state.indicator = this.state.network ? 'ready' : 'offline';
    this.save();
    return event;
  }

  door(open, now = Date.now()) {
    if (typeof open !== 'boolean') throw new Error('Door must be boolean');
    if (open && this.state.door === 'closed') {
      const event = this.enqueue('DOOR_OPEN', now);
      this.state.door = 'open';
      this.save();
      return event;
    }
    this.state.door = open ? 'open' : 'closed';
    this.save();
    return null;
  }

  temperature(value, now = Date.now()) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < -50 || value > 100) throw new Error('Invalid temperature');
    if (this.state.lastSample !== null && now - this.state.lastSample < this.state.settings.intervalMs) return { skipped: true };
    const samples = [...this.state.samples, value].slice(-this.state.settings.window);
    let event = null;
    const total = samples.reduce((sum, item) => sum + item, 0);
    if (samples.length === this.state.settings.window) {
      event = this.enqueue('TEMPERATURE', now, total / samples.length);
    }
    this.state.samples = samples;
    this.state.lastSample = now;
    this.save();
    return { samples, total, average: event?.temperatureC ?? null, event };
  }

  setNetwork(online) {
    this.state.network = online;
    this.state.indicator = online ? 'ready' : 'offline';
    this.save();
  }

  retryBlocked() {
    if (this.state.queue[0]?.blocked) this.state.queue[0].blocked = null;
    this.state.indicator = this.state.network ? 'ready' : 'offline';
    this.save();
  }

  async flush() {
    if (this.busy || !this.state.network) return;
    this.busy = true;
    try {
      while (this.state.network && this.state.queue.length) {
        const item = this.state.queue[0];
        if (item.blocked) break;
        try {
          const response = await this.sender(this.base + '/iot/events', item.event, this.ca, this.device.apiToken);
          if (response.status === 201 && typeof response.data.created === 'boolean'
              && response.data.event?.externalId === item.event.eventId
              && response.data.event?.deviceId === item.event.deviceId) {
            this.state.queue.shift();
            this.state.indicator = 'sent';
            this.save();
            console.log('ACK', item.event.eventId, 'created=' + response.data.created, 'request=' + (response.data.helpRequestId ?? '-'));
            continue;
          }
          if ([400, 401, 403, 409].includes(response.status)) {
            item.blocked = 'HTTP ' + response.status;
            this.state.indicator = 'error';
            this.save();
            console.log('BLOCKED', item.event.eventId, item.blocked);
          } else {
            this.state.indicator = 'offline';
            this.save();
          }
          break;
        } catch (error) {
          this.state.indicator = 'offline';
          this.save();
          console.log('CONNECTION ERROR', error.message);
          break;
        }
      }
    } finally { this.busy = false; }
  }

  status() {
    return { deviceId: this.device.id, settings: this.state.settings, network: this.state.network,
      indicator: this.state.indicator, door: this.state.door, samples: this.state.samples, queue: this.state.queue };
  }
}
