import { isIPv4 } from 'node:net';
import { land } from './geo.ts';
import { FLAGS, NO_ENERGY, SENSORS, type Energy } from './energy.ts';
import { macOf } from './wake.ts';
import type { Conn, Host, Problem, Result, Unit } from './types.ts';

/** Knoten einer Abhängigkeit: h:host, u:host/container oder c:Verbindung */
export type Need = { a: string; b: string };
export type Fleet = {
  needs: Need[];
  /** src je Host: ha:1:sensor.x, nut:2:ups, pb:3:4 oder fix:45 */
  power: { price: number; cur: string; total: string; src: Record<string, string> };
  /** rest: Der Host darf schlafen, dann ist er aus und nicht ausgefallen. */
  wake: Record<string, { mac: string; ip: string; rest: boolean }>;
  backup: { days: number; warn: boolean; skip: string[] };
  geo: { on: boolean; home: string };
  energy: Energy;
};
export const low = (s: string) => s.trim().toLowerCase();
export const EMPTY_FLEET: Fleet = { needs: [], power: { price: 0.3, cur: '€', total: '', src: {} }, wake: {}, backup: { days: 7, warn: false, skip: [] }, geo: { on: true, home: '' }, energy: NO_ENERGY };
export const loadFleet = (t?: string): Fleet => { const v = JSON.parse(t || '{}'); return Object.fromEntries(Object.entries(EMPTY_FLEET).map(([k, d]) => [k, Array.isArray(d) ? v[k] || [] : { ...structuredClone(d), ...v[k] }])) as Fleet; };

const text = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/[\x00-\x1f]/g, '').trim().slice(0, n) : ''), NODE = /^(h:.+|u:[^/]+\/.+|c:\d+)$/, SRC = /^(ha:\d+:[\w.]+|nut:\d+:.+|pb:\d+:\w+)$/;
/** Prüft Eingaben. Was fehlt, bleibt wie es war. */
export function readFleet(b: any, old: Fleet): Fleet {
  const n = structuredClone(old);
  if (Array.isArray(b.needs)) {
    const out: Need[] = []; for (const x of b.needs.slice(0, 300)) { const a = text(x?.a, 140), q = text(x?.b, 140); if (!NODE.test(a) || !NODE.test(q)) throw new Error('Please choose both sides of the dependency.'); if (a === q) throw new Error('Nothing can depend on itself.'); if (!out.some((o) => o.a === a && o.b === q)) out.push({ a, b: q }); }
    const next = (k: string) => out.filter((x) => x.a === k).map((x) => x.b), loop = (k: string, path: string[]): boolean => path.includes(k) || next(k).some((q) => loop(q, [...path, k])); for (const x of out) if (loop(x.b, [x.a])) throw new Error('These dependencies would form a circle.'); n.needs = out;
  }
  if (b.power) {
    const p = b.power; if (p.price !== undefined) { const v = Number(String(p.price).replace(',', '.')); if (!(v >= 0 && v < 1000)) throw new Error('Please enter the price per kWh as a number.'); n.power.price = v; } if (p.cur !== undefined) n.power.cur = text(p.cur, 4) || '€';
    const src = (v: unknown) => { const t = text(v, 160), f = /^fix:(\d{1,5}(?:[.,]\d+)?)$/.exec(t); if (!t) return ''; if (f) return 'fix:' + f[1].replace(',', '.'); if (!SRC.test(t)) throw new Error('Unknown power source.'); return t; }; if (p.total !== undefined) n.power.total = src(p.total);
    if (p.src && typeof p.src === 'object') { n.power.src = {}; for (const [k, v] of Object.entries(p.src).slice(0, 200)) { const t = src(v); if (t) n.power.src[low(k)] = t; } }
  }
  if (b.energy && typeof b.energy === 'object') {
    for (const k of SENSORS) if (b.energy[k] !== undefined) { const t = text(b.energy[k], 160); if (t && !SRC.test(t)) throw new Error('Unknown power source.'); n.energy[k] = t; } for (const k of FLAGS) if (b.energy[k] !== undefined) n.energy[k] = !!b.energy[k];
    if (b.energy.feed !== undefined) { const v = Number(String(b.energy.feed).replace(',', '.')); if (!(v >= 0 && v < 1000)) throw new Error('Please enter the feed-in payment per kWh as a number.'); n.energy.feed = v; }
  }
  if (b.wake && typeof b.wake === 'object') { n.wake = {}; for (const [k, v] of Object.entries<any>(b.wake).slice(0, 200)) { const raw = text(v?.mac, 40), mac = macOf(raw), ip = text(v?.ip, 40); if (raw && !mac) throw new Error(`The MAC address of ${k} does not look right.`); if (ip && !isIPv4(ip)) throw new Error('Please enter the broadcast address like 192.168.1.255.'); if (mac || v?.rest) n.wake[low(k)] = { mac, ip, rest: !!v.rest }; } }
  if (b.backup) { const d = Number(b.backup.days); if (b.backup.days !== undefined) { if (!(Number.isInteger(d) && d >= 1 && d <= 365)) throw new Error('Please enter 1 to 365 days.'); n.backup.days = d; } if (b.backup.warn !== undefined) n.backup.warn = !!b.backup.warn; if (Array.isArray(b.backup.skip)) n.backup.skip = [...new Set<string>(b.backup.skip.slice(0, 500).map((x: unknown) => text(x, 80)).filter(Boolean))]; }
  if (b.geo) { if (b.geo.on !== undefined) n.geo.on = !!b.geo.on; if (b.geo.home !== undefined) { const h = text(b.geo.home, 2).toUpperCase(); if (h && !land(h)) throw new Error('Unknown country.'); n.geo.home = h; } }
  return n;
}
/** Host umbenannt (to) oder entfernt (to leer). Verbindungen heißen c:id. */
export function moveFleet(f: Fleet, from: string, to: string): boolean {
  const was = JSON.stringify(f), a = low(from), b = low(to);
  if (from.startsWith('c:')) { const id = from.slice(2), of = (s: string) => new RegExp(`^(ha|nut|pb):${id}:`).test(s); f.needs = f.needs.filter((x) => x.a !== from && x.b !== from); for (const [k, v] of Object.entries(f.power.src)) if (of(v)) delete f.power.src[k]; if (of(f.power.total)) f.power.total = ''; for (const k of SENSORS) if (of(f.energy[k])) f.energy[k] = ''; }
  else if (a !== b) {
    const mv = (k: string) => (k === 'h:' + a ? b && 'h:' + b : k.startsWith('u:' + a + '/') ? b && 'u:' + b + k.slice(2 + a.length) : k); f.needs = f.needs.map((x) => ({ a: mv(x.a), b: mv(x.b) })).filter((x) => x.a && x.b);
    for (const o of [f.power.src, f.wake] as Record<string, any>[]) if (o[a] !== undefined) { if (b) o[b] = o[a]; delete o[a]; }
  } return JSON.stringify(f) !== was;
}

// ---------- Abhängigkeiten
export const nodeH = (id: string) => 'h:' + low(id), nodeU = (h: string, u: string) => `u:${low(h)}/${low(u)}`;
/** Baut den Graphen: eingetragene Regeln und das, was sich von selbst versteht (Container auf Host, Host auf Host, Dienst auf seinem Docker-Host). */
export function graph(f: Fleet, hosts: Host[], conns: Conn[], okOf: (id: number) => boolean | null | undefined, addr: (c: Conn) => string) {
  const names = new Map<string, string>(), down = new Map<string, 'offline' | 'asleep'>(), self = new Map<string, string>(), edges = new Map<string, Set<string>>(), link = (a: string, b: string) => { if (a !== b) edges.set(a, (edges.get(a) || new Set()).add(b)); };
  for (const h of hosts) { const k = nodeH(h.id); names.set(k, h.id); if (h.asleep) down.set(k, 'asleep'); else if (h.online === false) down.set(k, 'offline'); if (h.on) link(k, nodeH(h.on)); for (const u of h.units || []) if (u.k !== 'disk') { const q = nodeU(h.id, u.n); names.set(q, u.n); link(q, k); if (u.st !== 'run' || h.online === false) down.set(q, h.asleep ? 'asleep' : 'offline'); } }
  const docks = conns.filter((c) => c.type === 'docker'); for (const c of conns) { const k = 'c:' + c.id; names.set(k, c.name); if (okOf(c.id) === false) down.set(k, 'offline'); const own = hosts.filter((h) => h.conn === c.id && h.type !== 'device'); if (own.length === 1 && own[0].id === c.name) { self.set(k, nodeH(own[0].id)); link(k, nodeH(own[0].id)); continue; } const a = addr(c), d = a && docks.find((x) => x.id !== c.id && addr(x) === a); if (d) link(k, nodeH(d.name)); }
  for (const x of f.needs) if (names.has(x.a) && names.has(x.b)) link(x.a, x.b);
  /** Tiefste Ursache: das letzte ausgefallene Glied der Kette */
  const root = (k: string, seen = new Set([k])): string => { for (const n of edges.get(k) || []) { if (seen.has(n)) continue; seen.add(n); const r = root(n, seen) || (down.has(n) ? n : ''); if (r) return r; } return ''; };
  /** Alles, was laut Regeln mittelbar oder unmittelbar auf k angewiesen ist */
  const hits = (k: string) => { const out = new Set<string>(), go = (n: string) => { for (const x of f.needs) if (x.b === n || (n.startsWith('h:') && x.b.startsWith('u:' + n.slice(2) + '/'))) if (names.has(x.a) && !out.has(x.a)) { out.add(x.a); go(x.a); } }; go(k); return [...out].map((n) => names.get(n)!); };
  return { names, down, self, root, hits };
}
/** Zu welchem Knoten gehört ein Ausfall? Leer bei allem, was keine Erreichbarkeit meldet, etwa vollem Speicher. */
export function nodeOf(p: Problem, { names, self }: Pick<ReturnType<typeof graph>, 'names' | 'self'>): string {
  const [t, id] = p.key.split(':'); if (t === 'conn') return self.get('c:' + id) || (names.has('c:' + id) ? 'c:' + id : ''); if (['host', 'bz', 'uf'].includes(t)) return p.host ? nodeH(p.host) : ''; if (t === 'ct' && p.host) return nodeU(p.host, p.key.split(':').slice(2).join(':'));
  if (t === 'uk') { const n = low(p.text.replace(/ is not reachable$/, '')); for (const k of ['c:', 'u:', 'h:']) for (const [q, v] of names) if (q.startsWith(k) && low(v) === n) return q; } return '';
}

// ---------- Strom
export type Source = { id: string; n: string; w: number };
export function sources(conns: Conn[], res: (id: number) => Result | undefined): Source[] {
  const out: Source[] = []; for (const c of conns) { const d: any = res(c.id)?.data; if (!d) continue;
    if (c.type === 'homeassistant') for (const i of d.items || []) { if (i.g === 'power' && typeof i.v === 'number' && i.u === 'W') out.push({ id: `ha:${c.id}:${i.id}`, n: i.n, w: i.v }); }
    if (c.type === 'nut') for (const u of d.upses || []) if (u.watt != null) out.push({ id: `nut:${c.id}:${u.id}`, n: u.n, w: Number(u.watt) });
    if (c.type === 'printbuddy') for (const p of d.printers || []) for (const x of p.plugs || []) if (x.watt != null) out.push({ id: `pb:${c.id}:${x.id}`, n: `${p.n}, ${x.n}`, w: Number(x.watt) });
  } return out.filter((x) => Number.isFinite(x.w));
}
/** Ladestände in Prozent aus Home Assistant */
export const levels = (conns: Conn[], res: (id: number) => Result | undefined): Source[] => conns.filter((c) => c.type === 'homeassistant').flatMap((c) => ((res(c.id)?.data as any)?.items || []).filter((i: any) => i.u === '%' && typeof i.v === 'number' && ['battery', 'other'].includes(i.g)).map((i: any) => ({ id: `ha:${c.id}:${i.id}`, n: i.n, w: i.v })));
export const wattOf = (id: string | undefined, l: Source[], on = true) => (!id ? null : id.startsWith('fix:') ? (on ? Number(id.slice(4)) : 0) : l.find((x) => x.id === id)?.w ?? null);

// ---------- Sicherungen
export type Guest = { host: string; vmid: string; n: string; k: string; at: number | null; via: string; st: 'ok' | 'old' | 'none' | 'job' | 'skip' };
/** Jüngste Sicherung jeder VM und jedes CTs aus Proxmox und Proxmox Backup Server. Null heißt: Es ist nichts über Sicherungen bekannt. */
export function guests(f: Fleet, hosts: Host[], conns: Conn[], res: (id: number) => Result | undefined, now = Date.now()): Guest[] | null {
  const pve = new Map<string, any>(), groups = new Map<string, { at: number; via: string }>(); let known = false;
  for (const c of conns) { const d: any = res(c.id)?.data; if (!d) continue; if (c.type === 'proxmox') for (const g of d.guests || []) { pve.set(c.id + '/' + g.id, g); if (g.last || g.job) known = true; } if (c.type === 'pbs') { if (d.groups) known = true; for (const g of d.groups || []) { const m = /(?:^|\/)(?:vm|ct)\/(\d+)$/.exec(g.n), o = m && groups.get(m[1]); if (m && (!o || o.at < g.at)) groups.set(m[1], { at: g.at, via: c.name }); } } }
  if (!known) return null; const out: Guest[] = [];
  for (const h of hosts) if (h.type === 'proxmox') for (const u of h.units || []) { const vmid = /\/(\d+)$/.exec(u.id || '')?.[1]; if (!vmid) continue; const g = pve.get(h.conn + '/' + vmid), p = groups.get(vmid), at = Math.max(g?.last || 0, p?.at || 0) || null, skip = f.backup.skip.includes(`${h.conn}/${vmid}`); out.push({ host: h.id, vmid: `${h.conn}/${vmid}`, n: u.n, k: u.k, at, via: at ? (p && p.at === at ? p.via : g?.via || 'Proxmox') : '', st: skip ? 'skip' : at ? (now - at > f.backup.days * 864e5 ? 'old' : 'ok') : g?.job ? 'job' : 'none' }); }
  return out;
}
/** Rettungsboot oder Warnflagge: Das Schlechteste an Bord zählt. */
export const worst = (l: Unit[]): Host['bk'] => (l.some((u) => u.bk === 'none') ? 'none' : l.some((u) => u.bk === 'old') ? 'old' : l.some((u) => u.bk === 'ok') ? 'ok' : undefined);
