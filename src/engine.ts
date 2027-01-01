import net from 'node:net';
import { explain } from './http.ts';
import { PLUGINS } from './plugins/index.ts';
import type { Conn, Host, Metric, Problem, Result, Unit } from './types.ts';
import type { Store } from './store.ts';
import { applyView, EMPTY, hideUnits, hostParts, items, NOUN, PARTS, RANGES, readView, trimHost, type View } from './views.ts';
import { createNotifier } from './notify.ts';
import { freeze } from './past.ts';
import { BASE, forecast, readLimits, type Limits } from './watch.ts';
import { graph, guests, levels, loadFleet, moveFleet, nodeH, nodeOf, nodeU, readFleet, sources, wattOf, worst, type Guest } from './fleet.ts';
import { land, landOf } from './geo.ts';
import { blend, flow, STEP, type Row } from './energy.ts';
import { dayOf, power, weekly } from './report.ts';
import { wake as sendWake } from './wake.ts';
import { createNotes } from './notes.ts';
import { createDates } from './dates.ts';
import { createRules, type Facts } from './rules.ts';
import { readCause } from './cause.ts';

type Live = { mem: Record<string, any>; res: Result; ok: boolean | null; error: string; at: number; ms: number; fails: number; timer?: NodeJS.Timeout; busy?: Promise<void>; again?: boolean; gone?: boolean };
const low = (s: string) => s.trim().toLowerCase(), short = (s: string) => low(s).split('.')[0];

/** Fragt alle Dienste reihum ab und fügt die Antworten zu einem Gesamtbild zusammen. */
export function createEngine(store: Store, wait: { strain?: number; minute?: number; gone?: number; relay?: string; rule?: number; rdap?: string } = {}) {
  const notify = createNotifier(store, wait), HOME = ['docker', 'proxmox', 'truenas', 'synology', 'pbs'];
  const live = new Map<number, Live>(), checks = new Map<string, { ok: boolean; at: number; fails: number }>(), since = new Map<string, number>(JSON.parse(store.get('since') || '[]')), started = Date.now();
  // Quittierungen gelten bis zur Lösung (until 0) oder bis zu einem Zeitpunkt. gone merkt sich, seit wann das Problem weg ist.
  type Ack = { at: number; sev: number; until: number; gone?: number };
  const acks = new Map<string, Ack>(JSON.parse(store.get('acks') || '[]')), saveAcks = () => store.set('acks', JSON.stringify([...acks])), holds = (a: Ack, p: Problem) => p.sev <= a.sev && (!a.until || a.until > Date.now());
  // Was von Diensten (c1) und Hosts (h:name) zu sehen ist
  const views = new Map<string, View>(JSON.parse(store.get('views') || '[]')), saveViews = () => store.set('views', JSON.stringify([...views])), viewOf = (k: string) => views.get(k) || EMPTY, hk = (id: string) => 'h:' + low(id);
  // Grenzwerte ('' = für alle, h:name = eigener) und Wartungen
  const limits = new Map<string, Partial<Limits>>(JSON.parse(store.get('limits') || '[]')), maint = new Map<string, number>(JSON.parse(store.get('maint') || '[]')), limitOf = (id: string): Limits => ({ ...BASE, ...limits.get(''), ...limits.get(hk(id)) });
  const over = new Map<string, { at: number; hot: boolean }>(), full = new Map<string, number>(); let fullAt = 0;
  /** Erst nach wait anhaltender Überschreitung melden, erst unterhalb von lim - gap wieder ruhig sein. */
  function strain(k: string, v: number | null | undefined, lim: number, gap: number, hold: number) {
    let o = over.get(k); if (!lim || v == null) { over.delete(k); return false; } if (v >= lim) { if (!o) over.set(k, (o = { at: Date.now(), hot: false })); if (Date.now() - o.at >= hold) o.hot = true; } else if (o && (!o.hot || v < lim - gap)) { over.delete(k); return false; } return !!o?.hot;
  }
  const inMaint = (h: Host | undefined, hosts: Host[]): { until: number; by: string } | undefined => { for (let x = h, n = 0; x && n < 4; n++) { const u = maint.get(low(x.id)); if (u !== undefined && (!u || u > Date.now())) return { until: u, by: x.id }; const on = x.on; x = on ? hosts.find((q) => low(q.id) === low(on)) : undefined; } };
  /** Verbindung, von der eine Meldung stammt; 0 bei Meldungen von Homefleet selbst */
  const from = (k: string) => (/^(host|disk|soon|cpu|ram|exp):/.test(k) ? 0 : Number(k.split(':')[1]) || 0), resting = (id: number) => { const u = maint.get('c:' + id); return u !== undefined && (!u || u > Date.now()) ? { until: u } : undefined; };
  // Ein Dienst ruht auch dann, wenn der Docker-Host mit derselben Adresse gewartet wird.
  const addr = (c: Conn) => URL.parse(c.url)?.hostname || '', restOf = (c: Conn, conns: Conn[], hosts: Host[]): { until: number; by: string; conn?: number } | undefined => { const u = resting(c.id); if (u) return { ...u, by: c.name, conn: c.id }; const a = addr(c), d = a && conns.find((x) => x.type === 'docker' && x.id !== c.id && addr(x) === a); return d ? hosts.find((h) => h.conn === d.id && h.type === 'docker')?.maint : undefined; };
  // Flotte: Abhängigkeiten, Strom, Wecken, Sicherungen und Orte. held merkt sich, wann eine Ursache zuletzt galt.
  let fleet = loadFleet(store.get('fleet')); const saveFleet = () => store.set('fleet', JSON.stringify(fleet)), held = new Map<string, { at: number; cause: string; asleep?: boolean }>(), waking = new Map<string, number>(), resOf = (id: number) => (live.get(id)?.ok === false ? undefined : live.get(id)?.res);
  let stopped = false, first = true;
  // Logbuch, Ablaufdaten und Reaktionen
  const notes = createNotes(store), dates = createDates(store, notes, () => dayOf(Date.now(), zone()), wait.rdap), rules = createRules(store, (id, name, target, log) => act(id, name, target, log), (sev, title, text) => notify.say(sev, title, text), wait.rule);
  const facts = (a: ReturnType<typeof assemble>): Facts => ({ hosts: a.hosts, conns: a.conns, units: a.units, ok: (id) => live.get(id)?.ok ?? null, data: (id) => resOf(id)?.data, rest: (id) => { const c = a.conns.find((x) => x.id === id); return !!c && !!restOf(c, a.conns, a.hosts); } });
  const fresh = (): Live => ({ mem: {}, res: {}, ok: null, error: '', at: 0, ms: 0, fails: 0 });

  function poll(id: number): Promise<void> { const l = live.get(id); if (!l) return Promise.resolve(); return l.busy || (l.busy = ask(id, l).finally(() => { l.busy = undefined; })); }
  // Nach dem Beenden ist die Datenbank geschlossen: Was dann noch zurückkommt, wird verworfen.
  async function ask(id: number, l: Live) {
    if (stopped) return;
    const c = store.conn(id); if (!c || !c.enabled) return; clearTimeout(l.timer); c.range = viewOf('c' + id).range; const t = Date.now();
    try { l.res = await PLUGINS[c.type].poll(c, l.mem); if (stopped) return; l.ok = true; l.error = ''; l.fails = 0; l.at = Date.now(); const h = viewOf('c' + id).hide; for (const d of l.res.done || []) if (!h.includes(d.id)) { store.event(0, `${d.n}: print ${d.ok ? 'finished' : 'failed'}${d.job ? ' (' + d.job + ')' : ''}`); if (!maint.has(low(d.n)) && !maint.has('c:' + id)) notify.print(d.n, d.job, d.ok); } } catch (e) { l.fails++; l.error = explain(e); if (l.fails > 1 || !l.at) l.ok = false; }
    l.ms = Date.now() - t; if (l.gone || stopped) return;
    // Nach Fehlern langsamer fragen, damit ein falscher Zugang keine Sperre auslöst.
    l.timer = setTimeout(() => poll(id), Math.min(600, c.every * (l.fails > 2 ? Math.min(8, l.fails) : 1)) * 1000); l.timer.unref(); track();
  }
  function sync() {
    const list = store.conns(), ids = new Set(list.filter((c) => c.enabled).map((c) => c.id));
    for (const [id, l] of live) if (!ids.has(id)) { l.gone = true; clearTimeout(l.timer); live.delete(id); }
    list.filter((c) => c.enabled && !live.has(c.id)).forEach((c, i) => { const l = fresh(); live.set(c.id, l); l.timer = setTimeout(() => poll(c.id), i * 150); });
  }
  const restart = (id: number) => { const l = live.get(id); if (l) { l.gone = true; clearTimeout(l.timer); live.delete(id); } sync(); };

  // Selbst angelegte Hosts: Ein offener Port zählt als erreichbar.
  const probe = (target: string) => new Promise<boolean>((ok) => { const m = /^\[?([^\]]+?)\]?:(\d{1,5})$/.exec(target); if (!m) return ok(false); const s = net.connect({ host: m[1], port: Number(m[2]), timeout: 4000 }), end = (v: boolean) => { s.destroy(); ok(v); }; s.on('connect', () => end(true)); s.on('timeout', () => end(false)); s.on('error', () => end(false)); });
  async function probes() { if (stopped) return; const l = store.hosts().filter((h) => h.check); await Promise.all(l.map(async (h) => { const ok = await probe(h.check), p = checks.get(h.id) || { ok: true, at: 0, fails: 0 }; p.fails = ok ? 0 : p.fails + 1; p.ok = ok || (p.fails < 2 && p.at > 0 && p.ok); p.at = Date.now(); checks.set(h.id, p); })); for (const k of checks.keys()) if (!l.some((h) => h.id === k)) checks.delete(k); }

  function assemble() {
    let known: Guest[] | null = null; const conns = store.conns().filter((c) => c.enabled), hosts: Host[] = [], problems: Problem[] = [], muted = new Set<string>(), metric = new Map<string, Metric>(), ups = new Map<string, { n: number; sec: number }>(), shown = new Map<number, any>();
    const add = (h: Host) => { const o = hosts.find((x) => low(x.id) === low(h.id)); if (!o) hosts.push({ ...h }); else if (h.units && !o.units?.length) Object.assign(o, { units: h.units, conn: h.conn, can: h.can, online: h.online }); };
    for (const c of conns) {
      const l = live.get(c.id), raw = l?.res || {}, r = applyView(c.type, c.id, raw, viewOf('c' + c.id)); if (r.problems !== raw.problems) for (const p of raw.problems || []) if (!r.problems?.includes(p)) muted.add(p.key); if (r.hosts !== raw.hosts) for (const h of raw.hosts || []) if (!r.hosts?.includes(h)) muted.add('host:' + h.id); for (const h of r.hosts || []) add(l!.ok === false ? { ...h, online: false } : h);
      if (c.type === 'docker' && !r.hosts) add({ id: c.name, type: 'docker', conn: c.id, online: l?.ok === false ? false : null, units: [], info: 'Docker' });
      if (l?.ok !== false) { shown.set(c.id, r.data); for (const p of r.problems || []) problems.push(p); }
      if (l?.ok !== false) for (const [k, m] of Object.entries(r.metrics || {})) metric.set(low(k), { ...metric.get(low(k)), ...Object.fromEntries(Object.entries(m).filter(([, v]) => v !== undefined)) });
      for (const [k, v] of Object.entries(r.ups || {})) ups.set(low(k), v);
      if (l?.ok === false) problems.push({ key: `conn:${c.id}`, sev: HOME.includes(c.type) ? 3 : 2, host: c.type === 'docker' || r.hosts?.some((h) => h.id === c.name) ? c.name : undefined, src: PLUGINS[c.type].name, text: `${c.name}: ${l.error}` });
    }
    for (const o of store.hosts()) { const p = checks.get(o.id); add({ id: o.id, type: o.type as Host['type'], kind: o.kind || undefined, online: o.check ? (p ? p.ok : null) : null, own: true, on: o.on, info: '' }); const h = hosts.find((x) => low(x.id) === low(o.id))!; h.own = true; h.on ||= o.on; if (o.kind) h.kind = o.kind; }
    const pi = conns.find((c) => c.type === 'pihole'); if (pi && !hosts.some((h) => h.kind === 'pi') && !hosts.some((h) => h.units?.some((u) => /pi-?hole/i.test(u.n)))) add({ id: pi.name, type: 'device', kind: 'pi', conn: pi.id, online: live.get(pi.id)?.ok ?? null, info: 'DNS filters' });
    // Darf ein Host schlafen, ist sein Schweigen kein Ausfall. Seine Meldungen fallen weg.
    for (const h of hosts) { const w = fleet.wake[low(h.id)]; if (!w) continue; if (w.mac) h.wake = true; const t = waking.get(low(h.id)); if (h.online === false && t && Date.now() - t < 3 * 60_000) h.waking = true; if (w.rest && h.online === false) { h.asleep = true; for (const p of problems.filter((x) => (x.host && low(x.host) === low(h.id)) || x.key === 'conn:' + (h.type !== 'device' && conns.find((c) => c.id === h.conn)?.name === h.id ? h.conn : 0))) { muted.add(p.key); problems.splice(problems.indexOf(p), 1); } } }
    // Antwortet der Host selbst, fehlt nur der Kontakt zum Beszel-Agenten.
    for (const p of problems) if (p.key.startsWith('bz:') && p.sev === 3 && hosts.some((h) => h.online && (low(h.id) === low(p.host || '') || short(h.id) === short(p.host || '')))) { p.sev = 2; p.text = `Beszel has no contact with ${p.host}`; }
    for (const h of hosts) {
      const m = metric.get(low(h.id)) || [...metric].find(([k]) => short(k) === short(h.id))?.[1], u = ups.get(low(h.id)) || [...ups].find(([k]) => short(k) === short(h.id))?.[1];
      if (m) { h.cpu = m.cpu ?? h.cpu; h.ram = m.ram ?? h.ram; h.disk = m.disk ?? h.disk; h.net ??= m.net; h.temp ??= m.temp; if (h.online === null && m.online !== undefined) h.online = m.online; if (!h.units?.length && h.type === 'docker' && m.units) h.units = m.units; if (!h.units?.length && h.type === 'storage' && m.disks) h.units = m.disks; }
      if (u) { h.ups = u.n; h.sec = u.sec; if ((fixing.get(low(h.id)) || 0) > Date.now()) h.fixing = true; }
      if (h.type === 'docker') { const rig = hosts.find((x) => x.type === 'proxmox' && x.units?.some((q) => low(q.n) === low(h.id))); if (rig) { h.on = rig.id; const vm = rig.units!.find((q) => low(q.n) === low(h.id))!; if (!m) { h.cpu = vm.cpu ?? h.cpu; h.ram = vm.ram ?? h.ram; } h.net ??= vm.net; } }
      if (h.asleep) muted.add('host:' + h.id); else if (h.online === false && !problems.some((p) => p.sev === 3 && p.host && low(p.host) === low(h.id))) problems.push({ key: 'host:' + h.id, sev: 3, host: h.id, src: h.own ? 'Homefleet' : PLUGINS[store.conn(h.conn || 0)?.type || '']?.name || 'Homefleet', text: h.id + ' is offline' });
      if (h.online !== false) {
        const lim = limitOf(h.id), warn = (k: string, text: string) => problems.push({ key: k + ':' + h.id, sev: 2, host: h.id, src: 'Homefleet', text }), hold = wait.strain ?? 10 * 60_000, days = full.get(low(h.id)); if (h.type !== 'network' && days !== undefined) h.full = Math.max(1, Math.round(days));
        const disk = strain('disk:' + low(h.id), h.disk, lim.disk, 1, 0); if (disk) warn('disk', `Storage ${Math.round(h.disk!)}% full`); if (strain('soon:' + low(h.id), h.full === undefined ? null : 1000 - h.full, lim.soon && 1000 - lim.soon, Math.ceil(lim.soon * 0.3), 0) && !disk) warn('soon', `Storage will be full in about ${h.full} day${h.full === 1 ? '' : 's'}`);
        if (strain('cpu:' + low(h.id), h.cpu, lim.cpu, 5, hold)) warn('cpu', `CPU has been above ${lim.cpu}% for more than 10 minutes`); if (strain('ram:' + low(h.id), h.ram, lim.ram, 3, hold)) warn('ram', `RAM has been above ${lim.ram}% for more than 10 minutes`);
      }
    }
    known = guests(fleet, hosts, conns, resOf); if (known) { const by = new Map(known.map((g) => [g.host + '\n' + g.vmid.split('/')[1], g])); for (const h of hosts) if (h.type === 'proxmox') h.units = h.units?.map((u) => { const g = by.get(h.id + '\n' + u.id?.split('/')[2]); return g ? { ...u, bk: g.st, bkAt: g.at || undefined } : u; }); for (const h of hosts) h.bk = h.type === 'proxmox' ? worst(h.units || []) : worst((hosts.find((x) => x.type === 'proxmox' && low(x.id) === low(h.on || ''))?.units || []).filter((u) => low(u.n) === low(h.id))); if (fleet.backup.warn) for (const g of known) if (g.st === 'none' || g.st === 'old') problems.push({ key: `bkp:${g.vmid.replace('/', ':')}`, sev: 2, host: g.host, src: 'Homefleet', text: g.st === 'none' ? `${g.n} has no backup` : `The last backup of ${g.n} is ${Math.floor((Date.now() - g.at!) / 864e5)} days old` }); }
    const watts = sources(conns, resOf); for (const h of hosts) { const w = wattOf(fleet.power.src[low(h.id)], watts, h.online !== false); if (w !== null) h.watt = w; }
    // Läuft gerade eine Sicherung, fährt ein Frachter vom Knoten zum Speicher.
    const runs = conns.flatMap((c) => ((resOf(c.id)?.data as any)?.running || []).map((x: any) => ({ ...x, c }))); if (runs.length) { const pbs = conns.find((c) => c.type === 'pbs'), to = (pbs && hosts.find((h) => h.id === pbs.name)?.id) || hosts.find((h) => h.type === 'storage')?.id || ''; for (const x of runs) { const vm = /\/(\d+)$/.exec(x.id)?.[1], h = x.node ? hosts.find((q) => q.conn === x.c.id && q.id === x.node) : hosts.find((q) => q.units?.some((u) => vm && u.id?.endsWith('/' + vm))); if (h) h.saving = to; } }
    const due = dates.list(hosts, conns, (id) => shown.get(id)); dates.apply(due, problems);
    const units = new Map(hosts.map((h) => [h.id, h.units || []])); for (const h of hosts) { const { out, n } = hideUnits(h, problems, viewOf(hk(h.id))); if (n) h.hidden = n; for (const p of out) { muted.add(p.key); problems.splice(problems.indexOf(p), 1); } }
    for (const p of problems) { p.since ??= since.get(p.key) ?? Date.now(); if (p.host) { const h = hosts.find((x) => low(x.id) === low(p.host!) || short(x.id) === short(p.host!)); if (h) p.host = h.id; } }
    for (const p of problems) { const a = acks.get(p.key); p.ack = a && holds(a, p) ? { at: a.at, until: a.until } : undefined; }
    // Wartung: Meldungen bleiben sichtbar, aber still. Sie gilt auch für alles, was auf dem Host läuft.
    if (maint.size) { for (const h of hosts) { const c = conns.find((x) => x.id === h.conn), u = c && resting(c.id); h.maint = inMaint(h, hosts) || (u ? { until: u.until, by: c.name, conn: c.id } : undefined); } for (const p of problems) { const m = p.host && hosts.find((h) => h.id === p.host)?.maint; if (m) p.ack = { at: 0, until: m.until, maint: m.by }; else { const c = conns.find((x) => x.id === from(p.key)), u = c && restOf(c, conns, hosts); if (u) p.ack = { at: 0, until: u.until, maint: u.by }; } } }
    // Fällt etwas aus, woran anderes hängt, meldet sich nur die Ursache. Danach haben die Betroffenen kurz Zeit, selbst wieder hochzukommen.
    const g = graph(fleet, hosts, conns, (id) => live.get(id)?.ok, addr), linger = wait.gone ?? 3 * 60_000; for (const p of problems) { p.hits = undefined; const n = nodeOf(p, g); if (!n) continue; const c = g.root(n), o = held.get(p.key); if (p.ack) continue; if (c) { const v = { at: Date.now(), cause: g.names.get(c)!, asleep: g.down.get(c) === 'asleep' || undefined }; held.set(p.key, v); p.ack = { at: 0, until: 0, cause: v.cause, asleep: v.asleep }; } else if (o && Date.now() - o.at < linger) p.ack = { at: 0, until: 0, cause: o.cause, asleep: o.asleep }; else { if (o) { held.delete(p.key); since.set(p.key, (p.since = Date.now())); } const l = g.hits(n); if (l.length) p.hits = l.slice(0, 20); } } for (const [k, o] of held) if (Date.now() - o.at > 10 * 60_000) held.delete(k);
    for (const x of fleet.needs) { const of = (k: string) => { const id = k.startsWith('c:') ? (g.self.get(k) || [...(hosts.filter((h) => h.conn === Number(k.slice(2)))).map((h) => nodeH(h.id)), ...conns.filter((c) => 'c:' + c.id === k).map((c) => conns.find((d) => d.type === 'docker' && addr(d) === addr(c))?.name || '').filter(Boolean).map(nodeH)][0] || '') : nodeH(k.slice(2).split('/')[0]); return hosts.find((h) => nodeH(h.id) === id); }, a = of(x.a), b = of(x.b); if (a && b && a !== b) { const bad = g.down.has(x.b), l = (a.needs ||= []), o = l.find((q) => q.id === b.id); if (o) o.bad ||= bad; else l.push({ id: b.id, bad }); } }
    problems.sort((a, b) => +!!a.ack - +!!b.ack || b.sev - a.sev || a.since! - b.since!);
    return { conns, hosts, problems, muted, units, known, watts, due, shown };
  }
  // Sinkt die Zahl offener Updates, werden gerade welche eingespielt. Läuft etwas plötzlich woanders, ist es umgezogen.
  const fixing = new Map<string, number>(), upsWas = new Map<string, number>(), homeOf = new Map<string, string>();
  // Patchhaven führt auch Rechner, die kein eigener Host sind, etwa VMs. Auch dort wird vermerkt, wann Updates eingespielt werden.
  const busy = (type: string, d: any) => (type !== 'patchhaven' || !d ? d || null : { ...d, hosts: d.hosts.map((h: any) => ((fixing.get('ph:' + low(h.n)) || 0) > Date.now() ? { ...h, fixing: true } : h)) });
  function changes(hosts: Host[], units: Map<string, Unit[]>, patch: { n: string; ups: number }[] = []) {
    for (const h of patch) { const k = 'ph:' + low(h.n), o = upsWas.get(k); if (o !== undefined && h.ups < o) { if (!((fixing.get(k) || 0) > Date.now()) && !hosts.some((x) => low(x.id) === low(h.n) || short(x.id) === short(h.n))) store.event(0, h.ups ? `Updates are being installed on ${h.n}` : `${h.n} is up to date`); fixing.set(k, Date.now() + (h.ups ? 10 : 2) * 60_000); } upsWas.set(k, h.ups); }
    for (const h of hosts) { const k = low(h.id), n = h.ups, o = upsWas.get(k); if (n === undefined) continue; if (o !== undefined && n < o) { if (!((fixing.get(k) || 0) > Date.now())) store.event(0, n ? `Updates are being installed on ${h.id}` : `${h.id} is up to date`); fixing.set(k, Date.now() + (n ? 10 : 2) * 60_000); } upsWas.set(k, n); }
    const at = new Map<string, string[]>(); for (const h of hosts) for (const u of units.get(h.id) || []) if (u.k !== 'disk') { const k = u.k + '\n' + u.n; at.set(k, [...(at.get(k) || []), h.id]); }
    for (const [k, l] of at) { if (l.length !== 1) continue; const o = homeOf.get(k); if (o && o !== l[0] && hosts.some((h) => h.id === o && h.online !== false)) store.event(0, `${k.split('\n')[1]} moved from ${o} to ${l[0]}`); homeOf.set(k, l[0]); }
  }
  // Archiv für die Zeitreise: alle fünf Minuten ein Bild, bei neuen oder gelösten Ausfällen sofort
  let snapAt = 0, snapK = ''; function archive(k = snapK) { if (first || (k === snapK && Date.now() - snapAt < 295_000) || Date.now() - snapAt < (wait.minute ?? 60_000) / 2) return; snapK = k; snapAt = Date.now(); store.snap(snapAt, freeze(state())); }
  let before = new Map<string, string>(), dirty = '';
  /** Merkt sich, seit wann etwas gestört ist, und schreibt das Logbuch. */
  function track() { if (stopped) return;
    for (const [k, u] of maint) if (u && u <= Date.now()) endMaint(k, 'Maintenance is over: ');
    const a = assemble(), { problems, conns, muted, hosts, units, shown } = a, now = new Map(problems.map((p) => [p.key, p.text])); if (conns.some((c) => live.get(c.id)?.ok == null) && Date.now() - started < 60_000) return;
    changes(hosts, units, conns.filter((c) => c.type === 'patchhaven').flatMap((c) => (shown.get(c.id) as any)?.hosts || []));
    for (const p of problems) if (!since.has(p.key)) { since.set(p.key, p.since!); if (!first && p.sev > 1) store.event(p.sev, p.text); }
    for (const [k, t] of before) if (!now.has(k) && !muted.has(k) && !/^(bk|ph|uc):/.test(k)) store.event(0, 'Resolved: ' + t);
    for (const k of since.keys()) if (!now.has(k)) since.delete(k); before = now; first = false; const j = JSON.stringify([...since]); if (j !== dirty) { dirty = j; store.set('since', j); }
    if (Date.now() - fullAt > 36e5) foresee(); archive(problems.filter((p) => p.sev === 3).map((p) => p.key).sort().join());
    // Mit einer gelöschten Verbindung verschwinden ihre Meldungen, gelöst sind sie damit nicht.
    // Dasselbe gilt für Ereignisse wie ein fehlgeschlagenes Backup, das nur aus der Liste altert.
    const lost = (k: string) => muted.has(k) || /^(bk|ph|uc):/.test(k) || (!/^(host|disk|soon|cpu|ram|exp):/.test(k) && !conns.some((c) => c.id === Number(k.split(':')[1])));
    notify.check(problems, lost, (k) => { const src = Number(k.split(':')[1]); return conns.some((c) => c.id === src && live.get(src)?.ok !== true) && !k.startsWith('conn:'); });
    // Schlimmer geworden oder Frist vorbei: wieder melden. Kurz weg gilt noch nicht als gelöst, und ein stummer Dienst sagt nichts aus.
    if (notify.due()) notify.report(week()); rules.check(facts(a));
    let changed = false; for (const [k, a] of acks) {
      const p = problems.find((x) => x.key === k), src = Number(k.split(':')[1]);
      if (p) { if (a.gone) { delete a.gone; changed = true; } if (!holds(a, p)) { acks.delete(k); changed = true; store.event(p.sev, 'Reported again: ' + p.text); } }
      else if (conns.some((c) => c.id === src && live.get(src)?.ok !== true)) continue;
      else if (!a.gone) { a.gone = Date.now(); changed = true; } else if (Date.now() - a.gone > 5 * 60_000) { acks.delete(k); changed = true; }
    } if (changed) saveAcks();
  }
  const names = new Map<string, string>(); function saveMaint() { store.set('maint', JSON.stringify([...maint])); } function endMaint(k: string, t: string) { maint.delete(k); saveMaint(); store.event(0, t + (names.get(k) || (k.startsWith('c:') && store.conn(Number(k.slice(2)))?.name) || k)); }
  function foresee() { fullAt = Date.now(); full.clear(); for (const h of assemble().hosts) { names.set(low(h.id), h.id); if (h.disk == null) continue; const f = forecast(store.history(h.id, Date.now() - 14 * 864e5, 36e5) as any); if (f) full.set(low(h.id), f.days); } }
  const zone = () => notify.settings().tz, week = () => { const a = assemble(); return weekly(store, fleet, { hosts: a.hosts, problems: a.problems, guests: a.known }, zone()); }; let sampled = 0;
  function sampleAll() {
    const now = Date.now(), ts = Math.floor(now / 60_000) * 60_000, hours = Math.min(5, sampled ? (now - sampled) / 60_000 : 1) / 60, day = dayOf(now, zone()), a = assemble(); sampled = now;
    for (const h of a.hosts) { if (h.online !== false && (h.cpu != null || h.ram != null || h.disk != null)) store.sample(ts, h.id, h.cpu ?? null, h.ram ?? null, h.disk ?? null); const count = h.online !== null && !h.maint && !h.asleep; if (count || h.watt !== undefined) store.tally(day, h.id, count && h.online ? 1 : 0, count ? 1 : 0, h.watt === undefined ? null : h.watt * hours); }
    const all = wattOf(fleet.power.total, a.watts); if (all !== null) store.tally(day, '', 0, 0, all * hours);
    // Fehlt ein Zähler, wäre die Bilanz falsch. Dann bleibt lieber eine Lücke im Tagesverlauf.
    const e = flows(a); if (e.on && !e.now.miss.length) { const t = Math.floor(now / STEP) * STEP, old = store.flows(t, t)[0]; store.saveFlow(t, JSON.stringify(blend(old ? JSON.parse(old.v) : null, e.now, e.hosts))); }
  }
  /** Energiefluss in diesem Moment */
  function flows(a: ReturnType<typeof assemble>) {
    const hosts = a.hosts.filter((h) => h.watt !== undefined).map((h) => ({ id: h.id, w: h.watt! })), all = wattOf(fleet.power.total, a.watts), e = fleet.energy, set = !!(e.solar || e.solar2 || e.grid || e.gridOut || e.bat || e.batIn || e.house);
    return { on: set || !!hosts.length || all !== null, set, hosts, now: flow(e, a.watts, levels(a.conns, resOf), all ?? hosts.reduce((n, h) => n + h.w, 0), (id) => !resOf(Number(id.split(':')[1]))) };
  }
  const timers = [setInterval(() => probes().then(track), 30_000), setInterval(track, 15_000), setInterval(sampleAll, 60_000), setInterval(() => store.tidy(), 6 * 36e5), setInterval(() => dates.check().then(track), 30 * 60_000), setTimeout(() => dates.check().then(track), 8000)]; timers.forEach((t) => t.unref()); probes(); sync();

  const pub = (c: Conn) => { const l = live.get(c.id); return { id: c.id, type: c.type, name: c.name, ok: l ? l.ok : null, error: l?.error || '', at: l?.at || 0, ms: l?.ms || 0, can: c.actions && !!PLUGINS[c.type].acts, enabled: c.enabled, url: c.url.startsWith('unix:') ? '' : c.url }; };
  // Bis 1.9.1 waren die Boote von Anfang an eingeschaltet und wurden bei jeder Änderung mitgespeichert. Ein solcher Eintrag ohne v zählt deshalb nicht als Entscheidung.
  const look = () => { const { v, ...s } = JSON.parse(store.get('look') || '{}'); if (!v) delete s.boats; return { time: true, storm: true, boats: false, life: true, yard: true, harbour: true, season: true, sound: false, ...s }; }, setLook = (n: object) => store.set('look', JSON.stringify({ ...n, v: 2 }));
  // Orte auf der Weltkugel: nur Länder, keine Adressen
  function places(conns: Conn[]) {
    if (!fleet.geo.on) return null; const by = new Map<string, { cc: string; name: string; lat: number; lon: number; l: { n: string; k: string; on: boolean }[] }>(); let auto = '';
    for (const c of conns) { const hide = viewOf('c' + c.id).hide; for (const x of resOf(c.id)?.keep || []) { if (x.k === 'home') auto ||= x.cc; if ((x.k !== 'device' && x.k !== 'stream') || hide.includes(x.id)) continue; const w = landOf(x.ip); if (!w) continue; const o = by.get(w.cc) || { ...w, l: [] }; o.l.push({ n: x.n, k: x.k, on: !!x.on }); by.set(w.cc, o); } }
    const home = land(fleet.geo.home || auto); return { home: home && { cc: home.cc, name: home.name, lat: home.lat, lon: home.lon }, places: [...by.values()].map((p) => ({ ...p, l: p.l.slice(0, 40) })) };
  }
  /** Führt eine freigegebene Aktion aus. log ersetzt den üblichen Eintrag, wenn eine Regel sie auslöst. */
  async function act(id: number, name: string, target: string, log = '') {
    const c = store.conn(id), p = c && PLUGINS[c.type]; if (!c || !p?.act || !c.enabled) throw new Error('This connection does not exist.'); if (!c.actions) throw new Error('Actions are turned off for this connection.');
    const l = live.get(id) || fresh(); let did: unknown; try { did = await p.act(c, l.mem, name, target); } catch (e) { throw new Error(explain(e)); } if (stopped) return; if (!log && name === 'stop') for (const h of l.res.hosts || []) for (const u of h.units || []) if (u.id === target) rules.hand(h.id, u.n); store.event(log ? 1 : 0, log || (typeof did === 'string' ? did : `Action “${name}” via ${c.name}${target && target.length < 40 ? ': ' + target : ''}`)); setTimeout(() => poll(id), 1200).unref();
  }
  function state() { const a = assemble(); return { at: Date.now(), look: look(), cause: readCause(store).on || undefined, geo: places(a.conns), hush: notify.quiet() || undefined, watt: wattOf(fleet.power.total, a.watts) ?? (a.hosts.some((h) => h.watt !== undefined) ? Math.round(a.hosts.reduce((n, h) => n + (h.watt || 0), 0)) : undefined), hosts: a.hosts.map((h) => trimHost(h, viewOf(hk(h.id)))), problems: a.problems.slice(0, 80), svc: a.conns.map((c) => { const v = viewOf('c' + c.id), res = live.get(c.id)?.res || {}, seen = items(c.type, res); return { ...pub(c), maint: restOf(c, store.conns(), a.hosts), ...(PARTS[c.type] ? { off: v.off, range: v.range, ranges: RANGES[c.type], hidden: v.hide.filter((x) => seen.some((i) => i.id === x)).length } : {}), data: busy(c.type, applyView(c.type, c.id, res, v).data) }; }) }; }
  // Woraus sich bei einem Dienst oder Host wählen lässt
  function options(conn: number, host: string) {
    if (conn) { const c = store.conn(conn); if (!c || !PARTS[c.type]) throw new Error('This connection does not exist.'); return { k: 'c' + conn, title: c.name, parts: PARTS[c.type], noun: NOUN[c.type] || '', items: items(c.type, live.get(conn)?.res || {}), ranges: RANGES[c.type] || [] }; }
    const a = assemble(), h = a.hosts.find((x) => low(x.id) === low(host)); if (!h) throw new Error('This host does not exist.'); const parts = hostParts({ ...h, units: a.units.get(h.id) }), n = new Set<string>();
    return { k: hk(h.id), title: h.id, parts, noun: ({ docker: 'Containers', proxmox: 'VMs and CTs', storage: 'Disks' } as any)[h.type] || '', items: a.units.get(h.id)!.filter((u) => !n.has(u.n) && n.add(u.n)).map((u) => ({ id: u.n, n: u.n })), ranges: parts.some(([k]) => k === 'hist') ? RANGES.host : [] };
  }
  return {
    sync, restart, poll, notify, look, changes, act, notes,
    saveNote(host: string, b: any) { const h = assemble().hosts.find((x) => low(x.id) === low(host)); if (!h) throw new Error('This host does not exist.'); notes.save(h.id, b); track(); },
    dates: () => ({ list: assemble().due, warn: dates.warn() }), setWarn(b: any) { dates.setWarn(b); track(); }, async saveDate(b: any) { const id = await dates.save(b); track(); return id; }, dropDate(id: string) { dates.drop(id); track(); }, checkDates: () => dates.check(),
    rules: () => rules.list(facts(assemble())), saveRule: (b: any) => rules.save(b, facts(assemble())), dropRule: rules.drop,
    /** Grenzwerte und Wartung eines Hosts, ohne Namen die Vorgabe für alle */
    limits(host: string) { return { base: { ...BASE, ...limits.get('') }, own: host ? limits.get(hk(host)) || {} : {} }; },
    setLimits(host: string, b: any) { const v = readLimits(b), k = host ? hk(host) : ''; if (host && !assemble().hosts.some((h) => low(h.id) === low(host))) throw new Error('This host does not exist.'); if (Object.keys(v).length) limits.set(k, v); else limits.delete(k); store.set('limits', JSON.stringify([...limits])); track(); },
    maintain(host: string, conn: number, hours: number) {
      const c = conn ? store.conn(conn) : null, h = conn ? null : assemble().hosts.find((x) => low(x.id) === low(host)); if (conn ? !c : !h) throw new Error(conn ? 'This connection does not exist.' : 'This host does not exist.');
      const k = c ? 'c:' + c.id : low(h!.id), n = c ? c.name : h!.id; names.set(k, n); if (hours < 0) { if (maint.has(k)) endMaint(k, 'Maintenance ended: '); } else { maint.set(k, hours ? Date.now() + hours * 36e5 : 0); saveMaint(); store.event(0, 'Maintenance started: ' + n); } track();
    },
    /** Aussehen des Meeres, gilt für Übersicht und Wandbildschirm */
    setLook(b: any) { const v = look() as Record<string, boolean>; for (const k of ['time', 'storm', 'boats', 'life', 'yard', 'harbour', 'season', 'sound'] as const) if (typeof b[k] === 'boolean') v[k] = b[k]; setLook(v); },
    foresee, sample: sampleAll, week,
    /** Einstellungen der Flotte und woraus sich dabei wählen lässt */
    fleet() {
      const a = assemble(), nodes = [...a.hosts.map((h) => ({ id: nodeH(h.id), n: h.id, g: 'Hosts' })), ...a.conns.filter((c) => !a.hosts.some((h) => h.id === c.name && h.conn === c.id) && PLUGINS[c.type].group !== 'ki').map((c) => ({ id: 'c:' + c.id, n: c.name, g: 'Services' })), ...a.hosts.flatMap((h) => (h.units || []).filter((u) => u.k !== 'disk' && !a.hosts.some((x) => low(x.id) === low(u.n))).map((u) => ({ id: nodeU(h.id, u.n), n: u.n, g: (h.type === 'docker' ? 'Containers on ' : 'VMs and CTs on ') + h.id })))];
      return { ...fleet, nodes, sources: a.watts, levels: levels(a.conns, resOf), hosts: a.hosts.filter((h) => h.type !== 'network').map((h) => ({ id: h.id, watt: h.watt })), all: a.hosts.map((h) => h.id), guests: a.known, home: places(a.conns)?.home?.cc || '' };
    },
    setFleet(b: any) { fleet = readFleet(b, fleet); saveFleet(); held.clear(); track(); },
    async wake(host: string) { const h = assemble().hosts.find((x) => low(x.id) === low(host)), w = h && fleet.wake[low(h.id)]; if (!w?.mac) throw new Error('No MAC address is saved for this host.'); try { await sendWake(w.mac, w.ip, wait.relay); } catch (e: any) { throw new Error(e.code ? 'The wake-up packet could not be sent.' : e.message); } waking.set(low(h!.id), Date.now()); store.event(0, 'Wake-up packet sent to ' + h!.id); for (const s of [15, 35, 60, 100]) setTimeout(() => probes().then(track), s * 1000).unref(); },
    power() {
      const a = assemble(), tz = zone(), today = dayOf(Date.now(), tz), p = power(fleet, store.days(dayOf(Date.now() - 30 * 864e5, tz)), today), l = a.hosts.filter((h) => h.watt !== undefined).map((h) => { const d = p.host(h.id); return { id: h.id, w: h.watt!, month: Math.round((d ?? h.watt! * 24) * 30.4), est: d === null }; }).sort((x, y) => y.month - x.month), all = wattOf(fleet.power.total, a.watts), now = all ?? l.reduce((s, h) => s + h.w, 0);
      return { price: fleet.power.price, cur: fleet.power.cur, now, measured: all !== null, month: Math.round((p.avg ?? now * 24) * 30.4), est: p.avg === null, days: p.list, hosts: l, on: !!l.length || all !== null };
    },
    /** Energie jetzt und der Verlauf eines Tages, m sind Minuten seit Mitternacht */
    energy(day = '', from = '') {
      let tz = zone(); if (from) try { new Intl.DateTimeFormat('en', { timeZone: from }); tz = from; } catch {} const when = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }), at = (t: number) => { const p = Object.fromEntries(when.formatToParts(t).map((x) => [x.type, x.value])); return { d: `${p.year}-${p.month}-${p.day}`, m: Number(p.hour) * 60 + Number(p.minute) }; };
      const a = assemble(), today = dayOf(Date.now(), tz), d = /^\d{4}-\d\d-\d\d$/.test(day) && !Number.isNaN(Date.parse(day)) ? day : today, noon = Date.parse(d + 'T12:00:00Z'), first = store.firstFlow(), f = flows(a);
      const rows = store.flows(noon - 27 * 36e5, noon + 27 * 36e5).flatMap((r) => { const t = at(r.ts); return t.d === d ? [{ ts: r.ts, m: t.m, ...(JSON.parse(r.v) as Row) }] : []; });
      return { ...f, price: fleet.power.price, cur: fleet.power.cur, feed: fleet.energy.feed, day: d, today, first: first ? dayOf(first, tz) : today, minute: at(Date.now()).m, rows };
    },
    backups: () => ({ days: fleet.backup.days, guests: assemble().known }),
    view(conn: number, host: string) { const { k, ...o } = options(conn, host); return { ...o, ...viewOf(k) }; },
    async setView(conn: number, host: string, b: any) {
      const o = options(conn, host), old = viewOf(o.k), v = readView(b, old, o.parts, o.items.map((i) => i.id), o.ranges); if (v.off.length || v.hide.length || v.range) views.set(o.k, v); else views.delete(o.k); saveViews(); track();
      // Ein neuer Zeitraum braucht neue Zahlen. Dauert das länger, kommen sie mit der nächsten Abfrage nach.
      if (conn && v.range !== old.range) await Promise.race([(async () => { await live.get(conn)?.busy; await poll(conn); })(), new Promise((r) => setTimeout(r, 12_000).unref())]);
    },
    /** Umbenannt oder entfernt: Die Auswahl zieht mit um oder verschwindet. */
    moveView(from: string, to = '') { if (to) { notes.move(from, to); rules.move(from, to); } if (moveFleet(fleet, from, to)) saveFleet(); if (to && !from.startsWith('c:') && from !== to) store.renameDays(from, to); if (from.startsWith('c:') && maint.delete(from)) saveMaint(); if (!from.startsWith('c:') && low(from) !== low(to)) { const l = limits.get(hk(from)), m = maint.get(low(from)); if (l) { limits.delete(hk(from)); if (to) limits.set(hk(to), l); store.set('limits', JSON.stringify([...limits])); } if (m !== undefined) { maint.delete(low(from)); if (to) maint.set(low(to), m); saveMaint(); } } const a = from.startsWith('c:') ? 'c' + from.slice(2) : hk(from), v = views.get(a); if (!v || (to && hk(to) === a)) return; views.delete(a); if (to) views.set(hk(to), v); saveViews(); },
    stop() { stopped = true; notify.stop(); dates.stop(); timers.forEach(clearInterval); for (const l of live.values()) clearTimeout(l.timer); },
    state,
    status: () => store.conns().map(pub),
    async test(c: Conn) { const t = Date.now(); try { await PLUGINS[c.type].poll(c, {}); return { ok: true, ms: Date.now() - t }; } catch (e) { return { ok: false, error: explain(e) }; } },
    async detail(id: number, what: string, target: string) { const c = store.conn(id), p = c && PLUGINS[c.type]; if (!c || !p?.detail || !c.enabled) throw new Error('This connection does not exist.'); try { return await p.detail(c, live.get(id)?.mem || {}, what, target); } catch (e) { throw new Error(explain(e)); } },
    /** Quittiert Probleme oder nimmt das zurück. hours 0 heißt: bis zur Lösung. */
    ack(keys: string[], hours: number, undo: boolean) {
      let n = 0; for (const p of assemble().problems) { if (!keys.includes(p.key) || p.ack?.maint || p.ack?.cause || !!p.ack !== undo) continue; n++; if (undo) acks.delete(p.key); else acks.set(p.key, { at: Date.now(), sev: p.sev, until: hours ? Date.now() + hours * 36e5 : 0 }); store.event(0, (undo ? 'Acknowledgement removed: ' : 'Acknowledged: ') + p.text); }
      if (n) saveAcks(); return n;
    },
    async scan() { await Promise.all([probes(), ...[...live.keys()].map(poll)]); track(); }
  };
}
export type Engine = ReturnType<typeof createEngine>;
