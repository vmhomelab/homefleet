import { DatabaseSync } from 'node:sqlite';
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Conn } from './types.ts';

export type OwnHost = { id: string; type: string; kind: string; check: string; on: string };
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
    CREATE TABLE IF NOT EXISTS event(id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, sev INTEGER NOT NULL, text TEXT NOT NULL);`);
  const enc = (t: string) => { if (!t) return ''; const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key, iv), b = Buffer.concat([c.update(t, 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), b]).toString('base64'); };
  const dec = (t: string) => { if (!t) return ''; const b = Buffer.from(t, 'base64'), d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); };
  const get = (k: string) => (db.prepare('SELECT v FROM kv WHERE k=?').get(k) as any)?.v as string | undefined;
  const set = (k: string, v: string) => { db.prepare('INSERT INTO kv VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run(k, v); };
  const sha = (t: string) => createHash('sha256').update(t).digest('hex');
  const row = (r: any): Conn => { let secret = ''; try { secret = dec(r.secret); } catch { console.error(`Key of “${r.name}” cannot be read. Did secret.key or APP_KEY change?`); } return { ...r, secret, insecure: !!r.insecure, actions: !!r.actions, enabled: !!r.enabled, opt: JSON.parse(r.opt) }; };
  return {
    get, set, seal: enc, unseal: (t: string) => { try { return dec(t); } catch { console.error('Saved notification channels cannot be read. Did secret.key or APP_KEY change?'); return ''; } }, close: () => db.close(),
    hasPassword: () => !!get('pw'),
    setPassword(p: string) { const s = randomBytes(16); set('pw', s.toString('base64') + ':' + scryptSync(p, s, 64).toString('base64')); db.exec('DELETE FROM session'); },
    clearPassword() { db.exec("DELETE FROM kv WHERE k='pw'; DELETE FROM session"); },
    checkPassword(p: string) { const [s, h] = (get('pw') || ':').split(':'); if (!h) return false; const a = Buffer.from(h, 'base64'); return timingSafeEqual(a, scryptSync(p, Buffer.from(s, 'base64'), 64)); },
    newSession(days = 30) { const t = randomBytes(32).toString('base64url'); db.prepare('DELETE FROM session WHERE exp<?').run(Date.now()); db.prepare('INSERT INTO session VALUES(?,?)').run(sha(t), Date.now() + days * 864e5); return t; },
    session: (t: string) => !!t && !!db.prepare('SELECT 1 FROM session WHERE h=? AND exp>?').get(sha(t), Date.now()),
    // Nur-Lesen-Link für den Wandbildschirm: gespeichert wird allein der Fingerabdruck.
    wallLink() { const t = randomBytes(32).toString('base64url'); set('wall', sha(t)); return t; }, dropWall() { set('wall', ''); }, hasWall: () => !!get('wall'),
    wall: (t: string) => { const h = get('wall'); return !!h && !!t && timingSafeEqual(Buffer.from(h), Buffer.from(sha(t))); },
    endSession: (t: string) => { db.prepare('DELETE FROM session WHERE h=?').run(sha(t)); },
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
    event(sev: number, text: string) { db.prepare('INSERT INTO event(ts,sev,text) VALUES(?,?,?)').run(Date.now(), sev, text); },
    events: (n = 60) => db.prepare('SELECT ts,sev,text FROM event ORDER BY id DESC LIMIT ?').all(n),
    tidy() { db.prepare('DELETE FROM sample WHERE ts<?').run(Date.now() - 14 * 864e5); db.prepare('DELETE FROM event WHERE ts<?').run(Date.now() - 90 * 864e5); }
  };
}
