import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/main.ts';
import { NAMES, NOTES, VERSION, nameOf } from '../src/release.ts';
import { newer } from '../src/update.ts';

let hits = 0, code = 200, note: Record<string, string> = {}; const V = 'org.opencontainers.image.version', dir = mkdtempSync(join(tmpdir(), 'hf-')), port = (s: http.Server) => new Promise<number>((r) => s.listen(0, '127.0.0.1', () => r((s.address() as any).port)));
const hub = http.createServer((q, s) => { if (q.url!.startsWith('/token')) return s.end('{"token":"t"}'); hits++; assert.equal(q.url, '/v2/vmhomelabde/homefleet/manifests/latest'); assert.equal(q.headers.authorization, 'Bearer t'); s.writeHead(code); s.end(JSON.stringify({ annotations: note })); });
const open = async (sub: string, channel: string) => { const u = 'http://127.0.0.1:' + (hub.address() as any).port, app = createApp(join(dir, sub), { log() {}, channel, hub: { auth: u, hub: u, first: 20 } }), base = 'http://127.0.0.1:' + (await port(app.server)); let jar = ''; const as = async (who: string, p: string, b?: object) => { const r = await fetch(base + '/api/' + p, { method: b ? 'POST' : 'GET', headers: { cookie: who, 'x-homefleet': '1' }, body: b && JSON.stringify(b) }), c = r.headers.get('set-cookie')?.split(';')[0]; return { s: r.status, j: (await r.json()) as any, c: c || '' }; }; jar = (await as('', 'setup', { code: app.setupCode(), password: 'langes-passwort' })).c; return { app, as, api: async (p: string, b?: object) => (await as(jar, p, b)).j }; };
const nap = (n: number) => new Promise((r) => setTimeout(r, n));
before(async () => { await port(hub); }); after(() => { hub.close(); hub.closeAllConnections(); rmSync(dir, { recursive: true }); });

test('Jede Hauptversion hat einen eigenen Namen', () => {
  assert.ok(nameOf(VERSION), 'Bitte in src/release.ts einen Namen für diese Hauptversion eintragen.'); assert.equal(new Set(Object.values(NAMES)).size, Object.keys(NAMES).length); for (const n of Object.values(NAMES)) assert.match(n, /^[A-Za-z][A-Za-z ]{2,39}$/); assert.ok(NOTES.length > 0 && NOTES.length < 6); for (const n of NOTES) assert.ok(n.length <= 120 && !/[|\n]/.test(n), n);
});
test('Versionen vergleichen', () => {
  for (const [a, b, w] of [['1.10.0', '1.9.9', true], ['2.0.0', '1.99.9', true], ['1.9.0', '1.10.0', false], ['1.2.3', '1.2.3', false], ['1.3.0-dev', '1.2.0', false], ['x', '1.0.0', false]] as const) assert.equal(newer(a, b), w, a + ' ' + b);
});
test('Kanal latest meldet neue Versionen, nur Administratoren', async () => {
  note = { [V]: '99.1.0', 'de.homefleet.name': 'Sea <b>Giant</b>', 'de.homefleet.notes': 'One | Two' }; const { app, as, api } = await open('a', 'latest'); for (let i = 0; i < 60 && !(await api('update')).news; i++) await nap(25);
  const u = (await api('state')).update; assert.deepEqual(u, { version: '99.1.0', name: 'Sea <b>Giant</b>', notes: ['One', 'Two'], have: VERSION }); await api('user', { name: 'gast', role: 'read', password: 'auch-ein-langes' }); const g = (await as('', 'login', { name: 'gast', password: 'auch-ein-langes' })).c; assert.equal((await as(g, 'state')).j.update, undefined); assert.equal((await as(g, 'update')).s, 403);
  const n = hits; await api('update/check', {}); assert.equal(hits, n, 'nicht öfter als alle 30 Sekunden'); assert.equal((await api('update', { on: false })).news, undefined); assert.equal((await api('state')).update, undefined); await api('update/check', {}); assert.equal(hits, n, 'ausgeschaltet fragt nichts');
  note = { [V]: VERSION }; assert.equal((await api('update', { on: true })).news, undefined); assert.equal(hits, n + 1); note = {}; assert.equal((await api('update', { on: true })).news, undefined); code = 429; assert.match((await api('update', { on: true })).error, /no more requests/); code = 200; app.close();
});
test('Kanal dev und selbst gebaute Images fragen nie', async () => {
  const n = hits; for (const c of ['dev', '']) { const { app, api } = await open('b' + c, c); await nap(80); await api('update', { on: true }); await api('update/check', {}); const i = await api('update'); assert.equal(i.on, false); assert.equal(i.channel, c); app.close(); } assert.equal(hits, n);
});
