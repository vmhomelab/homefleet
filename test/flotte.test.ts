import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import net from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/main.ts';
import { EMPTY_FLEET, guests, moveFleet, readFleet } from '../src/fleet.ts';
import { bare, landOf, local } from '../src/geo.ts';
import { clock, dayOf, outages, weekly } from '../src/report.ts';
import { createRelay, macOf, packet, wake } from '../src/wake.ts';
import { CONNS, createMock, MORE } from './mock.ts';

const dir = mkdtempSync(join(tmpdir(), 'hf-')), relay = join(dir, 'w.sock'), mock = createMock(), app = createApp(dir, { log() {}, wait: { strain: 0, minute: 0, gone: 0, relay } }); let base = '', svc = '', jar = '';
const port = (s: any) => new Promise<number>((r) => s.listen(0, '127.0.0.1', () => r(s.address().port)));
const as = async (who: string, p: string, b?: any) => { const r = await fetch(base + p, { method: b ? 'POST' : 'GET', headers: { cookie: who, 'x-homefleet': '1' }, body: b && JSON.stringify(b) }), t = await r.text(); return { s: r.status, t, j: JSON.parse(t), c: r.headers.get('set-cookie')?.split(';')[0] || '' }; };
const api = (p: string, b?: any) => as(jar, p, b), state = async () => (await api('/api/state')).j, scan = () => api('/api/scan', {}), host = (s: any, n: string) => s.hosts.find((h: any) => h.id === n), idOf = (s: any, t: string) => s.svc.find((v: any) => v.type === t).id;
const until = async (f: () => any) => { for (let i = 0; i < 160; i++) { const v = await f(); if (v) return v; await new Promise((r) => setTimeout(r, 50)); } throw new Error('Zeit abgelaufen: ' + f); };
let box: net.Server, boxPort = 0; const boxOn = async (on: boolean) => { if (on) await new Promise<void>((r) => (box = net.createServer((s) => s.end())).listen(boxPort, '127.0.0.1', () => { boxPort = (box.address() as any).port; r(); })); else await new Promise((r) => box.close(r)); };
before(async () => {
  base = 'http://127.0.0.1:' + (await port(app.server)); svc = 'http://127.0.0.1:' + (await port(mock.server)); const nut = await port(mock.nut); jar = (await api('/api/setup', { code: app.setupCode(), password: 'langes-passwort' })).c;
  for (const c of [...CONNS(svc), ...MORE(svc, nut)]) assert.equal((await api('/api/conn', c)).s, 200); await until(async () => (await state()).svc.every((v: any) => v.ok)); await boxOn(true); await api('/api/host', { id: 'box', type: 'storage', check: '127.0.0.1:' + boxPort }); await until(async () => host(await state(), 'box')?.online);
});
after(async () => { app.close(); mock.server.close(); mock.server.closeAllConnections(); mock.nut.close(); box?.close(); rmSync(dir, { recursive: true, force: true }); });

test('Abhängigkeiten: Eingaben, Kreise und Umbenennen', () => {
  const n = (needs: any) => readFleet({ needs }, EMPTY_FLEET).needs; assert.throws(() => n([{ a: 'h:a', b: 'h:a' }]), /itself/); assert.throws(() => n([{ a: 'h:a', b: 'h:b' }, { a: 'h:b', b: 'c:1' }, { a: 'c:1', b: 'h:a' }]), /circle/); assert.throws(() => n([{ a: 'x', b: 'h:b' }])); assert.equal(n([{ a: 'h:a', b: 'h:b' }, { a: 'h:a', b: 'h:b' }]).length, 1);
  const f = readFleet({ needs: [{ a: 'u:tank/jelly', b: 'h:nas' }, { a: 'c:3', b: 'h:tank' }], power: { src: { NAS: 'ha:3:sensor.x', tank: 'fix:4,5' } }, wake: { nas: { mac: 'AA-BB-CC-DD-EE-FF', rest: true } } }, EMPTY_FLEET); assert.equal(f.power.src.tank, 'fix:4.5'); assert.equal(f.wake.nas.mac, 'aa:bb:cc:dd:ee:ff');
  assert.ok(moveFleet(f, 'nas', 'Vault')); assert.deepEqual([f.needs[0].b, f.wake.vault.rest, f.power.src.vault, f.wake.nas], ['h:vault', true, 'ha:3:sensor.x', undefined]); moveFleet(f, 'tank', 'ship'); assert.equal(f.needs[0].a, 'u:ship/jelly'); moveFleet(f, 'c:3', ''); assert.equal(f.needs.length, 1); assert.equal(f.power.src.vault, undefined); moveFleet(f, 'vault', ''); assert.equal(f.needs.length, 0);
  assert.throws(() => readFleet({ wake: { a: { mac: 'zz' } } }, EMPTY_FLEET), /MAC/); assert.throws(() => readFleet({ power: { price: -1 } }, EMPTY_FLEET)); assert.throws(() => readFleet({ power: { src: { a: 'http://x' } } }, EMPTY_FLEET)); assert.throws(() => readFleet({ geo: { home: 'QQ' } }, EMPTY_FLEET)); assert.equal(EMPTY_FLEET.needs.length, 0);
});
test('Fällt die Ursache aus, meldet sich nur sie', async () => {
  let s = await state(); const jelly = idOf(s, 'jellyfin'), plex = idOf(s, 'plex'); assert.equal((await api('/api/fleet', { needs: [{ a: 'c:' + jelly, b: 'h:box' }, { a: 'c:' + plex, b: 'c:' + jelly }] })).s, 200);
  await api('/api/channel', { type: 'webhook', name: 'Haken', url: svc + '/hook/x' }); await api('/api/alerts', { grace: 0, min: 2 }); await scan(); await new Promise((r) => setTimeout(r, 200)); mock.m.sent.length = 0;
  await boxOn(false); mock.m.fail = 'plex'; await scan(); await scan(); await scan(); s = await until(async () => { const q = await state(); return q.problems.some((p: any) => p.key === 'host:box') && q.problems.some((p: any) => p.key === 'conn:' + plex) && q; });
  assert.deepEqual(s.problems.find((p: any) => p.key === 'host:box').hits, ['Jellyfin', 'Plex']); assert.equal(s.problems.find((p: any) => p.key === 'conn:' + plex).ack.cause, 'box'); assert.ok(!s.problems.find((p: any) => p.key === 'host:box').ack);
  const m = await until(() => mock.m.sent.find((x: any) => x.title === 'box is offline')); assert.match(m.message, /Also affected: Jellyfin, Plex/); await new Promise((r) => setTimeout(r, 150)); assert.ok(!mock.m.sent.some((x: any) => /Plex:/.test(x.title + x.message)), 'Plex bleibt still'); assert.equal((await api('/api/ack', { keys: ['conn:' + plex], undo: true })).s, 404);
  // Ist die Ursache wieder da, meldet sich, was trotzdem fehlt.
  await boxOn(true); await scan(); await until(() => mock.m.sent.some((x: any) => /^Plex:/.test(x.title))); assert.ok(!(await state()).problems.find((p: any) => p.key === 'conn:' + plex).ack); mock.m.fail = ''; await scan(); await until(async () => !(await state()).problems.some((p: any) => p.key === 'conn:' + plex));
});
test('Schlafender Host ist kein Ausfall und lässt sich wecken', async () => {
  const mac = 'aa:bb:cc:00:11:22', pk = packet(mac); assert.equal(pk.length, 102); assert.equal(pk.subarray(6, 12).toString('hex'), 'aabbcc001122'); assert.equal(macOf('AABB.CC00.1122'), mac); assert.equal(macOf('nix'), '');
  assert.equal((await api('/api/wake', { host: 'box' })).s, 400); await api('/api/fleet', { wake: { box: { mac, ip: '127.0.0.1', rest: true } } }); await boxOn(false); await scan(); await scan(); const s = await until(async () => { const q = await state(); return host(q, 'box').asleep && q; }); assert.ok(!s.problems.some((p: any) => p.key === 'host:box')); assert.ok(host(s, 'box').wake);
  // Der Helfer sendet das Paket, alles andere lehnt er ab.
  const u = dgram.createSocket('udp4'), got = new Promise<Buffer>((r) => u.once('message', r)); await new Promise<void>((r) => u.bind(0, '127.0.0.1', r)); const g = createRelay(u.address().port); await new Promise<void>((r) => g.listen(relay, r));
  assert.equal((await api('/api/wake', { host: 'box' })).s, 200); assert.deepEqual(await got, pk); assert.ok(host(await state(), 'box').waking); await assert.rejects(wake('quatsch', '', relay)); g.close(); u.close(); assert.ok((await api('/api/events')).j.some((e: any) => e.text === 'Wake-up packet sent to box')); await boxOn(true); await scan(); await until(async () => host(await state(), 'box').online);
});
test('Sicherungen: Stand je Gast, Rettungsboot und Frachter', async () => {
  mock.m.saving = true; await scan(); const s = await state(), l = (await api('/api/backups')).j.guests, of = (n: string) => l.find((g: any) => g.n === n); assert.equal(of('prtg').st, 'none'); assert.equal(of('vaultwarden').st, 'ok'); assert.equal(of('vm-paperless').st, 'ok'); const pve = host(s, 'pve-01'); assert.equal(pve.bk, 'none'); assert.equal(pve.saving, 'backup-01'); assert.equal(host(s, 'docker-01').bk, 'ok'); assert.ok(!s.problems.some((p: any) => p.key.startsWith('bkp:')));
  await api('/api/fleet', { backup: { warn: true, days: 1 } }); assert.ok((await state()).problems.some((p: any) => p.text === 'prtg has no backup')); await api('/api/fleet', { backup: { skip: [of('prtg').vmid] } }); assert.ok(!(await state()).problems.some((p: any) => /prtg has no backup/.test(p.text))); await api('/api/fleet', { backup: { warn: false, days: 7 } }); mock.m.saving = false;
  assert.equal(guests(EMPTY_FLEET, s.hosts, [], () => undefined), null, 'ohne Wissen keine Warnflagge');
});
test('Strom: Quellen, Summen und Kosten', async () => {
  const f = (await api('/api/fleet')).j, src = f.sources.find((x: any) => /House/.test(x.n)); assert.equal(src.w, 412); await api('/api/fleet', { power: { price: '0,40', cur: '€', src: { 'pve-01': src.id, box: 'fix:20' } } });
  app.engine.sample(); const p = (await api('/api/power')).j; assert.equal(p.now, 432); assert.equal(p.hosts[0].id, 'pve-01'); assert.equal(p.month, Math.round(432 * 24 * 30.4)); assert.ok(p.est); const d = app.store.days('2000')!; assert.ok(Math.abs(d.find((x) => x.host === 'box')!.wh! - 20 / 60) < 0.01); assert.equal(d.find((x) => x.host === 'box')!.up, 1);
});
test('Orte: nur Länder, keine Adressen', async () => {
  assert.equal(bare('[2a01:4f8::1]:51820'), '2a01:4f8::1'); assert.equal(bare('::ffff:8.8.8.8'), '8.8.8.8'); assert.ok(['10.1.2.3', '100.64.0.1', 'fd7a::1', '192.168.0.1', '172.20.0.1'].every(local)); assert.equal(landOf('193.99.144.80')?.cc, 'DE'); assert.equal(landOf('8.8.8.8')?.cc, 'US'); assert.equal(landOf('10.0.0.1'), null); assert.equal(landOf('quatsch'), null);
  const r = await api('/api/state'), g = r.j.geo; assert.equal(g.home.cc, 'DE'); assert.deepEqual(g.places.map((p: any) => p.cc).sort(), ['DE', 'US']); assert.equal(g.places.find((p: any) => p.cc === 'DE').l.length, 2); assert.ok(!/8\.8\.8\.8|193\.99|2a01/.test(r.t)); const w = await api('/api/wall'); assert.ok(!/"l":/.test(JSON.stringify(w.j.geo)) && w.j.geo.places.length === 2); await api('/api/fleet', { geo: { on: false } }); assert.equal((await state()).geo, null); await api('/api/fleet', { geo: { on: true, home: 'AT' } }); assert.equal((await state()).geo.home.name, 'Austria');
});
test('Wochenbericht: Inhalt, Zeitpunkt, Versand', async () => {
  assert.deepEqual(clock(Date.parse('2026-07-05T22:30:00Z'), 'Europe/Berlin'), { wd: 1, t: '00:30' }); assert.equal(dayOf(Date.parse('2026-07-05T22:30:00Z'), 'Europe/Berlin'), '2026-07-06'); const o = outages([{ ts: 1000, sev: 3, text: 'x' }, { ts: 61000, sev: 0, text: 'Resolved: x' }, { ts: 70000, sev: 3, text: 'y' }], 100000); assert.deepEqual(o.map((x) => [x.ms, x.end]), [[60000, 61000], [30000, null]]);
  const day = dayOf(Date.now() - 864e5, 'UTC'); app.store.tally(day, 'box', 1296, 1440, 480); const w = weekly(app.store, EMPTY_FLEET, { hosts: (await state()).hosts, problems: [], guests: null }, 'UTC'); assert.match(w.title, /^Weekly report: \d+ outage/); assert.match(w.text, /box: 9\d\.\d\d%, 2 h 24 min offline/); assert.match(w.text, /box is offline, lasted/); assert.match(w.text, /POWER\n0\.5 kWh, about €0\.15/); const r = (await api('/api/report')).j; assert.match(r.text, /BACKUPS/);
  const c = clock(Date.now(), 'UTC'), n = mock.m.sent.length; assert.equal((await api('/api/report', {})).j.n, 1); await until(() => mock.m.sent.slice(n).some((x: any) => /^Weekly report/.test(x.title)));
  // Beim Einschalten nach der Uhrzeit erst nächste Woche, sonst einmal am Tag
  await api('/api/alerts', { week: true, wday: c.wd, wtime: '00:00', tz: 'UTC' }); assert.equal(app.engine.notify.due(), false); app.store.set('reported', ''); assert.equal(app.engine.notify.due(), true); assert.equal(app.engine.notify.due(), false); await api('/api/alerts', { week: false }); app.store.set('reported', ''); assert.equal(app.engine.notify.due(), false);
});
test('Lesezugang: sieht Strom und Sicherungen, ändert nichts', async () => {
  await api('/api/user', { name: 'gast', role: 'read', password: 'auch-ein-langes' }); const g = (await as('', '/api/login', { name: 'gast', password: 'auch-ein-langes' })).c; for (const p of ['/api/power', '/api/backups']) assert.equal((await as(g, p)).s, 200); for (const p of ['/api/fleet', '/api/report']) assert.equal((await as(g, p)).s, 403); for (const p of ['/api/fleet', '/api/wake', '/api/report']) assert.equal((await as(g, p, {})).s, 403); assert.ok(!(await as(g, '/api/state')).j.hosts.some((h: any) => h.wake));
});
