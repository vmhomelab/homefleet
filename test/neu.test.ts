import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../src/main.ts';
import { rate } from '../src/plugins/hosts.ts';
import { freeze } from '../src/past.ts';
import { CONNS, createMock, MORE } from './mock.ts';

const dir = mkdtempSync(join(tmpdir(), 'hf-')), mock = createMock(), app = createApp(dir, { log() {}, wait: { strain: 0, minute: 0, gone: 0 } }); let base = '', svc = '', jar = '', nut = 0;
const port = (s: any) => new Promise<number>((r) => s.listen(0, '127.0.0.1', () => r(s.address().port)));
const as = async (who: string, p: string, b?: any) => { const r = await fetch(base + p, { method: b ? 'POST' : 'GET', headers: { cookie: who, 'x-homefleet': '1' }, body: b && JSON.stringify(b) }), t = await r.text(); return { s: r.status, t, j: JSON.parse(t), c: r.headers.get('set-cookie')?.split(';')[0] || '' }; };
const api = (p: string, b?: any) => as(jar, p, b), state = async () => (await api('/api/state')).j, scan = () => api('/api/scan', {});
const until = async (f: () => any) => { for (let i = 0; i < 160; i++) { const v = await f(); if (v) return v; await new Promise((r) => setTimeout(r, 50)); } throw new Error('Zeit abgelaufen: ' + f); };
const of = (s: any, t: string) => s.svc.find((v: any) => v.type === t), host = (s: any, n: string) => s.hosts.find((h: any) => h.id === n);
before(async () => {
  base = 'http://127.0.0.1:' + (await port(app.server)); svc = 'http://127.0.0.1:' + (await port(mock.server)); nut = await port(mock.nut); jar = (await api('/api/setup', { code: app.setupCode(), password: 'langes-passwort' })).c;
  for (const c of [...CONNS(svc), ...MORE(svc, nut)]) assert.equal((await api('/api/conn', c)).s, 200); await until(async () => (await state()).svc.every((v: any) => v.ok));
});
after(() => { app.close(); for (const s of [mock.server, mock.nut]) s.close(); mock.server.closeAllConnections(); rmSync(dir, { recursive: true }); });

test('Drucker steuern: nur mit Freigabe, mit geprüften Werten', async () => {
  const c = (await api('/api/admin')).j.conns.find((x: any) => x.type === 'printbuddy'), act = (name: string, target: string) => api('/api/act', { conn: c.id, name, target }), hits = () => mock.m.hits.filter((h: string) => /^(pr|plug):/.test(h));
  await api('/api/conn', { ...c, actions: false }); assert.equal((await act('stop', '1')).s, 400); assert.equal((await act('plug-off', '1/7')).s, 400); assert.equal(hits().length, 0); await api('/api/conn', { ...c, actions: true }); await until(async () => of(await state(), 'printbuddy').data);
  const p = of(await state(), 'printbuddy').data.printers[0]; assert.deepEqual([p.ctl.speed, p.ctl.nozzle, p.ctl.bed, p.ctl.chamber, p.ctl.light, p.ctl.fans.part], [2, 220, 60, null, false, 100]); assert.deepEqual(p.plugs.map((x: any) => [x.n, x.kind, x.on, x.main]), [['Printer outlet', 'plug', true, true], ['Meter', 'read', true, false], ['Vent', 'script', null, false]]); assert.equal(p.plugs[0].watt, 118.4); assert.ok(!JSON.stringify(p).includes('10.0.0.77'));
  for (const [n, t] of [['speed', '1/5'], ['speed', '1/1.5'], ['nozzle', '1/351'], ['nozzle', '1/-1'], ['bed', '1/141'], ['bed', '1/'], ['bed', '1/60&x=1'], ['light', '1/2'], ['fan-part', '1/101'], ['home', '1'], ['stop', '9'], ['toString', '1'], ['plug-off', '1/8'], ['plug-off', '1/9'], ['plug-on', '1/10'], ['plug-on', '1/7/../8']]) assert.equal((await act(n, t)).s, n === 'plug-on' && t.startsWith('1/7') ? 200 : 400, n + ' ' + t);
  mock.m.hits.length = 0; for (const [n, t] of [['speed', '1/3'], ['nozzle', '1/0'], ['bed', '1/55'], ['light', '1/1'], ['fan-aux', '1/40'], ['stop', '1']]) assert.equal((await act(n, t)).s, 200, n);
  assert.deepEqual(hits(), ['pr:print-speed?mode=3', 'pr:temperature/nozzle?target=0', 'pr:temperature/bed?target=55', 'pr:chamber-light?on=true', 'pr:fan-speed?fan=aux&speed=40', 'pr:print/stop']);
  assert.ok((await api('/api/events')).j.some((e: any) => e.text === '3d-drucker: bed set to 55 °C')); await scan(); assert.equal((await act('home', '1')).s, 200);
  await act('plug-off', '1/7'); await scan(); let s = await state(); assert.equal(host(s, '3d-drucker').online, null, 'ausgeschaltet ist keine Störung'); assert.equal(of(s, 'printbuddy').data.printers[0].state, 'off'); assert.ok(!s.problems.some((x: any) => x.host === '3d-drucker')); assert.equal((await act('plug-on', '1/9')).s, 200);
  await act('plug-on', '1/7'); mock.m.print = 'RUNNING'; await scan(); s = await state(); assert.equal(host(s, '3d-drucker').online, true);
});
test('Wartung gilt auch für einzelne Dienste und ihre Container', async () => {
  const id = of(await state(), 'kuma').id; const hot = (x: any) => x.problems.filter((p: any) => p.key === 'conn:' + id && !p.ack).length; mock.m.fail = 'kuma'; let s = await until(async () => { await scan(); const j = await state(); return hot(j) === 1 && j; });
  assert.equal((await api('/api/maintenance', { conn: 999, hours: 1 })).s, 400); await api('/api/maintenance', { conn: id, hours: 1 }); s = await state(); assert.equal(hot(s), 0); assert.equal(of(s, 'kuma').maint.conn, id); assert.equal(of(s, 'prtg').maint, undefined); await api('/api/maintenance', { conn: id, hours: -1 }); assert.equal(hot(await state()), 1); mock.m.fail = '';
  await api('/api/maintenance', { host: 'docker-01', hours: 1 }); s = await state(); assert.equal(host(s, 'docker-01').maint.by, 'docker-01'); assert.equal(of(s, 'prtg').maint.by, 'docker-01', 'gleiche Adresse wie der Docker-Host');
  const { key } = (await api('/api/wall/link', {})).j, w = await (await fetch(base + '/api/wall', { headers: { 'x-homefleet-wall': key } })).json(); assert.ok(w.hosts.find((h: any) => h.id === 'docker-01').maint); assert.equal(w.look.storm, true); await api('/api/maintenance', { host: 'docker-01', hours: -1 }); await scan();
});
test('Zeitreise: Bilder ohne Geheimnisse, Grenzen und Lücken', async () => {
  const a = (await api('/api/past')).j; assert.ok(a.from > 0); const s = await state(), now = Date.now(); app.store.snap(now - 6 * 36e5, freeze({ ...s, at: now - 6 * 36e5 } as any));
  const r = (await api('/api/past?at=' + (now - 6 * 36e5 + 6e4))).j; assert.equal(r.at, now - 6 * 36e5); assert.equal(r.gap, false); assert.equal(r.hosts.length, s.hosts.length); assert.equal(r.hosts[0].units.length, s.hosts[0].units.length); assert.equal((await api('/api/past?at=' + (now - 3 * 36e5))).j.gap, true); assert.equal((await api('/api/past?at=5')).j.at, now - 6 * 36e5, 'vor dem Anfang gilt das älteste Bild');
  const t = JSON.stringify(r); for (const x of ['geheim', '127.0.0.1', '192.168.', 'doubleclick', 'http://']) assert.ok(!t.includes(x), x); assert.ok(!r.svc.some((v: any) => v.can)); app.store.snap(now - 15 * 864e5, freeze(s as any)); app.store.tidy(); assert.equal((await api('/api/past')).j.from, now - 6 * 36e5);
});
test('Benutzer: Lesezugang sieht keine Adressen und darf nichts ändern', async () => {
  const add = (b: object) => api('/api/user', b); assert.equal((await add({ name: 'admin', password: 'langes-passwort' })).s, 400); assert.equal((await add({ name: '<b>', password: 'langes-passwort' })).s, 400); assert.equal((await add({ name: 'Anna', password: 'kurz' })).s, 400); assert.equal((await add({ name: 'Anna', role: 'chef', password: 'familie-liest-mit' })).s, 200); assert.equal((await add({ name: 'anna', password: 'familie-liest-mit' })).s, 400);
  const l = await as('', '/api/login', { name: 'ANNA', password: 'familie-liest-mit' }), anna = l.c; assert.equal(l.s, 200); assert.equal((await as('', '/api/login', { password: 'familie-liest-mit' })).s, 403); assert.equal((await as('', '/api/login', { name: 'anna', password: 'langes-passwort' })).s, 403); assert.deepEqual((await as(anna, '/api/me')).j, { setup: false, in: true, name: 'Anna', role: 'read', names: true }); assert.equal((await as('', '/api/me')).j.name, undefined);
  for (const p of ['/api/admin', '/api/alerts', '/api/users', '/api/view?host=docker-01', '/api/limits?host=docker-01', '/api/note?host=docker-01', '/api/dates', '/api/rules', '/api/cause']) assert.equal((await as(anna, p)).s, 403, p); const id = of(await state(), 'docker').id;
  for (const p of ['/api/act', '/api/detail', '/api/conn', '/api/conn/delete', '/api/host', '/api/ack', '/api/maintenance', '/api/user', '/api/user/delete', '/api/start', '/api/look', '/api/wall/link', '/api/wall/show', '/api/wall/off', '/api/password', '/api/ask', '/api/scan', '/api/alerts', '/api/view', '/api/note', '/api/date', '/api/date/delete', '/api/dates/warn', '/api/rule', '/api/rule/delete', '/api/cause', '/api/cause/set', '/api/user/2fa', '/api/backup', '/api/restore']) assert.equal((await as(anna, p, { conn: id, name: 'stop', role: 'admin' })).s, 403, p);
  const s = await as(anna, '/api/state'); assert.equal(s.s, 200); for (const x of ['127.0.0.1', '192.168.', 'http://', 'doubleclick', '"can":true', '100.64.']) assert.ok(!s.t.includes(x), x); mock.m.fail = 'kuma'; await until(async () => { await scan(); return (await as(anna, '/api/state')).j.problems.some((p: any) => p.text === 'No connection to Uptime Kuma'); }); mock.m.fail = '';
  assert.equal((await as(anna, '/api/past?at=' + Date.now())).s, 200); assert.equal((await add({ name: 'Anna', edit: true, role: 'admin' })).s, 200); assert.equal((await as(anna, '/api/state')).s, 401, 'Änderung meldet ab');
  const n = (await as('', '/api/login', { name: 'anna', password: 'familie-liest-mit' })).c; assert.equal((await as(n, '/api/admin')).s, 200); assert.equal((await as(n, '/api/user/delete', { name: 'Anna' })).s, 400); assert.equal((await as(n, '/api/password', { old: 'familie-liest-mit', new: 'noch-ein-passwort' })).s, 200); assert.equal((await api('/api/state')).s, 200, 'das Hauptkonto bleibt angemeldet'); assert.equal((await as('', '/api/login', { password: 'langes-passwort' })).s, 200); await api('/api/user/delete', { name: 'Anna' }); assert.equal((await as('', '/api/login', { name: 'anna', password: 'noch-ein-passwort' })).s, 403);
  // Eine ältere Version kennt nur die Tabelle session. Dort darf nie ein Lesezugang stehen.
  await add({ name: 'Ben', password: 'familie-liest-mit' }); const db = new DatabaseSync(join(dir, 'homefleet.db'), { readOnly: true }), cnt = () => (db.prepare('SELECT count(*) AS n FROM session').get() as any).n, was = cnt(); await as('', '/api/login', { name: 'Ben', password: 'familie-liest-mit' }); assert.equal(cnt(), was); db.close(); await api('/api/user/delete', { name: 'Ben' });
});
test('Startseite: automatische und eigene Links, Freigabe', async () => {
  const s = (await api('/api/start')).j; assert.ok(s.links.some((l: any) => l.name === 'Uptime Kuma' && !l.own)); assert.ok(s.links.some((l: any) => l.url === 'https://foto.example.com' || l.url === 'http://foto.example.com')); assert.ok(!s.links.some((l: any) => l.url.startsWith('nut:'))); const f = s.found.find((x: any) => x.name === 'jellyfin'); assert.equal(f.port, '8096');
  for (const b of [{ name: '', url: 'http://a' }, { name: 'x', url: 'javascript:alert(1)' }, { name: 'x', url: 'http://a:b@c' }, { name: 'x', url: 'a.example' }]) assert.equal((await api('/api/start', b)).s, 400); const { id } = (await api('/api/start', { name: 'Filme', url: 'http://10.0.0.5:8096', group: 'Media', all: true, from: f.from })).j; await api('/api/start', { name: 'Geheim', url: 'http://10.0.0.6', all: false });
  let n = (await api('/api/start')).j; assert.equal(n.links.find((l: any) => l.id === id).st, 'ok'); assert.ok(!n.found.some((x: any) => x.from === f.from)); await api('/api/user', { name: 'Cem', password: 'familie-liest-mit' }); const cem = (await as('', '/api/login', { name: 'Cem', password: 'familie-liest-mit' })).c; assert.deepEqual((await as(cem, '/api/start')).j, { links: [{ id, name: 'Filme', url: 'http://10.0.0.5:8096', group: 'Media', all: true, st: 'ok' }] });
  const k = n.links.find((l: any) => l.name === 'Uptime Kuma').id; await api('/api/start/delete', { id: k }); n = (await api('/api/start')).j; assert.ok(!n.links.some((l: any) => l.id === k)); assert.equal(n.hidden, 1); await api('/api/start/all', {}); await api('/api/start/delete', { id }); n = (await api('/api/start')).j; assert.ok(n.links.some((l: any) => l.id === k) && !n.links.some((l: any) => l.id === id));
});
test('Datenverkehr und Aussehen', async () => {
  const a = new Map(), b = new Map(), c = new Map(), d = new Map(); assert.equal(rate(a, b, 'x', 0, 0, 1000), undefined); assert.deepEqual(rate(b, c, 'x', 5000, 1000, 6000), { rx: 1000, tx: 200 }); assert.deepEqual(rate(c, d, 'x', 5000, 1000, 11000), { rx: 1000, tx: 200 }, 'stehender Zähler behält den Wert kurz'); assert.equal(rate(d, new Map(), 'x', 10, 10, 90000), undefined, 'zurückgesetzter Zähler');
  assert.ok(host(await state(), 'router-01').net.rx > 0); await api('/api/look', { storm: false, boats: 'x' }); assert.deepEqual((await state()).look, { time: true, storm: false, boats: false, life: true, yard: true, harbour: true, season: true, sound: false });
  // Boote sind aus, bis jemand sie einschaltet. Ein alter Eintrag aus 1.9.1 zählt nicht als Entscheidung.
  await api('/api/look', { boats: true }); assert.equal((await state()).look.boats, true); app.store.set('look', JSON.stringify({ storm: false, boats: true })); assert.deepEqual([(await state()).look.boats, (await state()).look.storm], [false, false]); await api('/api/look', { time: true }); assert.equal((await state()).look.boats, false);
});
