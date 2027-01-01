import http from 'node:http';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';
import { ask } from './ai.ts';
import { createEngine } from './engine.ts';
import { wallState } from './wall.ts';
import { PLUGINS } from './plugins/index.ts';
import { KINDS } from './notify.ts';
import { lands } from './geo.ts';
import { forReader, scrub, thaw } from './past.ts';
import { dropLink, saveLink, showAll, startPage } from './start.ts';
import { MAIN, openStore, type User } from './store.ts';
import { VERSION } from './release.ts';
import { createUpdates } from './update.ts';
import type { Conn } from './types.ts';
import { createSecond } from './totp.ts';
import { choose, findCause, readCause, saveCause } from './cause.ts';
import { exportAll, openAll, putBack } from './backup.ts';

const WEB = join(dirname(fileURLToPath(import.meta.url)), '..', 'web');
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8' };
// Dateien der Oberfläche einmal gepackt im Speicher halten; der ETag erspart dem Browser das erneute Laden.
type Packed = { raw: Buffer; br?: Buffer; gzip?: Buffer; tag: string };
const files = new Map<string, { at: number; f: Promise<Packed> }>();
async function packed(path: string): Promise<Packed> {
  const i = await stat(path); if (!i.isFile()) throw new Error('no file'); const have = files.get(path); if (have?.at === i.mtimeMs) return have.f;
  const f = (async () => {
    const raw = await readFile(path), tag = createHash('sha256').update(raw).digest('base64url').slice(0, 22); if (!/\.(js|css|html|svg)$/.test(path)) return { raw, tag };
    const [br, gz] = await Promise.all([promisify(brotliCompress)(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 9, [constants.BROTLI_PARAM_SIZE_HINT]: raw.length } }), promisify(gzip)(raw)]); return { raw, br, gzip: gz, tag };
  })();
  files.set(path, { at: i.mtimeMs, f }); f.catch(() => files.delete(path)); return f;
}
class Bad extends Error { code: number; constructor(code: number, t: string) { super(t); this.code = code; } }
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export function createApp(dir: string, o: { appKey?: string; https?: boolean; proxy?: boolean; log?: (t: string) => void; wait?: { strain?: number; minute?: number; gone?: number; relay?: string; rule?: number; rdap?: string }; channel?: string; hub?: { auth?: string; hub?: string; first?: number } } = {}) {
  const store = openStore(dir, o.appKey), second = createSecond(store), log = o.log || console.log;
  let engine = createEngine(store, o.wait); const updates = createUpdates(store, VERSION, o.channel || '', o.hub);
  let setup = store.hasPassword() ? '' : randomBytes(5).toString('hex'); if (setup) log(`\n  First-time setup: setup code  ${setup}\n`);
  const news = () => { const n = updates.news(); return n && { ...n, have: VERSION }; }, version = () => ({ ...updates.info(), news: news() });
  const tries = new Map<string, { n: number; t: number }>();
  const ip = (q: http.IncomingMessage) => (o.proxy ? String(q.headers['x-forwarded-for'] || '').split(',').pop()!.trim() : '') || q.socket.remoteAddress || '';
  function guard(k: string) { const t = tries.get(k); if (t && Date.now() - t.t > 15 * 60_000) tries.delete(k); else if (t && t.n >= 8) throw new Bad(429, 'Too many attempts. Please try again in 15 minutes.'); }
  const miss = (k: string) => { const t = tries.get(k) || { n: 0, t: Date.now() }; t.n++; tries.set(k, t); if (tries.size > 5000) tries.clear(); };
  const token = (q: http.IncomingMessage) => /(?:^|;\s*)ls=([\w-]+)/.exec(q.headers.cookie || '')?.[1] || '';
  const cookie = (t: string, age: number) => `ls=${t}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${o.https ? '; Secure' : ''}`;
  async function body(q: http.IncomingMessage, max = 200_000) { let n = 0; const p: Buffer[] = []; for await (const c of q) { n += c.length; if (n > max) throw new Bad(413, 'Too large.'); p.push(c); } try { const j = JSON.parse(Buffer.concat(p).toString() || '{}'); if (j && typeof j === 'object') return j; } catch { /* unten */ } throw new Bad(400, 'Invalid request.'); }

  function checkUrl(type: string, url: string) {
    const p = PLUGINS[type];
    if (p.type === 'docker' && url.startsWith('unix:///')) { if (url.includes('..')) throw new Bad(400, 'Invalid path.'); } else { const own = p.scheme; let u: URL; try { u = new URL(url); } catch { throw new Bad(400, 'Please enter a full address, e.g. ' + p.example); } if (own && (u.protocol !== own || !u.hostname || u.username || u.search || u.hash || !/^\/?$/.test(u.pathname))) throw new Bad(400, 'Please enter the address like this: ' + p.example); if (!own && !['http:', 'https:', ...(p.type === 'docker' ? ['tcp:'] : [])].includes(u.protocol) || !own && (u.username || u.password || u.search || u.hash)) throw new Bad(400, 'The address may only contain http:// or https://, name, port and path.'); }
  }
  function readConn(b: any): Conn {
    const old = b.id ? store.conn(Number(b.id)) : null; if (b.id && !old) throw new Bad(404, 'This connection does not exist.'); const p = PLUGINS[old?.type || str(b.type, 20)]; if (!p) throw new Bad(400, 'Unknown service.');
    const url = str(b.url, 300).replace(/\/+$/, ''), name = str(b.name, 32); if (!name) throw new Bad(400, 'Please enter a name.');
    checkUrl(p.type, url);
    if (store.conns().some((c) => c.id !== old?.id && c.name.toLowerCase() === name.toLowerCase())) throw new Bad(400, 'This name is already in use.');
    const origin = (t: string) => { const u = URL.parse(t); return u && u.protocol + '//' + u.host; }, same = old && origin(old.url) === origin(url) && (old.url.startsWith('unix:') ? old.url === url : true); let secret = typeof b.secret === 'string' ? b.secret.trim().slice(0, 2000) : '';
    if (!secret && old?.secret && !b.clear) { if (!same || (old.insecure !== !!b.insecure && b.insecure)) throw new Bad(400, 'The address or certificate check has changed. For security, please enter the key again.'); secret = old.secret; }
    if (/[\r\n]/.test(secret)) throw new Bad(400, 'The key must not contain a line break.'); if (p.secret && !p.secretOptional && !secret) throw new Bad(400, `Missing: ${p.secret}.`);
    return { id: old?.id || 0, type: p.type, name, url, user: p.user ? str(b.user, 200) : '', secret, insecure: !!b.insecure, actions: !!b.actions && !!p.acts, enabled: b.enabled !== false, every: Math.min(3600, Math.max(p.type === 'kuma' ? 30 : 10, Number(b.every) || 30)), opt: Object.fromEntries((p.opts || []).map((k) => [k.key, str(b.opt?.[k.key], 120)])) };
  }
  const readHost = (b: any) => { const id = str(b.id, 32), type = str(b.type, 12), check = str(b.check, 260); if (!id) throw new Bad(400, 'Please enter a name.'); if (!['docker', 'proxmox', 'storage', 'network', 'device'].includes(type)) throw new Bad(400, 'Unknown type.'); if (check && !/^\[?[\w.:-]+\]?:\d{1,5}$/.test(check)) throw new Bad(400, 'Please enter a name or IP with a port, e.g. 192.168.1.40:22'); return { id, type, kind: ['router', 'switch', 'pi', 'printer', 'mini'].includes(b.kind) ? b.kind : '', check, on: str(b.on, 32) }; };
  /** Verlangt das eigene Passwort noch einmal, bevor etwas Heikles geschieht. */
  const again = (q: http.IncomingMessage, me: User, p: unknown) => { guard('pw' + ip(q)); if (!store.checkPassword(String(p || '').slice(0, 1000), me.name)) { miss('pw' + ip(q)); throw new Bad(403, 'Your password is wrong.'); } };
  const code = (me: User, c: unknown) => { guard('2f:' + me.name); if (!second.check(me.name, String(c || '').slice(0, 40))) { miss('2f:' + me.name); throw new Bad(403, 'This code is wrong or has already been used. Is the clock of your phone correct?'); } tries.delete('2f:' + me.name); };
  /** Schickt eine Antwort des Modells stückweise an den Browser. */
  async function stream(s: http.ServerResponse, run: (signal: AbortSignal) => AsyncGenerator<string>) {
    const stop = new AbortController(); s.on('close', () => stop.abort()); s.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'x-accel-buffering': 'no' }); s.flushHeaders(); let any = false;
    try { for await (const t of run(stop.signal)) { any = true; s.write(t); } if (!any) s.write('The model did not answer.'); } catch (e: any) { if (!s.destroyed) s.write((any ? '\n\n' : '') + (e.code ? 'The language model is not reachable.' : e.message)); } s.end();
  }
  const pubConn = (c: Conn) => ({ id: c.id, type: c.type, name: c.name, url: c.url, user: c.user, hasSecret: !!c.secret, insecure: c.insecure, actions: c.actions, enabled: c.enabled, every: c.every, opt: c.opt });

  // Fehlertexte aus der Eingabeprüfung gehen an den Browser, alles andere ins Protokoll
  const said = async (f: () => any) => { try { return await f(); } catch (e: any) { throw new Bad(400, e.message); } };
  const api: Record<string, (q: http.IncomingMessage, b: any, u: URL, s: http.ServerResponse, me: User) => any> = {
    'GET /api/state': (_q, _b, _u, _s, me) => (me.role === 'admin' ? { ...engine.state(), update: news() } : forReader(engine.state())),
    // Zeitreise: ohne at der aufgezeichnete Zeitraum samt Ausfällen, sonst das letzte Bild vor diesem Zeitpunkt
    'GET /api/past': (_q, _b, u, _s, me) => {
      const at = Number(u.searchParams.get('at')), { a, b } = store.pastRange(); if (!at) return { from: a, to: b, marks: a ? store.marks(a).map((m) => ({ ts: m.ts, text: me.role === 'admin' ? m.text : scrub(m.text) })) : [] };
      const r = store.past(at) || (a ? store.past(a) : undefined); if (!r) throw new Bad(404, 'Nothing has been recorded yet.'); const s = { ...thaw(r.v), look: engine.look(), gap: Math.abs(at - r.ts) > 11 * 60_000 }; return me.role === 'admin' ? s : forReader(s);
    },
    'GET /api/start': (_q, _b, _u, _s, me) => startPage(store, engine, me.role === 'admin'),
    'POST /api/start': (_q, b) => said(() => ({ id: saveLink(store, b) })),
    'POST /api/start/delete': (_q, b) => { dropLink(store, str(b.id, 200)); return {}; },
    'POST /api/start/all': () => { showAll(store); return {}; },
    'GET /api/update': () => version(), 'POST /api/update': async (_q, b) => { await updates.set(b.on === true); return version(); }, 'POST /api/update/check': async () => { await updates.now(); return version(); },
    'POST /api/look': (_q, b) => { engine.setLook(b); return {}; },
    'GET /api/fleet': () => ({ ...engine.fleet(), lands: lands().map((l) => [l.cc, l.name]).sort((a, b) => a[1].localeCompare(b[1])) }),
    'POST /api/fleet': (_q, b) => said(() => { engine.setFleet(b); return {}; }),
    'POST /api/wake': (_q, b) => said(async () => { await engine.wake(str(b.host, 64)); return {}; }),
    'GET /api/power': () => engine.power(),
    'GET /api/energy': (_q, _b, u) => engine.energy(str(u.searchParams.get('day'), 10), str(u.searchParams.get('tz'), 60)),
    'GET /api/backups': () => engine.backups(),
    'GET /api/report': () => engine.week(),
    'POST /api/report': () => { const n = engine.notify.report(engine.week()); if (!n) throw new Bad(400, 'Please add and enable a channel first.'); return { n }; },
    'GET /api/users': () => ({ main: MAIN, users: store.users().map((u) => ({ ...u, second: second.on(u.name) })) }),
    'POST /api/user': (_q, b, _u, _s, me) => {
      const name = str(b.name, 32), role = b.role === 'admin' ? 'admin' : 'read', p = String(b.password || ''), old = store.users().find((x) => x.name.toLowerCase() === name.toLowerCase());
      if (!/^[\p{L}\p{N}][\p{L}\p{N} ._@-]*$/u.test(name)) throw new Bad(400, 'Please enter a name with letters, digits, spaces, dots or dashes.'); if (name.toLowerCase() === MAIN || (!b.edit && old)) throw new Bad(400, 'This name is already in use.'); if (b.edit && !old) throw new Bad(404, 'This user does not exist.');
      if (old && old.name === me.name) throw new Bad(400, 'You cannot change your own account here.'); if ((!old || p) && p.length < 10) throw new Bad(400, 'Please use at least 10 characters.'); if (!old && store.users().length >= 50) throw new Bad(400, 'There are already 50 users.'); store.saveUser(old?.name || name, role, p); store.event(0, `User ${old ? 'changed' : 'added'}: ${old?.name || name}`); return {};
    },
    'POST /api/user/delete': (_q, b, _u, _s, me) => { const u = store.users().find((x) => x.name === b.name); if (!u) throw new Bad(404, 'This user does not exist.'); if (u.name === me.name) throw new Bad(400, 'You cannot remove your own account.'); store.dropUser(u.name); store.event(0, 'User removed: ' + u.name); return {}; },
    'GET /api/history': (_q, _b, u) => { const h = Math.min(336, Math.max(1, Number(u.searchParams.get('h')) || 24)); return store.history(str(u.searchParams.get('host'), 64), Date.now() - h * 36e5, Math.max(60_000, Math.round((h * 36e5) / 180 / 60_000) * 60_000)); },
    'GET /api/events': (_q, _b, _u, _s, me) => { const l = store.events() as any[]; return me.role === 'admin' ? l : l.map((e) => ({ ...e, text: scrub(e.text) })); },
    'GET /api/admin': () => ({ conns: store.conns().map(pubConn), status: engine.status(), own: store.hosts(), wall: store.hasWall(), wallShow: store.wallShown(), wallKey: store.wallKey(), plugins: Object.values(PLUGINS).map(({ poll: _p, act: _a, detail: _d, ...x }) => x) }),
    'GET /api/view': (_q, _b, u) => { try { return engine.view(Number(u.searchParams.get('conn')) || 0, str(u.searchParams.get('host'), 64)); } catch (e: any) { throw new Bad(404, e.message); } },
    'POST /api/view': async (_q, b) => { try { await engine.setView(Number(b.conn) || 0, str(b.host, 64), b); } catch (e: any) { throw new Bad(400, e.message); } return {}; },
    'GET /api/alerts': () => ({ settings: engine.notify.settings(), channels: engine.notify.list(), kinds: KINDS, limits: engine.limits('').base }),
    'POST /api/alerts': (_q, b) => said(() => { if (b.limits) engine.setLimits('', b.limits); engine.notify.setSettings(b); return {}; }),
    'POST /api/channel': (_q, b) => said(() => ({ id: engine.notify.save(b) })),
    'POST /api/channel/test': (_q, b) => said(() => engine.notify.test(b)),
    'POST /api/channel/delete': (_q, b) => { engine.notify.drop(Number(b.id)); return {}; },
    'GET /api/limits': (_q, _b, u) => engine.limits(str(u.searchParams.get('host'), 64)),
    'POST /api/limits': (_q, b) => said(() => { const h = str(b.host, 64); if (!h) throw new Error('This host does not exist.'); engine.setLimits(h, b); return {}; }),
    'POST /api/maintenance': (_q, b) => said(() => { const h = Number(b.hours); if (!Number.isFinite(h) || h > 8760) throw new Error('Unknown period.'); engine.maintain(str(b.host, 64), Number(b.conn) || 0, h); return {}; }),
    'POST /api/conn': (_q, b) => { const c = readConn(b), was = c.id ? store.conn(c.id)! : null; if (was?.type === 'docker') engine.moveView(was.name, c.name); const id = store.saveConn(c); engine.restart(id); return { id }; },
    'POST /api/conn/test': (_q, b) => engine.test(readConn(b)),
    'POST /api/conn/delete': (_q, b) => { store.dropConn(Number(b.id)); engine.moveView('c:' + Number(b.id)); engine.sync(); return {}; },
    'POST /api/host': (_q, b) => { const h = readHost(b), was = str(b.was, 32); if (store.hosts().some((x) => x.id.toLowerCase() === h.id.toLowerCase() && x.id !== was)) throw new Bad(400, 'This name is already in use.'); store.saveHost(h, was); if (was) engine.moveView(was, h.id); engine.scan(); return {}; },
    'POST /api/host/delete': (_q, b) => { store.dropHost(str(b.id, 32)); engine.moveView(str(b.id, 32)); return {}; },
    'POST /api/wall/link': () => { const key = store.wallLink(); store.event(0, 'New wall display link created'); return { key }; },
    'POST /api/wall/show': (_q, b) => { store.wallShow(!!b.on, str(b.key, 64)); return { key: store.wallKey() }; },
    'POST /api/wall/off': () => { store.dropWall(); store.event(0, 'Wall display link turned off'); return {}; },
    'POST /api/scan': async () => { await engine.scan(); return {}; },
    'POST /api/ack': (_q, b) => { const keys = (Array.isArray(b.keys) ? b.keys : []).slice(0, 80).map(String), hours = Number(b.hours) || 0; if (!keys.length || hours < 0 || hours > 8760) throw new Bad(400, 'Unknown.'); if (!engine.ack(keys, hours, !!b.undo)) throw new Bad(404, 'This problem is no longer listed.'); return {}; },
    'POST /api/act': async (_q, b) => { try { await engine.act(Number(b.conn), str(b.name, 20), str(b.target, 120)); } catch (e: any) { throw new Bad(400, e.message); } return {}; },
    'POST /api/detail': async (_q, b) => { try { return { data: await engine.detail(Number(b.conn), str(b.what, 20), str(b.target, 120)) }; } catch (e: any) { throw new Bad(400, e.message); } },
    'POST /api/password': (q, b, _u, s, me) => { guard('pw' + ip(q)); if (!store.checkPassword(String(b.old || ''), me.name)) { miss('pw' + ip(q)); throw new Bad(403, 'The current password is wrong.'); } if (String(b.new || '').length < 10) throw new Bad(400, 'Please use at least 10 characters.'); store.setPassword(String(b.new), me.name); s.setHeader('set-cookie', cookie(store.newSession(me.name), 30 * 86400)); return {}; },
    'POST /api/logout': (q, _b, _u, s) => { store.endSession(token(q)); s.setHeader('set-cookie', cookie('', 0)); return {}; },
    'POST /api/ask': async (q, b, _u, s) => {
      // Geht es im Gespräch um eine Ursachensuche, bleibt es bei dem Modell, das dafür freigegeben ist.
      const pre = b.cause ? await said(() => choose(store, store.conns())) : null, c = pre?.c || store.conns().filter((x) => x.enabled && PLUGINS[x.type].group === 'ki').find((x) => !b.conn || x.id === Number(b.conn)); if (!c) throw new Bad(400, 'No language model is connected yet. You can add one under Admin, Connections.');
      const chat = (Array.isArray(b.chat) ? b.chat : []).slice(-12).map((m: any) => ({ role: m?.role === 'assistant' ? 'assistant' : 'user', content: String(m?.content || '').slice(0, 4000) })); if (!chat.length) throw new Bad(400, 'Please type a question.');
      const models = pre ? [pre.model] : (engine.state().svc.find((v) => v.id === c.id)?.data as any)?.models || []; await stream(s, (signal) => ask(pre ? { ...c, opt: { ...c.opt, model: pre.model } } : c, models, engine, store.events(25), chat, signal));
    },
    'POST /api/cause': (_q, b, _u, s) => stream(s, (signal) => findCause(store, engine, str(b.key, 300), signal)),
    'GET /api/cause': async () => { const v = readCause(store); let via = '', error = ''; if (v.on) try { const x = await choose(store, store.conns()); via = `${x.c.name}, ${x.model}`; } catch (e: any) { error = e.message; } return { ...v, via, error }; },
    'POST /api/cause/set': (_q, b) => { const was = readCause(store), v = saveCause(store, b); if (was.on !== v.on || was.hermes !== v.hermes) store.event(0, `Search for causes turned ${v.on ? 'on' + (v.hermes ? ', also with Hermes' : '') : 'off'}`); return {}; },
    'GET /api/note': (_q, _b, u) => engine.notes.of(str(u.searchParams.get('host'), 64)),
    'POST /api/note': (_q, b) => said(() => { engine.saveNote(str(b.host, 64), b); return {}; }),
    'GET /api/dates': () => engine.dates(),
    'POST /api/date': (_q, b) => said(async () => ({ id: await engine.saveDate(b) })),
    'POST /api/date/delete': (_q, b) => { engine.dropDate(str(b.id, 20)); return {}; },
    'POST /api/dates/warn': (_q, b) => said(() => { engine.setWarn(b); return {}; }),
    'GET /api/rules': () => engine.rules(),
    'POST /api/rule': (_q, b) => said(() => ({ id: engine.saveRule(b) })),
    'POST /api/rule/delete': (_q, b) => { engine.dropRule(str(b.id, 20)); return {}; },
    // Zweiter Faktor: jedes Konto für sich, auch Konten, die nur lesen
    'GET /api/2fa': (_q, _b, _u, _s, me) => second.info(me.name),
    'POST /api/2fa/start': (q, b, _u, _s, me) => { if (second.on(me.name)) throw new Bad(400, 'The second factor is already on.'); again(q, me, b.password); return second.start(me.name); },
    'POST /api/2fa/on': (_q, b, _u, s, me) => said(() => { guard('2f:' + me.name); if (second.on(me.name)) throw new Error('The second factor is already on.'); const codes = second.enable(me.name, str(b.code, 20)); if (!codes) { miss('2f:' + me.name); throw new Error('This code is wrong. Is the clock of your phone correct?'); } store.event(0, `Second factor turned on: ${me.name}`); store.endAll(me.name); s.setHeader('set-cookie', cookie(store.newSession(me.name), 30 * 86400)); return { codes }; }),
    'POST /api/2fa/off': (q, b, _u, _s, me) => { again(q, me, b.password); code(me, b.code); second.drop(me.name); store.event(1, `Second factor turned off: ${me.name}`); return {}; },
    // Wer Handy und Ersatzcodes verloren hat, braucht jemanden mit Verwaltungsrechten.
    'POST /api/user/2fa': (q, b, _u, _s, me) => { const u = store.users().find((x) => x.name === b.name); if (!u || !second.on(u.name)) throw new Bad(404, 'This user has no second factor.'); if (u.name === me.name) throw new Bad(400, 'Please turn it off under Security.'); again(q, me, b.password); second.drop(u.name); store.endAll(u.name); store.event(1, `Second factor of ${u.name} removed by ${me.name}`); return {}; },
    'POST /api/backup': async (q, b, _u, _s, me) => { again(q, me, b.password); const key = String(b.key || ''); if (key.length < 12) throw new Bad(400, 'Please use at least 12 characters for the backup password.'); const f = await exportAll(store, VERSION, key); store.event(1, `Settings backup created by ${me.name}`); return f; },
    'POST /api/restore': async (q, b, _u, _s, me) => {
      again(q, me, b.password); const x = await said(() => openAll(b.file, String(b.key || ''), checkUrl)), n = { at: x.at, version: x.version, conns: x.d.conns.length, hosts: x.d.hosts.length, users: x.d.users.length, rules: JSON.parse(x.d.kv.rules || '[]').length, skipped: x.skipped }; if (!b.go) return n;
      engine.stop(); try { putBack(store, x.d); } finally { engine = createEngine(store, o.wait); } store.event(1, `Settings backup from ${x.at.slice(0, 10)} restored by ${me.name}`); return n;
    }
  };
  // Mehr als das darf ein Konto, das nur lesen kann, nicht aufrufen. Neue Adressen sind damit von selbst gesperrt.
  const READ = new Set(['GET /api/state', 'GET /api/past', 'GET /api/history', 'GET /api/events', 'GET /api/start', 'GET /api/power', 'GET /api/energy', 'GET /api/backups', 'POST /api/logout', 'GET /api/2fa', 'POST /api/2fa/start', 'POST /api/2fa/on', 'POST /api/2fa/off']);
  const server = http.createServer(async (q, s) => {
    const u = new URL(q.url || '/', 'http://x'), send = (code: number, v: unknown) => { if (!s.headersSent) { s.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); s.end(JSON.stringify(v)); } };
    for (const [k, v] of Object.entries({ 'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'", 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY' })) s.setHeader(k, v);
    try {
      if (u.pathname === '/health') return send(200, { ok: true });
      if (u.pathname.startsWith('/api/')) {
        const post = q.method === 'POST', b = post ? (() => { if (q.headers['x-homefleet'] !== '1') throw new Bad(403, 'Request rejected.'); return body(q, q.url === '/api/restore' && store.session(token(q))?.role === 'admin' ? 12_000_000 : undefined); })() : {}, d: any = await b, key = q.method + ' ' + u.pathname, who = ip(q);
        if (key === 'GET /api/me') { const me = store.session(token(q)); return send(200, { setup: !!setup, in: !!me, name: me?.name, role: me?.role, names: store.users().length > 0 }); }
        if (key === 'POST /api/setup') { if (!setup) throw new Bad(409, 'Setup is already complete.'); guard('s' + who); const a = Buffer.from(String(d.code || '').trim().toLowerCase().padEnd(10).slice(0, 10)), w = Buffer.from(setup); if (a.length !== w.length || !timingSafeEqual(a, w)) { miss('s' + who); throw new Bad(403, 'The setup code is wrong. You will find it in the container log.'); } if (String(d.password || '').length < 10) throw new Bad(400, 'Please use at least 10 characters.'); store.setPassword(String(d.password)); setup = ''; s.setHeader('set-cookie', cookie(store.newSession(), 30 * 86400)); return send(200, {}); }
        if (key === 'POST /api/login') { guard(who); const me = store.signIn(str(d.name, 32), String(d.password || '').slice(0, 1000)); if (!me) { miss(who); throw new Bad(403, store.users().length ? 'Name or password is wrong.' : 'The password is wrong.'); } if (second.on(me.name)) { if (!str(d.code, 40)) return send(200, { code: true }); try { code(me, d.code); } catch (e) { miss(who); throw e; } } tries.delete(who); s.setHeader('set-cookie', cookie(store.newSession(me.name), 30 * 86400)); return send(200, {}); }
        // Der Wandbildschirm darf mit seinem Schlüssel nur diese eine Adresse lesen.
        if (key === 'GET /api/wall') { if (!store.session(token(q)) && !store.wall(String(q.headers['x-homefleet-wall'] || ''))) throw new Bad(401, 'This link is no longer valid.'); return send(200, { v: VERSION, ...wallState(engine.state()) }); }
        const me = store.session(token(q)); if (!me) throw new Bad(401, 'Please sign in.'); if (me.role !== 'admin' && !READ.has(key)) throw new Bad(403, 'This account can only read.');
        const f = api[key]; if (!f) throw new Bad(404, 'Unknown.'); const r = await f(q, d, u, s, me); return send(200, r);
      }
      if (q.method !== 'GET' && q.method !== 'HEAD') throw new Bad(405, 'Not allowed.');
      const p = normalize(decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname === '/wall' ? '/wall.html' : u.pathname)); if (p.includes('..') || p.includes('\0')) throw new Bad(404, 'Unknown.');
      const f = await packed(join(WEB, p)).catch(() => { throw new Bad(404, 'Unknown.'); }), ok = String(q.headers['accept-encoding'] || ''), enc = f.br && /\bbr\b/.test(ok) ? 'br' : f.gzip && /\bgzip\b/.test(ok) ? 'gzip' : '', tag = `"${f.tag}${enc && '-' + enc}"`, data = enc === 'br' ? f.br! : enc === 'gzip' ? f.gzip! : f.raw;
      const head: Record<string, string | number> = { 'cache-control': extname(p) === '.woff2' ? 'max-age=604800' : 'no-cache', etag: tag, vary: 'accept-encoding' };
      if (String(q.headers['if-none-match'] || '').split(/\s*,\s*/).some((t) => t.replace(/^W\//, '') === tag)) { s.writeHead(304, head); s.end(); return; }
      if (enc) head['content-encoding'] = enc; s.writeHead(200, { ...head, 'content-type': MIME[extname(p)] || 'application/octet-stream', 'content-length': data.length }); s.end(q.method === 'HEAD' ? undefined : data);
    } catch (e: any) { if (!(e instanceof Bad)) console.error(e); send(e instanceof Bad ? e.code : 500, { error: e instanceof Bad ? e.message : 'Internal error. Details are in the container log.' }); }
  });
  return { server, store, get engine() { return engine; }, setupCode: () => setup, close() { engine.stop(); updates.stop(); server.close(); server.closeAllConnections(); store.close(); } };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env, dir = env.DATA_DIR || './data';
  if (process.argv[2] === 'reset-password') { const s = openStore(dir, env.APP_KEY); s.clearPassword(); s.close(); console.log('The password has been deleted. Restart the container and a new setup code will appear in the log.'); process.exit(0); }
  const app = createApp(dir, { appKey: env.APP_KEY, https: env.HTTPS === '1', proxy: env.TRUST_PROXY === '1', channel: env.HOMEFLEET_CHANNEL }), port = Number(env.PORT) || 8080;
  app.server.listen(port, () => console.log(`Homefleet is running on port ${port}`)); for (const x of ['SIGTERM', 'SIGINT']) process.on(x, () => { app.close(); process.exit(0); });
}
