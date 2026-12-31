import { DatabaseSync } from 'node:sqlite';
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Conn } from './types.ts';

export type OwnHost = { id: string; type: string; kind: string; check: string; on: string };
export type User = { name: string; role: 'admin' | 'read' };
/** Name des ersten Kontos aus der Einrichtung */
export const MAIN = 'admin';
export type Store = ReturnType<typeof openStore>;

export function openStore(dir: string, envKey?: string) {
  mkdirSync(dir, { recursive: true });
  const keyFile = join(dir, 'secret.key'), file = join(dir, 'homefleet.db');
  let key: Buffer;
  if (envKey) { if (envKey.length < 16) throw new Error('APP_KEY must have at least 16 characters.'); key = scryptSync(envKey, 'homefleet-app-key', 32); }
  else { if (!existsSync(keyFile)) writeFileSync(keyFile, randomBytes(32).toString('base64'), { mode: 0o600 }); key = Buffer.from(readFileSync(keyFile, 'utf8').trim(), 'base64'); if (key.length !== 32) throw new Error('secret.key is damaged.'); }
  const db = new DatabaseSync(file); chmodSync(file, 0o600);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=4000;
    CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS session(h TEXT PRIMARY KEY, exp INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS conn(id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, name TEXT NOT NULL, url TEXT NOT NULL, user TEXT NOT NULL, secret TEXT NOT NULL, insecure INTEGER NOT NULL, actions INTEGER NOT NULL, enabled INTEGER NOT NULL, every INTEGER NOT NULL, opt TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS host(id TEXT PRIMARY KEY, type TEXT NOT NULL, kind TEXT NOT NULL, chk TEXT NOT NULL, on_ TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sample(ts INTEGER NOT NULL, host TEXT NOT NULL, cpu REAL, ram REAL, disk REAL, PRIMARY KEY(host, ts)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS day(day TEXT NOT NULL, host TEXT NOT NULL, up INTEGER NOT NULL, n INTEGER NOT NULL, wh REAL, PRIMARY KEY(day, host)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS event(id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, sev INTEGER NOT NULL, text TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS energy(ts INTEGER PRIMARY KEY, v TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS snap(ts INTEGER PRIMARY KEY, v BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS user(name TEXT PRIMARY KEY COLLATE NOCASE, pw TEXT NOT NULL, role TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS login(h TEXT PRIMARY KEY, exp INTEGER NOT NULL, usr TEXT NOT NULL COLLATE NOCASE);`);
  const enc = (t: string) => { if (!t) return ''; const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key, iv), b = Buffer.concat([c.update(t, 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), b]).toString('base64'); };
  const dec = (t: string) => { if (!t) return ''; const b = Buffer.from(t, 'base64'), d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); };
  const get = (k: string) => (db.prepare('SELECT v FROM kv WHERE k=?').get(k) as any)?.v as string | undefined;
  const set = (k: string, v: string) => { db.prepare('INSERT INTO kv VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run(k, v); };
  const sha = (t: string) => createHash('sha256').update(t).digest('hex');
  // Weitere Benutzer haben eigene Tabellen. So kann eine ältere Version ihre Sitzungen nie für die des Hauptkontos halten.
  const crypt = (p: string) => { const s = randomBytes(16); return s.toString('base64') + ':' + scryptSync(p, s, 64).toString('base64'); }, DUMMY = crypt(randomBytes(9).toString('hex'));
  const fits = (p: string, v: string) => { const [s, h] = v.split(':'); return timingSafeEqual(Buffer.from(h, 'base64'), scryptSync(p, Buffer.from(s, 'base64'), 64)); };
  const row = (r: any): Conn => { let secret = ''; try { secret = dec(r.secret); } catch { console.error(`Key of “${r.name}” cannot be read. Did secret.key or APP_KEY change?`); } return { ...r, secret, insecure: !!r.insecure, actions: !!r.actions, enabled: !!r.enabled, opt: JSON.parse(r.opt) }; };
  const unset = (k: string) => { db.prepare('DELETE FROM kv WHERE k=?').run(k); };
  return {
    get, set, unset, seal: enc, unseal: (t: string) => { try { return dec(t); } catch { console.error('Saved notification channels cannot be read. Did secret.key or APP_KEY change?'); return ''; } }, close: () => db.close(),
    hasPassword: () => !!get('pw'),
    setPassword(p: string, name = MAIN) { if (name === MAIN) { set('pw', crypt(p)); db.exec('DELETE FROM session'); } else { db.prepare('UPDATE user SET pw=? WHERE name=?').run(crypt(p), name); db.prepare('DELETE FROM login WHERE usr=?').run(name); } },
    clearPassword() { db.exec("DELETE FROM kv WHERE k='pw' OR k='2fa:admin'; DELETE FROM session; DELETE FROM login"); },
    checkPassword(p: string, name = MAIN) { return !!this.signIn(name, p); },
    /** Prüft Name und Passwort. Unbekannte Namen dauern genauso lange wie bekannte. */
    signIn(name: string, p: string): User | null { if (!name || name.toLowerCase() === MAIN) { const h = get('pw'); return h && fits(p, h) ? { name: MAIN, role: 'admin' } : null; } const u = db.prepare('SELECT * FROM user WHERE name=?').get(name) as any, ok = fits(p, u?.pw || DUMMY); return u && ok ? { name: u.name, role: u.role } : null; },
    newSession(name = MAIN, days = 30) { const t = randomBytes(32).toString('base64url'), exp = Date.now() + days * 864e5; db.prepare('DELETE FROM session WHERE exp<?').run(Date.now()); db.prepare('DELETE FROM login WHERE exp<?').run(Date.now()); if (name === MAIN) db.prepare('INSERT INTO session VALUES(?,?)').run(sha(t), exp); else db.prepare('INSERT INTO login VALUES(?,?,?)').run(sha(t), exp, name); return t; },
    session(t: string): User | null { if (!t) return null; const h = sha(t); if (db.prepare('SELECT 1 FROM session WHERE h=? AND exp>?').get(h, Date.now())) return { name: MAIN, role: 'admin' }; const u = db.prepare('SELECT u.name, u.role FROM login l JOIN user u ON u.name=l.usr WHERE l.h=? AND l.exp>?').get(h, Date.now()) as any; return u ? { name: u.name, role: u.role } : null; },
    users: () => (db.prepare('SELECT name, role FROM user ORDER BY name').all() as any[]).map((u): User => ({ name: u.name, role: u.role })),
    /** Ohne Passwort bleibt das alte. Jede Änderung beendet die Sitzungen dieses Benutzers. */
    saveUser(name: string, role: string, p: string) { if (p) db.prepare('INSERT INTO user VALUES(?,?,?) ON CONFLICT(name) DO UPDATE SET pw=excluded.pw, role=excluded.role').run(name, crypt(p), role); else db.prepare('UPDATE user SET role=? WHERE name=?').run(role, name); db.prepare('DELETE FROM login WHERE usr=?').run(name); },
    dropUser(name: string) { db.prepare('DELETE FROM user WHERE name=?').run(name); unset('2fa:' + name.toLowerCase()); db.prepare('DELETE FROM login WHERE usr=?').run(name); },
    /** Meldet einen Benutzer überall ab. */
    endAll(name: string) { if (name === MAIN) db.exec('DELETE FROM session'); else db.prepare('DELETE FROM login WHERE usr=?').run(name); },
    // Für die Sicherung: Benutzer samt Fingerabdruck des Passworts. Eingespielt wird alles oder nichts.
    dumpUsers: () => db.prepare('SELECT name, pw, role FROM user ORDER BY name').all().map((u: any) => ({ name: u.name, pw: u.pw, role: u.role })) as { name: string; pw: string; role: string }[],
    restore(d: { conns: Conn[]; hosts: OwnHost[]; users: { name: string; pw: string; role: string }[]; kv: Record<string, string | null> }) {
      db.exec('BEGIN IMMEDIATE'); try {
        db.exec("DELETE FROM conn; DELETE FROM host; DELETE FROM user; DELETE FROM login; DELETE FROM kv WHERE k LIKE '2fa:%' AND k<>'2fa:admin'");
        for (const c of d.conns) db.prepare('INSERT INTO conn(id,type,name,url,user,secret,insecure,actions,enabled,every,opt) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(c.id, c.type, c.name, c.url, c.user, enc(c.secret), +c.insecure, +c.actions, +c.enabled, c.every, JSON.stringify(c.opt));
        for (const h of d.hosts) db.prepare('INSERT INTO host(id,type,kind,chk,on_) VALUES(?,?,?,?,?)').run(h.id, h.type, h.kind, h.check, h.on); for (const u of d.users) db.prepare('INSERT INTO user VALUES(?,?,?)').run(u.name, u.pw, u.role); for (const [k, v] of Object.entries(d.kv)) if (v === null) unset(k); else set(k, v); db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    // Archiv für die Zeitreise
    snap(ts: number, v: Uint8Array) { db.prepare('INSERT OR REPLACE INTO snap VALUES(?,?)').run(ts, v); },
    past: (at: number) => db.prepare('SELECT ts, v FROM snap WHERE ts<=? ORDER BY ts DESC LIMIT 1').get(at) as { ts: number; v: Uint8Array } | undefined,
    pastRange: () => db.prepare('SELECT min(ts) AS a, max(ts) AS b FROM snap').get() as { a: number | null; b: number | null },
    marks: (since: number) => db.prepare('SELECT ts, text FROM event WHERE sev=3 AND ts>=? ORDER BY ts DESC LIMIT 300').all(since) as { ts: number; text: string }[],
    // Nur-Lesen-Link für den Wandbildschirm: gespeichert wird allein der Fingerabdruck. Nur wer den Link dauerhaft sehen will, lässt ihn zusätzlich verschlüsselt ablegen.
    wallLink() { const t = randomBytes(32).toString('base64url'); set('wall', sha(t)); set('wallKey', get('wallShow') ? enc(t) : ''); return t; }, dropWall() { set('wall', ''); set('wallKey', ''); }, hasWall: () => !!get('wall'),
    wallShown: () => !!get('wallShow'),
    wallShow(on: boolean, t: string) { set('wallShow', on ? '1' : ''); if (!on) set('wallKey', ''); else if (this.wall(t)) set('wallKey', enc(t)); },
    wallKey(): string { if (!get('wallShow')) return ''; try { const t = dec(get('wallKey') || ''); return this.wall(t) ? t : ''; } catch { return ''; } },
    wall: (t: string) => { const h = get('wall'); return !!h && !!t && timingSafeEqual(Buffer.from(h), Buffer.from(sha(t))); },
    endSession: (t: string) => { db.prepare('DELETE FROM session WHERE h=?').run(sha(t)); db.prepare('DELETE FROM login WHERE h=?').run(sha(t)); },
    conns: () => (db.prepare('SELECT * FROM conn ORDER BY id').all() as any[]).map(row),
    conn: (id: number) => { const r = db.prepare('SELECT * FROM conn WHERE id=?').get(id); return r ? row(r) : null; },
    saveConn(c: Omit<Conn, 'id'> & { id?: number }) {
      const v = [c.type, c.name, c.url, c.user, enc(c.secret), +c.insecure, +c.actions, +c.enabled, c.every, JSON.stringify(c.opt)];
      if (c.id) { db.prepare('UPDATE conn SET type=?,name=?,url=?,user=?,secret=?,insecure=?,actions=?,enabled=?,every=?,opt=? WHERE id=?').run(...v, c.id); return c.id; }
      return Number(db.prepare('INSERT INTO conn(type,name,url,user,secret,insecure,actions,enabled,every,opt) VALUES(?,?,?,?,?,?,?,?,?,?)').run(...v).lastInsertRowid);
    },
    dropConn: (id: number) => { db.prepare('DELETE FROM conn WHERE id=?').run(id); },
    hosts: () => (db.prepare('SELECT * FROM host ORDER BY rowid').all() as any[]).map((r) => ({ id: r.id, type: r.type, kind: r.kind, check: r.chk, on: r.on_ }) as OwnHost),
    saveHost(h: OwnHost, was = '') { if (was && was !== h.id) db.prepare('UPDATE host SET id=? WHERE id=?').run(h.id, was); db.prepare('INSERT INTO host(id,type,kind,chk,on_) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET type=excluded.type,kind=excluded.kind,chk=excluded.chk,on_=excluded.on_').run(h.id, h.type, h.kind, h.check, h.on); },
    dropHost: (id: string) => { db.prepare('DELETE FROM host WHERE id=?').run(id); },
    sample(ts: number, host: string, cpu: number | null, ram: number | null, disk: number | null) { db.prepare('INSERT OR REPLACE INTO sample VALUES(?,?,?,?,?)').run(ts, host, cpu, ram, disk); },
    history: (host: string, since: number, step: number) => db.prepare('SELECT (ts/?)*? AS ts, avg(cpu) AS cpu, avg(ram) AS ram, avg(disk) AS disk FROM sample WHERE host=? AND ts>=? GROUP BY 1 ORDER BY 1').all(step, step, host, since),
    // Tagessummen je Host: Minuten erreichbar, Minuten insgesamt und Wattstunden. Der leere Name steht für den gemessenen Gesamtverbrauch.
    tally(day: string, host: string, up: number, n: number, wh: number | null) { db.prepare('INSERT INTO day VALUES(?,?,?,?,?) ON CONFLICT(day,host) DO UPDATE SET up=up+excluded.up, n=n+excluded.n, wh=CASE WHEN excluded.wh IS NULL THEN wh ELSE coalesce(wh,0)+excluded.wh END').run(day, host, up, n, wh); },
    days: (from: string, to = '9999') => db.prepare('SELECT day, host, up, n, wh FROM day WHERE day>=? AND day<=? ORDER BY day').all(from, to) as { day: string; host: string; up: number; n: number; wh: number | null }[],
    renameDays(a: string, b: string) { db.prepare('UPDATE OR IGNORE day SET host=? WHERE host=?').run(b, a); },
    // Energiefluss in Schritten von fünf Minuten
    flows: (from: number, to: number) => db.prepare('SELECT ts, v FROM energy WHERE ts>=? AND ts<=? ORDER BY ts').all(from, to) as { ts: number; v: string }[],
    saveFlow(ts: number, v: string) { db.prepare('INSERT OR REPLACE INTO energy VALUES(?,?)').run(ts, v); },
    firstFlow: () => (db.prepare('SELECT min(ts) AS t FROM energy').get() as { t: number | null }).t,
    log: (since: number, max = 2000) => db.prepare('SELECT ts, sev, text FROM event WHERE ts>=? ORDER BY id LIMIT ?').all(since, max) as { ts: number; sev: number; text: string }[],
    event(sev: number, text: string) { db.prepare('INSERT INTO event(ts,sev,text) VALUES(?,?,?)').run(Date.now(), sev, text); },
    events: (n = 60) => db.prepare('SELECT ts,sev,text FROM event ORDER BY id DESC LIMIT ?').all(n),
    tidy() { db.prepare('DELETE FROM energy WHERE ts<?').run(Date.now() - 31 * 864e5); db.prepare('DELETE FROM sample WHERE ts<?').run(Date.now() - 14 * 864e5); db.prepare('DELETE FROM snap WHERE ts<?').run(Date.now() - 14 * 864e5); db.prepare('DELETE FROM event WHERE ts<?').run(Date.now() - 90 * 864e5); db.prepare('DELETE FROM day WHERE day<?').run(new Date(Date.now() - 400 * 864e5).toISOString().slice(0, 10)); }
  };
}
