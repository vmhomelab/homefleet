import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto';
import { promisify } from 'node:util';
import { gunzipSync, gzipSync } from 'node:zlib';
import { PLUGINS } from './plugins/index.ts';
import type { OwnHost, Store } from './store.ts';
import type { Conn } from './types.ts';

// Einstellungen, die mitgehen, und die Form, die sie haben müssen. Verlauf, Ereignisse, Quittierungen und Wartungen bleiben auf dem Server.
const PLAIN: Record<string, 'list' | 'obj' | 'text'> = { fleet: 'obj', views: 'list', limits: 'list', look: 'obj', start: 'obj', alerts: 'obj', notes: 'list', rules: 'list', dates: 'obj', cause: 'obj', updates: 'obj', wall: 'text', wallShow: 'text' }, SEALED = ['channels', 'wallKey'];
type Data = { conns: Conn[]; hosts: OwnHost[]; users: { name: string; pw: string; role: string; second?: string }[]; kv: Record<string, string> };
const derive = (pw: string, salt: Buffer) => (promisify(scrypt) as any)(pw.normalize('NFKC'), salt, 32, { N: 2 ** 16, r: 8, p: 1, maxmem: 2 ** 27 }) as Promise<Buffer>, WRONG = 'The password does not fit this file, or the file is damaged.';
const txt = (v: unknown, n = 2000) => (typeof v === 'string' ? v.slice(0, n) : '');

/** Alles in eine Datei, verschlüsselt mit AES-256-GCM. Der Schlüssel entsteht mit scrypt aus dem Passwort. */
export async function exportAll(store: Store, version: string, pw: string) {
  const kv: Record<string, string> = {}; for (const k of Object.keys(PLAIN)) { const v = store.get(k); if (v) kv[k] = v; } for (const k of SEALED) { const v = store.get(k), t = v && store.unseal(v); if (t) kv[k] = t; }
  const d: Data = { conns: store.conns(), hosts: store.hosts(), users: store.dumpUsers().map((u) => { const v = store.get('2fa:' + u.name.toLowerCase()), t = v && store.unseal(v); return { ...u, ...(t ? { second: t } : {}) }; }), kv };
  const head = { homefleet: 'backup', format: 1, version, at: new Date().toISOString() }, salt = randomBytes(16), iv = randomBytes(12), c = createCipheriv('aes-256-gcm', await derive(pw, salt), iv).setAAD(Buffer.from(JSON.stringify(head))), data = Buffer.concat([c.update(gzipSync(JSON.stringify(d))), c.final()]);
  return { ...head, salt: salt.toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') };
}
/** Öffnet eine Sicherung und prüft sie, ohne etwas zu ändern. */
export async function openAll(file: any, pw: string, check: (type: string, url: string) => void): Promise<{ at: string; version: string; d: Data; skipped: number }> {
  if (!file || file.homefleet !== 'backup' || typeof file.data !== 'string') throw new Error('This is not a Homefleet backup.'); if (file.format !== 1) throw new Error('This backup comes from a newer version of Homefleet. Please update first.');
  const head = { homefleet: 'backup', format: 1, version: txt(file.version, 20), at: txt(file.at, 40) }, b = (k: string) => Buffer.from(txt(file[k], 100), 'base64'); let raw: any;
  if (b('tag').length !== 16 || b('iv').length !== 12) throw new Error(WRONG); const key = await derive(pw, b('salt')); let zip: Buffer; try { const x = createDecipheriv('aes-256-gcm', key, b('iv'), { authTagLength: 16 }).setAAD(Buffer.from(JSON.stringify(head))); x.setAuthTag(b('tag')); zip = Buffer.concat([x.update(Buffer.from(file.data, 'base64')), x.final()]); } catch { throw new Error(WRONG); }
  try { raw = JSON.parse(gunzipSync(zip, { maxOutputLength: 50_000_000 }).toString('utf8')); } catch { throw new Error('This backup cannot be read.'); }
  const l = (v: unknown) => (Array.isArray(v) ? v : []), bad = new Error('This backup cannot be read.'), all = l(raw.conns), conns = all.filter((c) => PLUGINS[c?.type]).map((c): Conn => { if (!Number.isInteger(c.id) || c.id < 1 || !txt(c.name)) throw bad; const url = txt(c.url, 300); check(c.type, url); return { id: c.id, type: c.type, name: txt(c.name, 32), url, user: txt(c.user, 200), secret: txt(c.secret), insecure: !!c.insecure, actions: !!c.actions && !!PLUGINS[c.type].acts, enabled: !!c.enabled, every: Math.min(3600, Math.max(10, Number(c.every) || 30)), opt: Object.fromEntries(Object.entries(c.opt || {}).map(([k, v]) => [k, txt(v, 120)])) }; });
  const hosts = l(raw.hosts).map((h): OwnHost => { if (!txt(h?.id) || !['docker', 'proxmox', 'storage', 'network', 'device'].includes(h.type)) throw bad; return { id: txt(h.id, 32), type: h.type, kind: txt(h.kind, 20), check: txt(h.check, 260), on: txt(h.on, 32) }; }), users = l(raw.users).map((u) => { if (!txt(u?.name) || u.name.toLowerCase() === 'admin' || !/^[\w+/=]{20,}:[\w+/=]{80,}$/.test(txt(u.pw))) throw bad; return { name: txt(u.name, 32), pw: u.pw, role: u.role === 'admin' ? 'admin' : 'read', ...(txt(u.second) ? { second: txt(u.second) } : {}) }; }), kv: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw.kv || {})) { if (typeof v !== 'string' || !(PLAIN[k] || SEALED.includes(k))) continue; const form = k === 'channels' ? 'list' : PLAIN[k] || 'text'; if (form !== 'text') { let j: any; try { j = JSON.parse(v); } catch { throw bad; } if (form === 'list' ? !Array.isArray(j) : !j || typeof j !== 'object' || Array.isArray(j)) throw bad; if (['views', 'limits', 'notes'].includes(k) && !j.every((x: any) => Array.isArray(x) && x.length === 2 && typeof x[0] === 'string' && x[1] && typeof x[1] === 'object')) throw bad; } else if (k === 'wall' && v && !/^[0-9a-f]{64}$/.test(v)) throw bad; kv[k] = v; }
  return { at: head.at, version: head.version, d: { conns, hosts, users, kv }, skipped: all.length - conns.length };
}
/** Ersetzt die Einstellungen durch die der Sicherung. Passwort und zweiter Faktor des Hauptkontos bleiben, wie sie sind. */
export function putBack(store: Store, d: Data) {
  const kv: Record<string, string | null> = Object.fromEntries([...Object.keys(PLAIN), ...SEALED, 'sent', 'since', 'acks', 'maint', 'ruleRuns', 'datesSeen'].map((k) => [k, null])); for (const [k, v] of Object.entries(d.kv)) kv[k] = SEALED.includes(k) ? store.seal(v) : v; for (const u of d.users) if (u.second) kv['2fa:' + u.name.toLowerCase()] = store.seal(u.second);
  store.restore({ conns: d.conns, hosts: d.hosts, users: d.users, kv });
}
