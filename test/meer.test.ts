import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/main.ts';
import { createMock } from './mock.ts';
// Die Szene fragt beim Laden nach der Einstellung für weniger Bewegung.
(globalThis as any).matchMedia ??= () => ({ matches: false, addEventListener() {} });
const { createTracker, seasonOf } = (await import('../web/effects.js' as string)) as any;

const at = (s: string) => new Date(s).getTime();
test('Jahreszeiten nach Datum und Halbkugel', () => {
  assert.deepEqual(seasonOf(at('2026-07-10T12:00'), 50), { ice: 0, lights: 0, fire: 0 }); assert.equal(seasonOf(at('2026-07-10T12:00'), -34).ice, 1); assert.equal(seasonOf(at('2027-01-20T12:00'), 50).ice, 1); assert.equal(seasonOf(at('2027-01-20T12:00'), 50).lights, 0); assert.equal(seasonOf(at('2027-01-20T12:00'), 5).ice, 0);
  assert.equal(seasonOf(at('2026-12-31T17:59')).fire, 0); assert.equal(seasonOf(at('2026-12-31T20:00')).fire, 0.3); assert.equal(seasonOf(at('2027-01-01T00:30')).fire, 1); assert.equal(seasonOf(at('2027-01-01T01:00')).fire, 0);
});
test('Umzug: nur eindeutige Namen, auch mit Lücke dazwischen', () => {
  const u = (...n: string[]) => n.map((x) => ({ n: x, k: 'vm' })), hs = (a: string[], b: string[], on = true) => [{ id: 'a', online: on, units: u(...a) }, { id: 'b', online: true, units: u(...b) }]; let t = createTracker();
  assert.equal(t(hs(['x', 'y'], [])).size, 0); assert.deepEqual(t(hs(['y'], ['x'])).get('b'), [{ n: 'x', k: 'vm', from: 'a' }]); assert.equal(t(hs(['y'], ['x'])).size, 0);
  assert.equal(t(hs([], ['x'])).size, 0); assert.equal(t(hs([], ['x', 'y'])).get('b')[0].from, 'a'); assert.equal(t(hs(['x', 'y'], ['x', 'y'])).size, 0); assert.equal(t(hs([], ['x', 'y'])).size, 0);
  t = createTracker(); t(hs(['x'], [])); assert.equal(t(hs([], ['x']), true).size, 0, 'Zeitreise'); t = createTracker(); t(hs(['x'], [])); assert.equal(t(hs([], ['x'], false)).size, 0, 'Quelle aus');
});
test('Server: Umzug, laufende Updates und Temperatur', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hf-')), mock = createMock(), app = createApp(dir, { log() {}, wait: { strain: 0, minute: 0, gone: 0 } }); await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', () => r()));
  try {
    const e: any = app.engine, ev = () => app.store.events().map((x: any) => x.text), H = (id: string, ups?: number) => ({ id, online: true, ups }), U = (...n: string[]) => n.map((x) => ({ n: x, k: 'vm', st: 'run' }));
    e.changes([H('a', 9), H('b')], new Map([['a', U('x')], ['b', []]])); assert.equal(ev().length, 0); e.changes([H('a', 4), H('b')], new Map([['a', []], ['b', U('x')]])); assert.ok(ev().includes('x moved from a to b')); assert.ok(ev().includes('Updates are being installed on a'));
    const n = ev().length; e.changes([H('a', 2), H('b')], new Map([['a', []], ['b', U('x')]])); assert.equal(ev().length, n, 'eine Meldung je Durchlauf');
  } finally { app.close(); mock.server.close(); rmSync(dir, { recursive: true }); }
});
