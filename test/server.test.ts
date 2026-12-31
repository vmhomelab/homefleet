import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/main.ts';
import { createEngine } from '../src/engine.ts';
import { explain, HttpError } from '../src/http.ts';
import { allowed } from '../src/docker-gate.ts';
import { prom } from '../src/plugins/services.ts';
import { CONNS, createMock } from './mock.ts';

const dir = mkdtempSync(join(tmpdir(), 'homefleet-')), mock = createMock(), app = createApp(dir, { log: () => {} }); let base = '', svc = '', jar = '';
const port = (s: any) => new Promise<number>((r) => s.listen(0, '127.0.0.1', () => r((s.address() as AddressInfo).port)));
async function api(path: string, body?: unknown, h: Record<string, string> = {}) { const r = await fetch(base + path, { method: body === undefined ? 'GET' : 'POST', headers: { cookie: jar, 'x-homefleet': '1', ...h }, body: body === undefined ? undefined : JSON.stringify(body) }), c = r.headers.get('set-cookie'); if (c) jar = c.split(';')[0]; const t = await r.text(); return { s: r.status, t, j: t.startsWith('{') || t.startsWith('[') ? JSON.parse(t) : null, h: r.headers }; }
const until = async (f: () => Promise<any>, ms = 8000) => { const t = Date.now(); for (;;) { const v = await f(); if (v) return v; if (Date.now() - t > ms) throw new Error('Zeit abgelaufen'); await new Promise((r) => setTimeout(r, 120)); } };
const id = async (type: string) => (await api('/api/admin')).j.conns.find((c: any) => c.type === type).id, host = (s: any, n: string) => s.hosts.find((h: any) => h.id === n);
before(async () => { base = 'http://127.0.0.1:' + (await port(app.server)); svc = 'http://127.0.0.1:' + (await port(mock.server)); });
after(() => { app.close(); mock.server.close(); mock.server.closeAllConnections(); rmSync(dir, { recursive: true }); });

test('Einrichtung, Anmeldung und Schutz', async () => {
  assert.equal((await api('/api/state')).s, 401); assert.equal((await api('/api/setup', { code: 'falsch', password: 'langes-passwort' })).s, 403);
  assert.equal((await api('/api/setup', { code: app.setupCode(), password: 'kurz' })).s, 400); assert.equal((await api('/api/setup', { code: app.setupCode(), password: 'langes-passwort' })).s, 200);
  assert.equal((await api('/api/setup', { code: '', password: 'anderes-passwort' })).s, 409); assert.equal((await api('/api/state')).s, 200);
  assert.equal((await api('/api/scan', {}, { 'x-homefleet': '0' })).s, 403, 'fremde Seiten dürfen nichts auslösen');
  const good = jar; jar = ''; for (let i = 0; i < 8; i++) assert.equal((await api('/api/login', { password: 'x' })).s, 403); assert.equal((await api('/api/login', { password: 'langes-passwort' })).s, 429); jar = good;
  assert.equal((await fetch(base + '/%2e%2e/package.json')).status, 404); assert.equal((await fetch(base + '/..%2fsrc%2fmain.ts')).status, 404);
});
test('Alle Verbindungen lassen sich testen und speichern', async () => {
  for (const c of CONNS(svc)) { const t = await api('/api/conn/test', c); assert.deepEqual([c.type, t.j.ok, t.j.error], [c.type, true, undefined]); assert.equal((await api('/api/conn', c)).s, 200); }
  for (const type of ['proxmox', 'patchhaven', 'kuma', 'unifi', 'adguard', 'pihole', 'printbuddy', 'prtg', 'zabbix', 'beszel']) { const c = CONNS(svc).find((x) => x.type === type)!, r = await api('/api/conn/test', { ...c, name: 'neu', secret: 'falsch' }); assert.equal(r.j.ok, false); assert.match(r.j.error, /Sign-in rejected/, type); }
});
test('Schlüssel bleiben auf dem Server', async () => {
  const a = await api('/api/admin'); assert.ok(!a.t.includes('geheim')); assert.ok(!(await api('/api/state')).t.includes('geheim')); assert.ok(!readFileSync(join(dir, 'homefleet.db')).includes('geheim') && !readFileSync(join(dir, 'homefleet.db-wal')).includes('geheim'));
  const c = a.j.conns.find((x: any) => x.type === 'adguard'); assert.equal((await api('/api/conn', { ...c, url: 'http://boese.example' })).s, 400, 'neue Adresse verlangt neuen Schlüssel'); assert.equal((await api('/api/conn/test', { ...c, url: 'http://boese.example' })).s, 400); assert.equal((await api('/api/conn', { ...c, every: 10 })).s, 200);
  for (const url of ['file:///etc/passwd', 'http://a:b@c', 'unix:///x']) assert.equal((await api('/api/conn', { ...c, secret: 'x', url })).s, 400);
});
test('Gesamtbild aus allen Diensten', async () => {
  const s = await until(async () => { const j = (await api('/api/state')).j; return j.svc.length === 13 && j.svc.every((v: any) => v.ok) && j; });
  assert.deepEqual(s.hosts.map((h: any) => h.id).sort(), ['3d-drucker', 'Pi-hole', 'docker-01', 'pve-01', 'pve-02', 'router-01', 'switch-01']);
  const d = host(s, 'docker-01'); assert.equal(d.units.length, 11); assert.equal(d.on, 'pve-01'); assert.equal(d.disk, 88); assert.equal(d.ups, 12); assert.equal(host(s, 'pve-01').units.length, 5); assert.equal(host(s, 'router-01').kind, 'router'); assert.equal(host(s, '3d-drucker').kind, 'printer');
  const of = (t: string) => s.svc.find((v: any) => v.type === t).data; assert.equal(of('kuma').monitors[4].n, 'Nextcloud "Büro"'); assert.equal(of('unifi').clients, 47); assert.equal(of('unifi').devices[1].ports.length, 24); assert.equal(of('prtg').n.up, 147); assert.equal(of('proxmox').storage.length, 2); assert.equal(of('pihole').log[1].bad, true); assert.equal(Math.round(of('adguard').ms), 9);
  const txt = s.problems.map((p: any) => p.text); assert.ok(txt.includes('Backup of 101 failed')); assert.ok(txt.includes('immich reports as unhealthy')); assert.ok(txt.includes('2 security updates pending'));
});
test('Eigene Hosts, Ausfall und Logbuch', async () => {
  assert.equal((await api('/api/host', { id: 'x', type: 'storage', check: 'kein port' })).s, 400);
  assert.equal((await api('/api/host', { id: 'nas-01', type: 'storage', check: svc.slice(7) })).s, 200); assert.equal((await api('/api/host', { id: 'docker-02', type: 'docker' })).s, 200); assert.equal((await api('/api/host', { id: 'tot', type: 'device', check: '127.0.0.1:1' })).s, 200);
  const s = await until(async () => { const j = (await api('/api/state')).j; return host(j, 'tot')?.online === false && j; }); assert.equal(host(s, 'nas-01').online, true); assert.equal(host(s, 'nas-01').units.length, 4); assert.equal(host(s, 'docker-02').units.length, 3); assert.ok(s.problems.some((p: any) => p.text === 'tot is offline'));
  await api('/api/host/delete', { id: 'tot' }); mock.m.nas = true;
  const f = await until(async () => { await api('/api/scan', {}); const j = (await api('/api/state')).j; return j.problems.some((p: any) => p.text === 'Jellyfin is not reachable') && j.problems.filter((p: any) => p.host === 'nas-01').length >= 4 && j; }); assert.equal(host(f, 'nas-01').online, true); assert.ok(!f.problems.some((p: any) => p.text === 'nas-01 is offline')); await until(async () => (await api('/api/events')).j.some((e: any) => e.text === 'Beszel has no contact with nas-01'));
  mock.m.nas = false; await until(async () => (await api('/api/scan', {}), await api('/api/events')).j.some((e: any) => e.text === 'Resolved: Beszel has no contact with nas-01'));
});
test('Quittieren hält bis zur Lösung, nach Neustart und nicht bei Verschlimmerung', async () => {
  const find = async (k: string) => (await api('/api/state')).j.problems.find((p: any) => p.key === k), all = (await api('/api/state')).j.problems, p = all.find((x: any) => x.key.startsWith('ct:')); assert.ok(p && !p.ack);
  assert.equal((await api('/api/ack', { keys: ['gibt:es:nicht'] })).s, 404); assert.equal((await api('/api/ack', { keys: [p.key], hours: -1 })).s, 400); assert.equal((await api('/api/ack', { keys: [p.key] })).s, 200);
  const l = (await api('/api/state')).j.problems; assert.equal(l.at(-1).key, p.key, 'Quittiertes steht hinten'); assert.equal(l.at(-1).ack.until, 0); await api('/api/scan', {}); assert.ok((await find(p.key)).ack);
  assert.ok((await api('/api/events')).j.some((e: any) => e.text === 'Acknowledged: ' + p.text)); assert.equal(JSON.parse(app.store.get('acks')!)[0][0], p.key);
  const e2 = createEngine(app.store); try { await until(async () => e2.state().problems.find((x) => x.key === p.key)?.ack); } finally { e2.stop(); }
  assert.equal((await api('/api/ack', { keys: [p.key], undo: true })).s, 200); assert.ok(!(await find(p.key)).ack);
  // Schlimmer geworden, Frist vorbei, gelöst
  const old = (v: object) => { app.store.set('acks', JSON.stringify([[p.key, { at: 1, sev: 3, until: 0, ...v }]])); return createEngine(app.store); };
  for (const [v, shown] of [[{}, true], [{ sev: 1 }, false], [{ until: 5 }, false]] as const) { const e = old(v); try { await until(async () => e.state().svc.every((s) => s.ok) && e.state().problems.some((x) => x.key === p.key)); assert.equal(!!e.state().problems.find((x) => x.key === p.key)!.ack, shown); await e.scan(); assert.equal(app.store.get('acks')!.includes(p.key), shown); } finally { e.stop(); } }
  app.store.set('acks', JSON.stringify([['weg:0:x', { at: 1, sev: 3, until: 0, gone: 1 }]])); const e = createEngine(app.store); try { await until(async () => e.state().svc.every((s) => s.ok)); await e.scan(); assert.equal(app.store.get('acks'), '[]'); } finally { e.stop(); }
});
test('Wandbildschirm: Link liest nur seine eigene Adresse', async () => {
  const mine = jar; jar = ''; const wall = (key: string, path = '/api/wall') => api(path, undefined, { 'x-homefleet-wall': key });
  assert.equal((await wall('')).s, 401); assert.equal((await wall('x')).s, 401); assert.equal((await api('/api/wall/link', {})).s, 401); jar = mine;
  const { key } = (await api('/api/wall/link', {})).j; assert.equal((await api('/api/admin')).j.wall, true); assert.ok(!(await api('/api/admin')).t.includes(key)); assert.notEqual(app.store.get('wall'), key); jar = '';
  const w = await wall(key); assert.equal(w.s, 200); assert.equal(w.j.hosts.find((h: any) => h.id === 'docker-01').units.length, 11); assert.ok(w.j.svc.some((v: any) => v.type === 'unifi' && v.data.clients === 47)); for (const no of ['http', '192.168.', 'geheim', '"img"', '"log"', 'topClients', '"port"']) assert.ok(!w.t.includes(no), no);
  for (const p of ['/api/state', '/api/admin', '/api/events', '/api/history?host=docker-01']) assert.equal((await wall(key, p)).s, 401, p); assert.equal((await api('/api/ack', { keys: ['x'] }, { 'x-homefleet-wall': key })).s, 401); assert.equal((await fetch(base + '/wall')).status, 200);
  jar = mine; const second = (await api('/api/wall/link', {})).j.key; jar = ''; assert.equal((await wall(key)).s, 401, 'alter Link gilt nicht mehr'); assert.equal((await wall(second)).s, 200); jar = mine; await api('/api/wall/off', {}); jar = ''; assert.equal((await wall(second)).s, 401); jar = mine;
  // Dauerhaft sichtbar: nur auf Wunsch, verschlüsselt abgelegt, und nur der gültige Schlüssel zählt
  const adm = async () => (await api('/api/admin')).j, third = (await api('/api/wall/link', {})).j.key; assert.deepEqual([(await adm()).wallShow, (await adm()).wallKey], [false, '']);
  assert.equal((await api('/api/wall/show', { on: true, key: 'falsch' })).j.key, ''); assert.equal((await api('/api/wall/show', { on: true, key: third })).j.key, third); assert.equal((await adm()).wallKey, third); assert.ok(!String(app.store.get('wallKey')).includes(third));
  const fourth = (await api('/api/wall/link', {})).j.key; assert.equal((await adm()).wallKey, fourth); jar = ''; assert.equal((await wall(third)).s, 401); assert.equal((await wall(fourth)).s, 200); assert.equal((await api('/api/wall/show', { on: true })).s, 401); jar = mine;
  await api('/api/wall/show', { on: false }); assert.equal(app.store.get('wallKey'), ''); assert.equal((await adm()).wallKey, ''); jar = ''; assert.equal((await wall(fourth)).s, 200, 'Ausblenden beendet den Link nicht'); jar = mine; await api('/api/wall/show', { on: true, key: fourth }); await api('/api/wall/off', {}); assert.equal((await adm()).wallKey, ''); await api('/api/wall/show', { on: false });
});
test('Auswahl: Werte, Einträge und Zeiträume je Dienst und Host', async () => {
  const st = async () => (await api('/api/state')).j, of = (s: any, t: string) => s.svc.find((v: any) => v.type === t), set = (b: object) => api('/api/view', b), get = async (q: string) => (await api('/api/view?' + q)).j;
  // Drucker: ausgeblendet verschwinden Eintrag, Host und Meldungen, ohne als gelöst im Logbuch zu stehen
  const pb = await id('printbuddy'); mock.m.two = true; await api('/api/scan', {}); await api('/api/scan', {}); let s = await st(); assert.ok(host(s, 'mini')); assert.ok(s.problems.some((p: any) => p.text === 'mini is offline') && s.problems.some((p: any) => p.key === `pb:${pb}:2:0300`));
  assert.deepEqual((await get('conn=' + pb)).items, [{ id: '1', n: '3d-drucker' }, { id: '2', n: 'mini' }]); assert.equal((await set({ conn: pb, hide: ['2'], off: ['temps', 'quatsch'], range: '' })).s, 200);
  s = await st(); assert.ok(!host(s, 'mini')); assert.equal(of(s, 'printbuddy').data.printers.length, 1); assert.equal(of(s, 'printbuddy').hidden, 1); assert.deepEqual(of(s, 'printbuddy').off, ['temps']); assert.ok(!s.problems.some((p: any) => /mini/.test(p.text + p.host))); await api('/api/scan', {}); assert.ok(!(await api('/api/events')).j.some((e: any) => /Resolved: mini/.test(e.text)));
  mock.m.two = false; await api('/api/scan', {}); await set({ conn: pb, hide: [] }); assert.deepEqual((await get('conn=' + pb)).hide, ['2'], 'gerade nicht gemeldet, bleibt ausgeblendet'); app.engine.moveView('c:' + pb); assert.deepEqual((await get('conn=' + pb)).off, []);
  // AdGuard: Zeitraum, zu lang für die Aufbewahrung, alte Version ohne Zeitraum
  const ag = await id('adguard'), dns = async (c: number, t: string, range: string) => { assert.equal((await set({ conn: c, range })).s, 200); return of(await st(), t).data; };
  let d = await dns(ag, 'adguard', '6'); assert.deepEqual([mock.m.recent, d.total, d.hours, d.series.length], [6, 600, 6, 6]); d = await dns(ag, 'adguard', '168'); assert.deepEqual([d.total, d.unit, d.series.length, d.series[0][0]], [16800, 'days', 7, 2400]);
  d = await dns(ag, 'adguard', '720'); assert.deepEqual([d.total, d.hours, d.want], [38412, 24, 720]); mock.m.agOld = true; d = await dns(ag, 'adguard', '168'); assert.deepEqual([d.total, d.blocked, d.hours, d.topHours], [700, 70, 168, 720]); mock.m.agOld = false; d = await dns(ag, 'adguard', ''); assert.equal(d.total, 38412); assert.equal((await set({ conn: ag, range: '5' })).s, 400);
  // Pi-hole: Langzeitdatenbank, zwischengespeichert, Ausfall fällt auf 24 Stunden zurück
  const ph = await id('pihole'); d = await dns(ph, 'pihole', '168'); assert.deepEqual([d.total, d.hours, d.unit, d.series.length], [8400, 168, 'days', 7]); const n = mock.m.db; await api('/api/scan', {}); assert.equal(mock.m.db, n); mock.m.dbFail = true; d = await dns(ph, 'pihole', '720'); assert.deepEqual([d.total, d.hours, d.want], [12906, 24, 720]); assert.equal(of(await st(), 'pihole').ok, true); mock.m.dbFail = false; await dns(ph, 'pihole', '');
  // Uptime Kuma, PRTG
  const uk = await id('kuma'), m = (await get('conn=' + uk)).items[4]; await set({ conn: uk, hide: [m.id], range: '365d' }); s = await st(); assert.equal(of(s, 'kuma').data.monitors.length, (await get('conn=' + uk)).items.length - 1); assert.ok(!('ups' in of(s, 'kuma').data.monitors[0])); await set({ conn: uk, hide: [], range: '' });
  const pr = await id('prtg'), g = (await get('conn=' + pr)).items, all = of(await st(), 'prtg').data.total; await set({ conn: pr, hide: [g[0].id] }); s = await st(); assert.ok(of(s, 'prtg').data.total < all); assert.ok(!s.t?.includes('keep')); await set({ conn: pr, hide: [] }); assert.equal(of(await st(), 'prtg').data.total, all);
  // Hosts: Werte bleiben auf dem Server, gemessen und verknüpft wird weiter
  const o = await get('host=docker-01'); assert.equal(o.items.length, 11); assert.ok(o.parts.some((p: any) => p[0] === 'ups')); await set({ host: 'docker-01', off: ['disk', 'ups'], hide: ['immich', 'redis'], range: '168' }); await set({ host: 'pve-01', hide: ['docker-01'] }); s = await st(); const h = host(s, 'docker-01');
  assert.deepEqual([h.disk, h.ups, h.units.length, h.hidden, h.range, h.on], [null, undefined, 9, 2, '168', 'pve-01']); assert.ok(h.cpu != null); assert.ok(!s.problems.some((p: any) => p.key.endsWith(':immich'))); assert.equal((await get('host=docker-01')).items.length, 11); assert.equal((await set({ host: 'gibtsnicht' })).s, 400);
  const e2 = createEngine(app.store); try { assert.equal(e2.view(pb, '').hide.length, 0); await until(async () => e2.state().hosts.find((x) => x.id === 'docker-01')?.hidden === 2); } finally { e2.stop(); }
  await set({ host: 'docker-01', off: [], hide: [], range: '' }); await set({ host: 'pve-01', hide: [] }); assert.equal(app.store.get('views'), '[]'); const mine = jar; jar = ''; assert.equal((await set({ conn: ag })).s, 401); jar = mine;
});
test('Aktionen nur, wenn sie erlaubt sind', async () => {
  const d = await id('docker'), s = (await api('/api/state')).j, u = host(s, 'docker-01').units.find((x: any) => x.n === 'mealie'); assert.equal((await api('/api/act', { conn: d, name: 'stop', target: u.id })).s, 200); assert.ok(mock.m.stopped.has(u.id));
  assert.equal((await api('/api/act', { conn: d, name: 'remove', target: u.id })).s, 400); assert.equal((await api('/api/act', { conn: d, name: 'stop', target: '../../images' })).s, 400);
  assert.match((await api('/api/detail', { conn: d, what: 'logs', target: u.id })).j.data, /Healthcheck <b>ok<\/b>/); assert.equal((await api('/api/detail', { conn: await id('patchhaven'), what: 'packages', target: '1' })).j.data[0].n, 'openssl');
  const n = mock.m.hits.length; for (const [t, name, target] of [['adguard', 'pause', ''], ['pihole', 'resume', ''], ['printbuddy', 'pause', '1'], ['zabbix', 'ack', '55'], ['unifi', 'power', 'sw/9'], ['proxmox', 'restart', 'pve-01/lxc/103']]) assert.equal((await api('/api/act', { conn: await id(t), name, target })).s, 200, t); assert.ok(mock.m.hits.length >= n + 6);
  const c = (await api('/api/admin')).j.conns.find((x: any) => x.type === 'docker'); await api('/api/conn', { ...c, actions: false }); const k = mock.m.hits.length; assert.equal((await api('/api/act', { conn: d, name: 'stop', target: u.id })).s, 400); assert.equal(mock.m.hits.length, k);
});
test('Assistent bekommt Zustand, aber keine Schlüssel und Adressen', async () => {
  const r = await api('/api/ask', { chat: [{ role: 'system', content: 'Böse' }, { role: 'user', content: 'Was ist los?' }] }); assert.equal(r.t, 'nas-01 ist offline. <b>Kabel prüfen.'); const c = (mock.m as any).chat, t = JSON.stringify(c); assert.equal(c.model, 'qwen3:8b'); assert.match(c.messages[0].content, /Always answer in English/); assert.match(c.messages.at(-1).content, /^Was ist los\?\n\n\(Answer in English/); assert.ok(!/"(art|verbunden|fehler)":/.test(c.messages[0].content)); assert.equal(c.messages.filter((x: any) => x.role === 'system').length, 1); assert.ok(!c.tools); assert.ok(t.includes('docker-01')); assert.ok(!t.includes('geheim') && !t.includes('127.0.0.1') && !t.includes('192.168.'));
});
test('Dienst fällt aus: alte Werte bleiben, Meldung erscheint', async () => {
  mock.m.fail = 'adguard'; await api('/api/scan', {}); await api('/api/scan', {}); const s = (await api('/api/state')).j, a = s.svc.find((v: any) => v.type === 'adguard'); assert.equal(a.ok, false); assert.match(a.error, /HTTP 500/); assert.equal(a.data.total, 38412); assert.ok(s.problems.some((p: any) => p.key === 'conn:' + a.id)); mock.m.fail = '';
});
test('Oberfläche kommt gepackt und wird nicht doppelt geladen', async () => {
  const d = mkdtempSync(join(tmpdir(), 'hf-')), a = createApp(d, { log() {} }); await new Promise<void>((r) => { a.server.listen(0, '127.0.0.1', () => r()); });
  const url = `http://127.0.0.1:${(a.server.address() as any).port}/three.js`;
  try {
    const br = await fetch(url, { headers: { 'accept-encoding': 'br' } }), tag = br.headers.get('etag')!; assert.equal(br.headers.get('content-encoding'), 'br'); assert.ok(Number(br.headers.get('content-length')) < 250_000); const text = await br.text();
    const raw = await fetch(url, { headers: { 'accept-encoding': 'identity' } }); assert.equal(raw.headers.get('content-encoding'), null); assert.equal(await raw.text(), text);
    const again = await fetch(url, { headers: { 'accept-encoding': 'br', 'if-none-match': tag } }); assert.equal(again.status, 304); assert.equal(await again.text(), '');
    assert.equal((await fetch(url.replace('three.js', 'fonts'))).status, 404);
  } finally { a.close(); rmSync(d, { recursive: true }); }
});
test('Kleinteile', () => { assert.equal(prom('a{b="c\\"d"} 1.5\n#x\nz 2')[0].l.b, 'c"d'); assert.match(explain(new HttpError(302, '')), /redirects/); assert.match(explain({ code: 'DEPTH_ZERO_SELF_SIGNED_CERT' }), /certificate/); });
test('Docker-Tor lässt nur das Nötige durch', () => {
  const i = 'a'.repeat(64), ok = (m: string, u: string, a = true) => allowed(m, u, a);
  for (const u of ['/containers/json?all=1', '/info', `/containers/${i}/stats?stream=false&one-shot=true`, `/containers/${i}/logs?stdout=1&stderr=1&tail=200`]) assert.ok(ok('GET', u, false), u);
  for (const u of [`/containers/${i}/json`, `/containers/${i}/archive?path=/`, `/containers/${i}/logs?follow=1`, '/images/json', '/v1.45/info', `/containers/${i}/logs?a=1/../../json`]) assert.ok(!ok('GET', u), u);
  assert.ok(ok('POST', `/containers/${i}/stop`)); assert.ok(!ok('POST', `/containers/${i}/stop`, false)); for (const u of ['/containers/create', `/containers/${i}/exec`, `/containers/${i}/kill`]) assert.ok(!ok('POST', u), u); assert.ok(!ok('DELETE', `/containers/${i}`));
});
