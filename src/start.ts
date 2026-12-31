import { randomBytes } from 'node:crypto';
import type { Engine } from './engine.ts';
import type { Store } from './store.ts';

/** Verknüpfung auf der Startseite. from zeigt auf den Dienst, Container oder die Weiterleitung, zu der sie gehört. */
export type Link = { id: string; name: string; url: string; group: string; all: boolean; from: string };
type Saved = { links: Link[]; hide: string[] };
const clean = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/[\x00-\x1f]/g, ' ').trim().slice(0, n) : ''), HOSTNAME = /^(?=.{1,253}$)[a-z0-9_](?:[a-z0-9_-]*[a-z0-9])?(?:\.[a-z0-9_](?:[a-z0-9_-]*[a-z0-9])?)+$/i;
const saved = (store: Store): Saved => ({ links: [], hide: [], ...JSON.parse(store.get('start') || '{}') }), save = (store: Store, v: Saved) => store.set('start', JSON.stringify(v));

export function startPage(store: Store, engine: Engine, admin: boolean) {
  const { links, hide } = saved(store), s = engine.state(), auto: Link[] = [], found: { name: string; port: string; host: string; from: string; on: string }[] = [], st = new Map<string, string>();
  for (const v of s.svc) {
    st.set('c:' + v.id, v.ok === false ? 'bad' : v.ok ? 'ok' : ''); const u = URL.parse(v.url || '');
    if (u && /^https?:$/.test(u.protocol) && !['docker', 'ollama', 'openai'].includes(v.type)) auto.push({ id: 'c:' + v.id, from: 'c:' + v.id, name: v.name, url: v.type === 'cloudflare' ? 'https://dash.cloudflare.com' : v.type === 'tailscale' ? 'https://login.tailscale.com/admin/machines' : v.type === 'plex' ? v.url + '/web' : v.url, group: 'Services', all: false });
    if (['traefik', 'npm', 'cloudflare'].includes(v.type)) for (const r of ((v.data as any)?.routes || []).slice(0, 200)) { const id = `r:${v.id}:${r.id}`, h = String(r.n).split(', ')[0]; st.set(id, r.bad ? 'bad' : r.on ? 'ok' : ''); if (r.on && HOSTNAME.test(h) && !auto.some((x) => x.group === 'Web addresses' && x.name === h)) auto.push({ id, from: id, name: h, url: (r.tls ? 'https://' : 'http://') + h, group: 'Web addresses', all: false }); }
  }
  for (const h of s.hosts) for (const u of h.units || []) if (u.k === 'ct') {
    const id = `u:${h.id}/${u.n}`; st.set(id, h.online === false || u.st !== 'run' || u.bad ? 'bad' : 'ok'); const at = URL.parse(s.svc.find((v) => v.id === h.conn)?.url || '')?.hostname || '';
    for (const p of String(u.port || '').split(', ').filter(Boolean).slice(0, 2)) found.push({ name: u.n, port: p, host: !at || at === 'docker-tor' || at === 'localhost' || !/[.:]/.test(at) ? '' : at, from: id, on: h.id });
  }
  const own = links.map((l) => ({ ...l, st: st.get(l.from) || '' })), has = (l: Link) => links.some((o) => o.from === l.from || o.url.replace(/\/+$/, '') === l.url.replace(/\/+$/, ''));
  if (!admin) return { links: own.filter((l) => l.all).map(({ from: _f, ...l }) => l) };
  return { links: [...own.map((l) => ({ ...l, own: true })), ...auto.filter((l) => !has(l) && !hide.includes(l.id)).map((l) => ({ ...l, st: st.get(l.from) || '' }))], hidden: auto.filter((l) => hide.includes(l.id) && !has(l)).length, found: found.filter((f) => !links.some((l) => l.from === f.from)).slice(0, 200) };
}
export function saveLink(store: Store, b: any) {
  const v = saved(store), name = clean(b.name, 40), url = clean(b.url, 500), old = v.links.find((l) => l.id === b.id); if (!name) throw new Error('Please enter a name.');
  const u = URL.parse(url); if (!u || !/^https?:$/.test(u.protocol) || !u.hostname) throw new Error('Please enter a full address, e.g. http://192.168.1.10:8096'); if (u.username || u.password) throw new Error('Please leave user name and password out of the address.');
  const l: Link = { id: old?.id || 'l' + randomBytes(6).toString('hex'), name, url, group: clean(b.group, 24), all: !!b.all, from: old ? old.from : /^[cru]:/.test(b.from) ? clean(b.from, 200) : '' };
  if (old) Object.assign(old, l); else { if (v.links.length >= 300) throw new Error('There are already 300 links.'); v.links.push(l); } save(store, v); return l.id;
}
/** Eigene Verknüpfungen werden gelöscht, automatische nur ausgeblendet. */
export function dropLink(store: Store, id: string) { const v = saved(store), n = v.links.length; v.links = v.links.filter((l) => l.id !== id); if (n === v.links.length && /^[cr]:/.test(id) && !v.hide.includes(id)) v.hide = [...v.hide, id].slice(-500); save(store, v); }
export function showAll(store: Store) { save(store, { ...saved(store), hide: [] }); }
