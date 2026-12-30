import net from 'node:net';
import { explain } from './http.ts';
import { PLUGINS } from './plugins/index.ts';
import type { Conn, Host, Metric, Problem, Result, Unit } from './types.ts';
import type { Store } from './store.ts';
import { applyView, EMPTY, hideUnits, hostParts, items, NOUN, PARTS, RANGES, readView, trimHost, type View } from './views.ts';
import { createNotifier } from './notify.ts';
import { freeze } from './past.ts';
import { BASE, forecast, readLimits, type Limits } from './watch.ts';

type Live = { mem: Record<string, any>; res: Result; ok: boolean | null; error: string; at: number; ms: number; fails: number; timer?: NodeJS.Timeout; busy?: Promise<void>; again?: boolean; gone?: boolean };
const low = (s: string) => s.trim().toLowerCase(), short = (s: string) => low(s).split('.')[0];

/** Fragt alle Dienste reihum ab und fügt die Antworten zu einem Gesamtbild zusammen. */
export function createEngine(store: Store, wait: { strain?: number; minute?: number; gone?: number } = {}) {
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
  const from = (k: string) => (/^(host|disk|soon|cpu|ram):/.test(k) ? 0 : Number(k.split(':')[1]) || 0), resting = (id: number) => { const u = maint.get('c:' + id); return u !== undefined && (!u || u > Date.now()) ? { until: u } : undefined; };
  // Ein Dienst ruht auch dann, wenn der Docker-Host mit derselben Adresse gewartet wird.
  const addr = (c: Conn) => URL.parse(c.url)?.hostname || '', restOf = (c: Conn, conns: Conn[], hosts: Host[]): { until: number; by: string; conn?: number } | undefined => { const u = resting(c.id); if (u) return { ...u, by: c.name, conn: c.id }; const a = addr(c), d = a && conns.find((x) => x.type === 'docker' && x.id !== c.id && addr(x) === a); return d ? hosts.find((h) => h.conn === d.id && h.type === 'docker')?.maint : undefined; };
  let stopped = false, first = true;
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
    const conns = store.conns().filter((c) => c.enabled), hosts: Host[] = [], problems: Problem[] = [], muted = new Set<string>(), metric = new Map<string, Metric>(), ups = new Map<string, { n: number; sec: number }>();
    const add = (h: Host) => { const o = hosts.find((x) => low(x.id) === low(h.id)); if (!o) hosts.push({ ...h }); else if (h.units && !o.units?.length) Object.assign(o, { units: h.units, conn: h.conn, can: h.can, online: h.online }); };
    for (const c of conns) {
      const l = live.get(c.id), raw = l?.res || {}, r = applyView(c.type, c.id, raw, viewOf('c' + c.id)); if (r.problems !== raw.problems) for (const p of raw.problems || []) if (!r.problems?.includes(p)) muted.add(p.key); if (r.hosts !== raw.hosts) for (const h of raw.hosts || []) if (!r.hosts?.includes(h)) muted.add('host:' + h.id); for (const h of r.hosts || []) add(l!.ok === false ? { ...h, online: false } : h);
      if (c.type === 'docker' && !r.hosts) add({ id: c.name, type: 'docker', conn: c.id, online: l?.ok === false ? false : null, units: [], info: 'Docker' });
      if (l?.ok !== false) for (const p of r.problems || []) problems.push(p);
      if (l?.ok !== false) for (const [k, m] of Object.entries(r.metrics || {})) metric.set(low(k), { ...metric.get(low(k)), ...Object.fromEntries(Object.entries(m).filter(([, v]) => v !== undefined)) });
      for (const [k, v] of Object.entries(r.ups || {})) ups.set(low(k), v);
      if (l?.ok === false) problems.push({ key: `conn:${c.id}`, sev: HOME.includes(c.type) ? 3 : 2, host: c.type === 'docker' || r.hosts?.some((h) => h.id === c.name) ? c.name : undefined, src: PLUGINS[c.type].name, text: `${c.name}: ${l.error}` });
    }
    for (const o of store.hosts()) { const p = checks.get(o.id); add({ id: o.id, type: o.type as Host['type'], kind: o.kind || undefined, online: o.check ? (p ? p.ok : null) : null, own: true, on: o.on, info: '' }); const h = hosts.find((x) => low(x.id) === low(o.id))!; h.own = true; h.on ||= o.on; if (o.kind) h.kind = o.kind; }
    const pi = conns.find((c) => c.type === 'pihole'); if (pi && !hosts.some((h) => h.kind === 'pi') && !hosts.some((h) => h.units?.some((u) => /pi-?hole/i.test(u.n)))) add({ id: pi.name, type: 'device', kind: 'pi', conn: pi.id, online: live.get(pi.id)?.ok ?? null, info: 'DNS filters' });
    // Antwortet der Host selbst, fehlt nur der Kontakt zum Beszel-Agenten.
    for (const p of problems) if (p.key.startsWith('bz:') && p.sev === 3 && hosts.some((h) => h.online && (low(h.id) === low(p.host || '') || short(h.id) === short(p.host || '')))) { p.sev = 2; p.text = `Beszel has no contact with ${p.host}`; }
    for (const h of hosts) {
      const m = metric.get(low(h.id)) || [...metric].find(([k]) => short(k) === short(h.id))?.[1], u = ups.get(low(h.id)) || [...ups].find(([k]) => short(k) === short(h.id))?.[1];
      if (m) { h.cpu = m.cpu ?? h.cpu; h.ram = m.ram ?? h.ram; h.disk = m.disk ?? h.disk; h.net ??= m.net; if (h.online === null && m.online !== undefined) h.online = m.online; if (!h.units?.length && h.type === 'docker' && m.units) h.units = m.units; if (!h.units?.length && h.type === 'storage' && m.disks) h.units = m.disks; }
      if (u) { h.ups = u.n; h.sec = u.sec; }
      if (h.type === 'docker') { const rig = hosts.find((x) => x.type === 'proxmox' && x.units?.some((q) => low(q.n) === low(h.id))); if (rig) { h.on = rig.id; const vm = rig.units!.find((q) => low(q.n) === low(h.id))!; if (!m) { h.cpu = vm.cpu ?? h.cpu; h.ram = vm.ram ?? h.ram; } h.net ??= vm.net; } }
      if (h.online === false && !problems.some((p) => p.sev === 3 && p.host && low(p.host) === low(h.id))) problems.push({ key: 'host:' + h.id, sev: 3, host: h.id, src: h.own ? 'Homefleet' : PLUGINS[store.conn(h.conn || 0)?.type || '']?.name || 'Homefleet', text: h.id + ' is offline' });
      if (h.online !== false) {
        const lim = limitOf(h.id), warn = (k: string, text: string) => problems.push({ key: k + ':' + h.id, sev: 2, host: h.id, src: 'Homefleet', text }), hold = wait.strain ?? 10 * 60_000, days = full.get(low(h.id)); if (h.type !== 'network' && days !== undefined) h.full = Math.max(1, Math.round(days));
        const disk = strain('disk:' + low(h.id), h.disk, lim.disk, 1, 0); if (disk) warn('disk', `Storage ${Math.round(h.disk!)}% full`); if (strain('soon:' + low(h.id), h.full === undefined ? null : 1000 - h.full, lim.soon && 1000 - lim.soon, Math.ceil(lim.soon * 0.3), 0) && !disk) warn('soon', `Storage will be full in about ${h.full} day${h.full === 1 ? '' : 's'}`);
        if (strain('cpu:' + low(h.id), h.cpu, lim.cpu, 5, hold)) warn('cpu', `CPU has been above ${lim.cpu}% for more than 10 minutes`); if (strain('ram:' + low(h.id), h.ram, lim.ram, 3, hold)) warn('ram', `RAM has been above ${lim.ram}% for more than 10 minutes`);
      }
    }
    const units = new Map(hosts.map((h) => [h.id, h.units || []])); for (const h of hosts) { const { out, n } = hideUnits(h, problems, viewOf(hk(h.id))); if (n) h.hidden = n; for (const p of out) { muted.add(p.key); problems.splice(problems.indexOf(p), 1); } }
    for (const p of problems) { p.since ??= since.get(p.key) ?? Date.now(); if (p.host) { const h = hosts.find((x) => low(x.id) === low(p.host!) || short(x.id) === short(p.host!)); if (h) p.host = h.id; } }
    for (const p of problems) { const a = acks.get(p.key); p.ack = a && holds(a, p) ? { at: a.at, until: a.until } : undefined; }
    // Wartung: Meldungen bleiben sichtbar, aber still. Sie gilt auch für alles, was auf dem Host läuft.
    if (maint.size) { for (const h of hosts) { const c = conns.find((x) => x.id === h.conn), u = c && resting(c.id); h.maint = inMaint(h, hosts) || (u ? { until: u.until, by: c.name, conn: c.id } : undefined); } for (const p of problems) { const m = p.host && hosts.find((h) => h.id === p.host)?.maint; if (m) p.ack = { at: 0, until: m.until, maint: m.by }; else { const c = conns.find((x) => x.id === from(p.key)), u = c && restOf(c, conns, hosts); if (u) p.ack = { at: 0, until: u.until, maint: u.by }; } } }
    problems.sort((a, b) => +!!a.ack - +!!b.ack || b.sev - a.sev || a.since! - b.since!);
    return { conns, hosts, problems, muted, units };
  }
  // Archiv für die Zeitreise: alle fünf Minuten ein Bild, bei neuen oder gelösten Ausfällen sofort
  let snapAt = 0, snapK = ''; function archive(k = snapK) { if (first || (k === snapK && Date.now() - snapAt < 295_000) || Date.now() - snapAt < (wait.minute ?? 60_000) / 2) return; snapK = k; snapAt = Date.now(); store.snap(snapAt, freeze(state())); }
  let before = new Map<string, string>(), dirty = '';
  /** Merkt sich, seit wann etwas gestört ist, und schreibt das Logbuch. */
  function track() { if (stopped) return;
    for (const [k, u] of maint) if (u && u <= Date.now()) endMaint(k, 'Maintenance is over: ');
    const { problems, conns, muted } = assemble(), now = new Map(problems.map((p) => [p.key, p.text])); if (conns.some((c) => live.get(c.id)?.ok == null) && Date.now() - started < 60_000) return;
    for (const p of problems) if (!since.has(p.key)) { since.set(p.key, p.since!); if (!first && p.sev > 1) store.event(p.sev, p.text); }
    for (const [k, t] of before) if (!now.has(k) && !muted.has(k) && !/^(bk|ph|uc):/.test(k)) store.event(0, 'Resolved: ' + t);
    for (const k of since.keys()) if (!now.has(k)) since.delete(k); before = now; first = false; const j = JSON.stringify([...since]); if (j !== dirty) { dirty = j; store.set('since', j); }
    if (Date.now() - fullAt > 36e5) foresee(); archive(problems.filter((p) => p.sev === 3).map((p) => p.key).sort().join());
    // Mit einer gelöschten Verbindung verschwinden ihre Meldungen, gelöst sind sie damit nicht.
    // Dasselbe gilt für Ereignisse wie ein fehlgeschlagenes Backup, das nur aus der Liste altert.
    const lost = (k: string) => muted.has(k) || /^(bk|ph|uc):/.test(k) || (!/^(host|disk|soon|cpu|ram):/.test(k) && !conns.some((c) => c.id === Number(k.split(':')[1])));
    notify.check(problems, lost, (k) => { const src = Number(k.split(':')[1]); return conns.some((c) => c.id === src && live.get(src)?.ok !== true) && !k.startsWith('conn:'); });
    // Schlimmer geworden oder Frist vorbei: wieder melden. Kurz weg gilt noch nicht als gelöst, und ein stummer Dienst sagt nichts aus.
    let changed = false; for (const [k, a] of acks) {
      const p = problems.find((x) => x.key === k), src = Number(k.split(':')[1]);
      if (p) { if (a.gone) { delete a.gone; changed = true; } if (!holds(a, p)) { acks.delete(k); changed = true; store.event(p.sev, 'Reported again: ' + p.text); } }
      else if (conns.some((c) => c.id === src && live.get(src)?.ok !== true)) continue;
      else if (!a.gone) { a.gone = Date.now(); changed = true; } else if (Date.now() - a.gone > 5 * 60_000) { acks.delete(k); changed = true; }
    } if (changed) saveAcks();
  }
  const names = new Map<string, string>(); function saveMaint() { store.set('maint', JSON.stringify([...maint])); } function endMaint(k: string, t: string) { maint.delete(k); saveMaint(); store.event(0, t + (names.get(k) || (k.startsWith('c:') && store.conn(Number(k.slice(2)))?.name) || k)); }
  function foresee() { fullAt = Date.now(); full.clear(); for (const h of assemble().hosts) { names.set(low(h.id), h.id); if (h.disk == null) continue; const f = forecast(store.history(h.id, Date.now() - 14 * 864e5, 36e5) as any); if (f) full.set(low(h.id), f.days); } }
  function sampleAll() { const ts = Math.floor(Date.now() / 60_000) * 60_000; for (const h of assemble().hosts) if (h.online !== false && (h.cpu != null || h.ram != null || h.disk != null)) store.sample(ts, h.id, h.cpu ?? null, h.ram ?? null, h.disk ?? null); }
  const timers = [setInterval(() => probes().then(track), 30_000), setInterval(track, 15_000), setInterval(sampleAll, 60_000), setInterval(() => store.tidy(), 6 * 36e5)]; timers.forEach((t) => t.unref()); probes(); sync();

  const pub = (c: Conn) => { const l = live.get(c.id); return { id: c.id, type: c.type, name: c.name, ok: l ? l.ok : null, error: l?.error || '', at: l?.at || 0, ms: l?.ms || 0, can: c.actions && !!PLUGINS[c.type].acts, enabled: c.enabled, url: c.url.startsWith('unix:') ? '' : c.url }; };
  const look = () => ({ time: true, storm: true, boats: true, ...JSON.parse(store.get('look') || '{}') }) as { time: boolean; storm: boolean; boats: boolean };
  function state() { const a = assemble(); return { at: Date.now(), look: look(), hosts: a.hosts.map((h) => trimHost(h, viewOf(hk(h.id)))), problems: a.problems.slice(0, 80), svc: a.conns.map((c) => { const v = viewOf('c' + c.id), res = live.get(c.id)?.res || {}, seen = items(c.type, res); return { ...pub(c), maint: restOf(c, store.conns(), a.hosts), ...(PARTS[c.type] ? { off: v.off, range: v.range, ranges: RANGES[c.type], hidden: v.hide.filter((x) => seen.some((i) => i.id === x)).length } : {}), data: applyView(c.type, c.id, res, v).data || null }; }) }; }
  // Woraus sich bei einem Dienst oder Host wählen lässt
  function options(conn: number, host: string) {
    if (conn) { const c = store.conn(conn); if (!c || !PARTS[c.type]) throw new Error('This connection does not exist.'); return { k: 'c' + conn, title: c.name, parts: PARTS[c.type], noun: NOUN[c.type] || '', items: items(c.type, live.get(conn)?.res || {}), ranges: RANGES[c.type] || [] }; }
    const a = assemble(), h = a.hosts.find((x) => low(x.id) === low(host)); if (!h) throw new Error('This host does not exist.'); const parts = hostParts({ ...h, units: a.units.get(h.id) }), n = new Set<string>();
    return { k: hk(h.id), title: h.id, parts, noun: ({ docker: 'Containers', proxmox: 'VMs and CTs', storage: 'Disks' } as any)[h.type] || '', items: a.units.get(h.id)!.filter((u) => !n.has(u.n) && n.add(u.n)).map((u) => ({ id: u.n, n: u.n })), ranges: parts.some(([k]) => k === 'hist') ? RANGES.host : [] };
  }
  return {
    sync, restart, poll, notify, look,
    /** Grenzwerte und Wartung eines Hosts, ohne Namen die Vorgabe für alle */
    limits(host: string) { return { base: { ...BASE, ...limits.get('') }, own: host ? limits.get(hk(host)) || {} : {} }; },
    setLimits(host: string, b: any) { const v = readLimits(b), k = host ? hk(host) : ''; if (host && !assemble().hosts.some((h) => low(h.id) === low(host))) throw new Error('This host does not exist.'); if (Object.keys(v).length) limits.set(k, v); else limits.delete(k); store.set('limits', JSON.stringify([...limits])); track(); },
    maintain(host: string, conn: number, hours: number) {
      const c = conn ? store.conn(conn) : null, h = conn ? null : assemble().hosts.find((x) => low(x.id) === low(host)); if (conn ? !c : !h) throw new Error(conn ? 'This connection does not exist.' : 'This host does not exist.');
      const k = c ? 'c:' + c.id : low(h!.id), n = c ? c.name : h!.id; names.set(k, n); if (hours < 0) { if (maint.has(k)) endMaint(k, 'Maintenance ended: '); } else { maint.set(k, hours ? Date.now() + hours * 36e5 : 0); saveMaint(); store.event(0, 'Maintenance started: ' + n); } track();
    },
    /** Aussehen des Meeres, gilt für Übersicht und Wandbildschirm */
    setLook(b: any) { const v = look(); for (const k of ['time', 'storm', 'boats'] as const) if (typeof b[k] === 'boolean') v[k] = b[k]; store.set('look', JSON.stringify(v)); },
    foresee,
    view(conn: number, host: string) { const { k, ...o } = options(conn, host); return { ...o, ...viewOf(k) }; },
    async setView(conn: number, host: string, b: any) {
      const o = options(conn, host), old = viewOf(o.k), v = readView(b, old, o.parts, o.items.map((i) => i.id), o.ranges); if (v.off.length || v.hide.length || v.range) views.set(o.k, v); else views.delete(o.k); saveViews(); track();
      // Ein neuer Zeitraum braucht neue Zahlen. Dauert das länger, kommen sie mit der nächsten Abfrage nach.
      if (conn && v.range !== old.range) await Promise.race([(async () => { await live.get(conn)?.busy; await poll(conn); })(), new Promise((r) => setTimeout(r, 12_000).unref())]);
    },
    /** Umbenannt oder entfernt: Die Auswahl zieht mit um oder verschwindet. */
    moveView(from: string, to = '') { if (from.startsWith('c:') && maint.delete(from)) saveMaint(); if (!from.startsWith('c:') && low(from) !== low(to)) { const l = limits.get(hk(from)), m = maint.get(low(from)); if (l) { limits.delete(hk(from)); if (to) limits.set(hk(to), l); store.set('limits', JSON.stringify([...limits])); } if (m !== undefined) { maint.delete(low(from)); if (to) maint.set(low(to), m); saveMaint(); } } const a = from.startsWith('c:') ? 'c' + from.slice(2) : hk(from), v = views.get(a); if (!v || (to && hk(to) === a)) return; views.delete(a); if (to) views.set(hk(to), v); saveViews(); },
    stop() { stopped = true; notify.stop(); timers.forEach(clearInterval); for (const l of live.values()) clearTimeout(l.timer); },
    state,
    status: () => store.conns().map(pub),
    async test(c: Conn) { const t = Date.now(); try { await PLUGINS[c.type].poll(c, {}); return { ok: true, ms: Date.now() - t }; } catch (e) { return { ok: false, error: explain(e) }; } },
    async act(id: number, name: string, target: string) {
      const c = store.conn(id), p = c && PLUGINS[c.type]; if (!c || !p?.act || !c.enabled) throw new Error('This connection does not exist.'); if (!c.actions) throw new Error('Actions are turned off for this connection.');
      const l = live.get(id) || fresh(); let did: unknown; try { did = await p.act(c, l.mem, name, target); } catch (e) { throw new Error(explain(e)); } store.event(0, typeof did === 'string' ? did : `Action “${name}” via ${c.name}${target && target.length < 40 ? ': ' + target : ''}`); setTimeout(() => poll(id), 1200).unref();
    },
    async detail(id: number, what: string, target: string) { const c = store.conn(id), p = c && PLUGINS[c.type]; if (!c || !p?.detail || !c.enabled) throw new Error('This connection does not exist.'); try { return await p.detail(c, live.get(id)?.mem || {}, what, target); } catch (e) { throw new Error(explain(e)); } },
    /** Quittiert Probleme oder nimmt das zurück. hours 0 heißt: bis zur Lösung. */
    ack(keys: string[], hours: number, undo: boolean) {
      let n = 0; for (const p of assemble().problems) { if (!keys.includes(p.key) || p.ack?.maint || !!p.ack !== undo) continue; n++; if (undo) acks.delete(p.key); else acks.set(p.key, { at: Date.now(), sev: p.sev, until: hours ? Date.now() + hours * 36e5 : 0 }); store.event(0, (undo ? 'Acknowledgement removed: ' : 'Acknowledged: ') + p.text); }
      if (n) saveAcks(); return n;
    },
    async scan() { await Promise.all([probes(), ...[...live.keys()].map(poll)]); track(); }
  };
}
export type Engine = ReturnType<typeof createEngine>;
