import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/main.ts';
import { blend, flow, NO_ENERGY, type Energy } from '../src/energy.ts';
import { EMPTY_FLEET, moveFleet, readFleet } from '../src/fleet.ts';
import { createMock, MORE } from './mock.ts';
(globalThis as any).matchMedia ??= () => ({ matches: false, addEventListener() {} });
const { apart, arrange, flowAt, say, split, sums } = (await import('../web/energy.js' as string)) as any;

const S = (o: Record<string, number>) => Object.entries(o).map(([n, w]) => ({ id: 'ha:1:sensor.' + n, n, w })), E = (o: Partial<Record<keyof Energy, any>>): Energy => ({ ...NO_ENERGY, ...Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'string' ? 'ha:1:sensor.' + v : v])) } as Energy), on = () => false;
test('Energiefluss: Vorzeichen, zwei Sensoren und Bilanz', () => {
  const l = S({ pv: 3000, net: -1200, akku: -800, in: 150, out: 900, laden: 400, haus: 1100 });
  let f = flow(E({ solar: 'pv', grid: 'net', bat: 'akku' }), l, [], 300, on); assert.deepEqual([f.sun, f.grid, f.bat, f.use, f.rest, f.open], [3000, -1200, -800, 1000, 700, false]);
  f = flow(E({ solar: 'pv', grid: 'net', gridRev: true }), l, [], 300, on); assert.deepEqual([f.grid, f.use], [1200, 4200]);
  f = flow(E({ solar: 'pv', grid: 'in', gridOut: 'out', batIn: 'laden' }), l, [], 300, on); assert.deepEqual([f.grid, f.bat, f.use], [-750, -400, 1850]);
  f = flow(E({ solar: 'pv', house: 'haus' }), l, [], 300, on); assert.deepEqual([f.grid, f.use, f.rest], [-1900, 1100, 800]);
  // Nur Hosts gemessen: Alles kommt aus dem Netz.
  f = flow(NO_ENERGY, [], [], 300, on); assert.deepEqual([f.sun, f.bat, f.grid, f.use, f.rest, f.open], [null, null, 300, 300, null, false]); assert.ok(flow(E({ solar: 'pv' }), l, [], 300, on).open);
  assert.equal(flow(E({ soc: 'soc' }), [], S({ soc: 73 }), 0, on).soc, 73);
});
test('Fehlende Sensoren: Ein schlafender Wechselrichter ist kein Fehler, ein fehlender Zähler schon', () => {
  assert.deepEqual(flow(E({ solar: 'pv', grid: 'net' }), S({ net: 500 }), [], 200, on).miss, []); assert.deepEqual(flow(E({ solar: 'pv', grid: 'net' }), S({ pv: 1 }), [], 200, on).miss, ['grid']); assert.deepEqual(flow(E({ solar: 'pv' }), [], [], 200, () => true).miss, ['solar']);
});
test('Mittelwerte, Summen und Herkunft', () => {
  const f = flow(E({ solar: 'pv', grid: 'net' }), S({ pv: 1000, net: -600 }), [], 200, on), g = flow(E({ solar: 'pv', grid: 'net' }), S({ pv: 0, net: 600 }), [], 200, on); let r = blend(null, f, [{ id: 'a', w: 200 }]); r = blend(r, g, [{ id: 'a', w: 100 }, { id: 'b', w: 50 }]); assert.deepEqual([r.n, r.s, r.i, r.o, r.u, r.h.a, r.h.b, r.b], [2, 500, 300, 300, 500, 150, 50, null]);
  const day = Array.from({ length: 12 }, (_, i) => ({ ...r, n: 5, m: i * 5 })), t = sums(day); assert.ok(Math.abs(t.use - 0.5) < 1e-9 && Math.abs(t.buy - 0.3) < 1e-9 && Math.abs(t.h.a - 0.15) < 1e-9); assert.ok(sums(day, 27).use < 0.26);
  assert.deepEqual(split({ sun: 300, bat: 500, use: 1000 }), [300, 500, 200]); assert.deepEqual(split({ sun: 4000, bat: -500, use: 1000 }), [1000, 0, 0]); assert.equal(flowAt(r).grid, 0);
  const kw = (w: number) => Math.abs(w) + ' W'; assert.match(say(f, kw), /goes back/); assert.match(say(flow(NO_ENERGY, [], [], 300, on), kw), /grid power: 300 W/);
});
test('Aufstellung: Nichts überschneidet sich, und jeder Host bekommt einen Platz', () => {
  const l = [['docker', 1.9, 12], ['docker', 1.9, 6], ['docker', 1.9, 8], ['proxmox', 4.6, 4.6], ['proxmox', 4.6, 4.6], ['proxmox', 4.6, 6], ['storage', 3, 3], ['device', 2, 2], ['device', 2, 2], ['network', 2.4, 2.4], ['network', 2.4, 2.4], ['device', 2, 2]].map(([type, hx, hz], i) => ({ id: 'h' + i, type, hx, hz })), w = [...arrange(l).values()]; assert.equal(w.length, 12); for (let i = 0; i < 12; i++) for (let k = 0; k < i; k++) assert.ok(apart(w[i], w[k]) > 1.6);
});
test('Zuordnung: prüfen und beim Löschen der Verbindung aufräumen', () => {
  const f = readFleet({ energy: { solar: 'ha:3:sensor.pv', gridRev: 1, feed: '0,08' } }, EMPTY_FLEET); assert.deepEqual([f.energy.solar, f.energy.gridRev, f.energy.feed], ['ha:3:sensor.pv', true, 0.08]); assert.throws(() => readFleet({ energy: { grid: 'http://x' } }, EMPTY_FLEET)); assert.throws(() => readFleet({ energy: { feed: 'x' } }, EMPTY_FLEET)); moveFleet(f, 'c:3', ''); assert.equal(f.energy.solar, ''); assert.equal(NO_ENERGY.solar, '');
});

const dir = mkdtempSync(join(tmpdir(), 'hf-')), mock = createMock(), app = createApp(dir, { log() {}, wait: { strain: 0, minute: 0, gone: 0 } }); let base = '', jar = '';
const port = (s: any) => new Promise<number>((r) => s.listen(0, '127.0.0.1', () => r(s.address().port))), as = async (who: string, p: string, b?: any) => { const r = await fetch(base + p, { method: b ? 'POST' : 'GET', headers: { cookie: who, 'x-homefleet': '1' }, body: b && JSON.stringify(b) }); return { s: r.status, j: (await r.json()) as any, c: r.headers.get('set-cookie')?.split(';')[0] || '' }; }, api = (p: string, b?: any) => as(jar, p, b);
before(async () => { base = 'http://127.0.0.1:' + (await port(app.server)); const svc = 'http://127.0.0.1:' + (await port(mock.server)); jar = (await api('/api/setup', { code: app.setupCode(), password: 'langes-passwort' })).c; await api('/api/conn', MORE(svc, 1)[0]); for (let i = 0; i < 100 && !(await api('/api/state')).j.svc[0]?.ok; i++) await new Promise((r) => setTimeout(r, 50)); });
after(() => { app.close(); mock.server.close(); mock.server.closeAllConnections(); mock.nut.close(); rmSync(dir, { recursive: true, force: true }); });
test('Schnittstelle: Werte von jetzt, Aufzeichnung und Rechte', async () => {
  assert.equal((await api('/api/energy')).j.on, false); await api('/api/host', { id: 'box', type: 'storage', check: '' }); const f = (await api('/api/fleet')).j, id = (n: RegExp) => f.sources.find((x: any) => n.test(x.n)).id; assert.ok(f.levels.some((x: any) => x.w === 7));
  assert.equal((await api('/api/fleet', { power: { price: 0.3, src: { box: 'fix:50' } }, energy: { solar: id(/Solar/), house: id(/House/), feed: 0.1 } })).s, 200); app.engine.sample(); app.engine.sample();
  const e = (await api('/api/energy?tz=Europe/Berlin')).j; assert.deepEqual([e.on, e.now.sun, e.now.use, e.now.grid, e.now.rest, e.feed, e.rows.length, e.rows[0].o, e.rows[0].h.box], [true, 3200, 412, -2788, 362, 0.1, 1, 2788, 50]); assert.ok(e.rows[0].n === 2 && e.rows[0].m <= e.minute && e.day === e.today);
  assert.equal((await api('/api/energy?day=2020-01-01&tz=Kein/Ort')).j.rows.length, 0); assert.equal((await api('/api/energy?day=2020-99-99')).s, 200);
  // Fehlt der Zähler, entsteht keine falsche Aufzeichnung.
  const n = app.store.flows(0, 9e15)[0].v; await api('/api/fleet', { energy: { house: id(/House/).replace(/\w+$/, 'gibtsnicht') } }); app.engine.sample(); assert.equal(app.store.flows(0, 9e15)[0].v, n); assert.deepEqual((await api('/api/energy')).j.now.miss, ['house']);
  await api('/api/user', { name: 'gast', role: 'read', password: 'auch-ein-langes' }); const g = (await as('', '/api/login', { name: 'gast', password: 'auch-ein-langes' })).c; assert.equal((await as(g, '/api/energy')).s, 200); assert.equal((await as('', '/api/energy')).s, 401);
});
test('Abstand: Hosts mit vielen Containern stoßen nirgends an', async () => {
  const { gapOf, spread } = (await import('../web/scene.js' as string)) as any, box = (x: number, z: number, hx: number, hz: number, rot = 0) => ({ x, z, hx, hz, rot });
  assert.equal(gapOf(box(0, 0, 2, 2), box(10, 0, 2, 2)), 6); assert.equal(gapOf(box(0, 0, 2, 9), box(1, 3, 2, 2, 0.7)), 0); assert.equal(gapOf(box(0, 0, 1, 9, Math.PI / 2), box(0, 3, 1, 1)).toFixed(3), '1.000'); assert.equal(gapOf(box(0, 0, 9, 1), box(0, 0, 1, 9)), 0);
  const l = Array.from({ length: 20 }, (_, i) => (i < 6 ? box(i * 3, 0, 3.3, 12.5, -0.42) : i < 10 ? box(i, 5, 4, 7.3, -0.12) : box(-i, 2, 2.6, 2.6))), old = box(0, 0, 3, 3), r = spread(l, [old]); for (let i = 0; i < r.length; i++) { assert.ok(gapOf(r[i], old) >= 5); for (let k = 0; k < i; k++) assert.ok(gapOf(r[i], r[k]) >= 5); } assert.deepEqual([old.x, old.z], [0, 0]);
});
