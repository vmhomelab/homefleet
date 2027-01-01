import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/main.ts';
import { createMock } from './mock.ts';

(globalThis as any).matchMedia ||= () => ({ matches: false, addEventListener() {} });
const { berths, crates, spots, PILE, ROOM } = await import(new URL('../web/harbour.js', import.meta.url).href);
const dir = mkdtempSync(join(tmpdir(), 'hf-')), mock = createMock(), app = createApp(dir, { log() {} }); let base = '', svc = '', jar = '';
const port = (s: any) => new Promise<number>((r) => s.listen(0, '127.0.0.1', () => r(s.address().port)));
const api = async (p: string, b?: any) => { const r = await fetch(base + p, { method: b ? 'POST' : 'GET', headers: { cookie: jar, 'x-homefleet': '1' }, body: b && JSON.stringify(b) }), c = r.headers.get('set-cookie'); if (c) jar = c.split(';')[0]; return JSON.parse(await r.text()); };
const until = async (f: () => any) => { for (let i = 0; i < 160; i++) { const v = await f(); if (v) return v; await new Promise((r) => setTimeout(r, 50)); } throw new Error('Zeit abgelaufen: ' + f); };
before(async () => { base = 'http://127.0.0.1:' + (await port(app.server)); svc = 'http://127.0.0.1:' + (await port(mock.server)); await api('/api/setup', { code: app.setupCode(), password: 'langes-passwort' }); });
after(() => { app.close(); for (const s of [mock.server, mock.nut, mock.smtp]) s.close(); mock.server.closeAllConnections(); rmSync(dir, { recursive: true }); });

const H = (n: string, ups = 0, sec = 0, os = 'debian 13', x = {}) => ({ id: n, n, os, ups, sec, ...x }), P = (hosts: any[], x = {}) => ({ id: 4, type: 'patchhaven', name: 'Patchhaven', ok: true, data: { hosts }, ...x });
test('Hafen: Piers, Zuordnung zu Hosts und Gästen', () => {
  assert.equal(berths([{ id: 1, type: 'kuma', data: {} }], []), null);
  const hosts = [{ id: 'pve-01', units: [{ n: 'vm-web', k: 'vm' }, { n: 'sda', k: 'disk' }] }, { id: 'Docker-01', units: [] }], b = berths([P([H('docker-01.lan', 5, 1, 'debian 13', { reboot: true }), H('VM-Web', 7, 2), H('dc', 3, 0, 'Windows Server 2025'), H('sda', 1)])], hosts);
  assert.deepEqual(b.quays.map((q: any) => [q.q, q.n, q.list.length]), [[0, 'Linux', 3], [1, 'Windows', 1]]); assert.equal(b.ups, 16); assert.deepEqual(b.at.get('Docker-01'), { sec: 1, reboot: true, fixing: false }); assert.equal(b.at.get('pve-01').sec, 2); assert.equal(b.at.size, 2);
  assert.equal(berths([P([H('fw', 1, 0, 'FreeBSD 14')])], []).quays[0].n, 'Linux and BSD'); const off = berths([P([], { ok: false, data: null })], []); assert.deepEqual([off.ok, off.fresh, off.quays.length], [false, false, 0]);
});
test('Hafen: viele Updates und viele Rechner', () => {
  const b = berths([P([...Array.from({ length: 30 }, (_, i) => H('h' + i, i)), H('alt', 400, 3)])], []); assert.equal(b.quays[0].list.length, ROOM); assert.equal(b.quays[0].total, 31); const all30 = [P(Array.from({ length: 30 }, (_, i) => H('h' + i, i)))]; assert.ok(!berths(all30, []).quays[0].list.some((p: any) => p.id === '4/h2')); const kept = berths(all30, [], '4/h2').quays[0].list; assert.ok(kept.length === ROOM && kept.some((p: any) => p.id === '4/h2'), 'Gewählter Stapel bekommt einen Platz'); assert.ok(b.quays[0].list.some((p: any) => p.n === 'alt')); assert.equal(b.per, 20);
  const [all, sec] = crates({ ups: 400, sec: 3 }, b.per); assert.ok(all <= PILE && all === 20 && sec === 1); assert.deepEqual(crates({ ups: 0, sec: 0 }, 5), [0, 0]); assert.ok(crates({ ups: 9000, sec: 9000 }, berths([P([H('x', 9000)])], []).per)[0] <= PILE);
  for (let n = 1; n <= ROOM; n++) { const s = spots(n); assert.equal(s.length, n); s.forEach(([x, z]: number[], i: number) => { assert.ok(Math.abs(x) <= 5 && z - 1.45 > 1.6 && z + 1.45 < 8.9, n + ':' + i); s.slice(i + 1).forEach(([a, c]: number[]) => assert.ok(Math.abs(a - x) >= 2.9 || Math.abs(c - z) >= 2.9)); }); }
});
test('Hafen: Schalter und laufende Updates', async () => {
  mock.m.patch = [['1', 'docker-01', 12, 2, true], ['9', 'win-buero', 6, 1, false, 'Windows 11']]; await api('/api/conn', { type: 'patchhaven', name: 'Patchhaven', url: svc + '/patch', user: 'key', secret: 'geheim', every: 30, enabled: true });
  const of = async () => { const s = await api('/api/state'); return s.svc.find((v: any) => v.type === 'patchhaven')?.data?.hosts?.find((h: any) => h.n === 'win-buero') }; const h = await until(of); assert.match(h.os, /windows/i); assert.equal(h.fixing, undefined);
  mock.m.patch[1][2] = 4; await until(async () => { await api('/api/scan', {}); return (await of()).fixing; }); assert.equal((await of()).ups, 4);
  const s = await api('/api/state'); assert.equal(s.look.harbour, true); await api('/api/look', { harbour: false }); assert.equal((await api('/api/state')).look.harbour, false);
});
