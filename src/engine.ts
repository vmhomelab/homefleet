import net from 'node:net';
import { explain } from './http.ts';
import { PLUGINS } from './plugins/index.ts';
import type { Conn, Host, Metric, Problem, Result, Unit } from './types.ts';
import type { Store } from './store.ts';
import { applyView, EMPTY, hideUnits, hostParts, items, NOUN, PARTS, RANGES, readView, trimHost, type View } from './views.ts';

type Live = { mem: Record<string, any>; res: Result; ok: boolean | null; error: string; at: number; ms: number; fails: number; timer?: NodeJS.Timeout; busy?: Promise<void>; again?: boolean; gone?: boolean };
const low = (s: string) => s.trim().toLowerCase(), short = (s: string) => low(s).split('.')[0];

/** Fragt alle Dienste reihum ab und fügt die Antworten zu einem Gesamtbild zusammen. */
export function createEngine(store: Store) {
  const live = new Map<number, Live>(), checks = new Map<string, { ok: boolean; at: number; fails: number }>(), since = new Map<string, number>(JSON.parse(store.get('since') || '[]')), started = Date.now();
  // Quittierungen gelten bis zur Lösung (until 0) oder bis zu einem Zeitpunkt. gone merkt sich, seit wann das Problem weg ist.
  type Ack = { at: number; sev: number; until: number; gone?: number };
  const acks = new Map<string, Ack>(JSON.parse(store.get('acks') || '[]')), saveAcks = () => store.set('acks', JSON.stringify([...acks])), holds = (a: Ack, p: Problem) => p.sev <= a.sev && (!a.until || a.until > Date.now());
  // Was von Diensten (c1) und Hosts (h:name) zu sehen ist
  const views = new Map<string, View>(JSON.parse(store.get('views') || '[]')), saveViews = () => store.set('views', JSON.stringify([...views])), viewOf = (k: string) => views.get(k) || EMPTY, hk = (id: string) => 'h:' + low(id);
  let stopped = false, first = true;
  const fresh = (): Live => ({ mem: {}, res: {}, ok: null, error: '', at: 0, ms: 0, fails: 0 });

  function poll(id: number): Promise<void> { const l = live.get(id); if (!l) return Promise.resolve(); return l.busy || (l.busy = ask(id, l).finally(() => { l.busy = undefined; })); }
  async function ask(id: number, l: Live) {
    const c = store.conn(id); if (!c || !c.enabled) return; clearTimeout(l.timer); c.range = viewOf('c' + id).range; const t = Date.now();
    try { l.res = await PLUGINS[c.type].poll(c, l.mem); l.ok = true; l.error = ''; l.fails = 0; l.at = Date.now(); } catch (e) { l.fails++; l.error = explain(e); if (l.fails > 1 || !l.at) l.ok = false; }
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
  async function probes() { const l = store.hosts().filter((h) => h.check); await Promise.all(l.map(async (h) => { const ok = await probe(h.check), p = checks.get(h.id) || { ok: true, at: 0, fails: 0 }; p.fails = ok ? 0 : p.fails + 1; p.ok = ok || (p.fails < 2 && p.at > 0 && p.ok); p.at = Date.now(); checks.set(h.id, p); })); for (const k of checks.keys()) if (!l.some((h) => h.id === k)) checks.delete(k); }

  function assemble() {
    const conns = store.conns().filter((c) => c.enabled), hosts: Host[] = [], problems: Problem[] = [], muted = new Set<string>(), metric = new Map<string, Metric>(), ups = new Map<string, { n: number; sec: number }>();
    const add = (h: Host) => { const o = hosts.find((x) => low(x.id) === low(h.id)); if (!o) hosts.push({ ...h }); else if (h.units && !o.units?.length) Object.assign(o, { units: h.units, conn: h.conn, can: h.can, online: h.online }); };
    for (const c of conns) {
      const l = live.get(c.id), raw = l?.res || {}, r = applyView(c.type, c.id, raw, viewOf('c' + c.id)); if (r.problems !== raw.problems) for (const p of raw.problems || []) if (!r.problems?.includes(p)) muted.add(p.key); if (r.hosts !== raw.hosts) for (const h of raw.hosts || []) if (!r.hosts?.includes(h)) muted.add('host:' + h.id); for (const h of r.hosts || []) add(l!.ok === false ? { ...h, online: false } : h);
      if (c.type === 'docker' && !r.hosts) add({ id: c.name, type: 'docker', conn: c.id, online: l?.ok === false ? false : null, units: [], info: 'Docker' });
      if (l?.ok !== false) for (const p of r.problems || []) problems.push(p);
      if (l?.ok !== false) for (const [k, m] of Object.entries(r.metrics || {})) metric.set(low(k), { ...metric.get(low(k)), ...Object.fromEntries(Object.entries(m).filter(([, v]) => v !== undefined)) });
      for (const [k, v] of Object.entries(r.ups || {})) ups.set(low(k), v);
      if (l?.ok === false) problems.push({ key: `conn:${c.id}`, sev: c.type === 'docker' || c.type === 'proxmox' ? 3 : 2, host: c.type === 'docker' ? c.name : undefined, src: PLUGINS[c.type].name, text: `${c.name}: ${l.error}` });
    }
    for (const o of store.hosts()) { const p = checks.get(o.id); add({ id: o.id, type: o.type as Host['type'], kind: o.kind || undefined, online: o.check ? (p ? p.ok : null) : null, own: true, on: o.on, info: '' }); const h = hosts.find((x) => low(x.id) === low(o.id))!; h.own = true; h.on ||= o.on; if (o.kind) h.kind = o.kind; }
    const pi = conns.find((c) => c.type === 'pihole'); if (pi && !hosts.some((h) => h.kind === 'pi') && !hosts.some((h) => h.units?.some((u) => /pi-?hole/i.test(u.n)))) add({ id: pi.name, type: 'device', kind: 'pi', conn: pi.id, online: live.get(pi.id)?.ok ?? null, info: 'DNS filters' });
    // Antwortet der Host selbst, fehlt nur der Kontakt zum Beszel-Agenten.
    for (const p of problems) if (p.key.startsWith('bz:') && p.sev === 3 && hosts.some((h) => h.online && (low(h.id) === low(p.host || '') || short(h.id) === short(p.host || '')))) { p.sev = 2; p.text = `Beszel has no contact with ${p.host}`; }
    for (const h of hosts) {
      const m = metric.get(low(h.id)) || [...metric].find(([k]) => short(k) === short(h.id))?.[1], u = ups.get(low(h.id)) || [...ups].find(([k]) => short(k) === short(h.id))?.[1];
      if (m) { h.cpu = m.cpu ?? h.cpu; h.ram = m.ram ?? h.ram; h.disk = m.disk ?? h.disk; if (h.online === null && m.online !== undefined) h.online = m.online; if (!h.units?.length && h.type === 'docker' && m.units) h.units = m.units; if (!h.units?.length && h.type === 'storage' && m.disks) h.units = m.disks; }
      if (u) { h.ups = u.n; h.sec = u.sec; }
      if (h.type === 'docker') { const rig = hosts.find((x) => x.type === 'proxmox' && x.units?.some((q) => low(q.n) === low(h.id))); if (rig) { h.on = rig.id; const vm = rig.units!.find((q) => low(q.n) === low(h.id))!; if (!m) { h.cpu = vm.cpu ?? h.cpu; h.ram = vm.ram ?? h.ram; } } }
      if (h.online === false && !problems.some((p) => p.sev === 3 && p.host && low(p.host) === low(h.id))) problems.push({ key: 'host:' + h.id, sev: 3, host: h.id, src: h.own ? 'Homefleet' : PLUGINS[store.conn(h.conn || 0)?.type || '']?.name || 'Homefleet', text: h.id + ' is offline' });
      if (h.online !== false && (h.disk ?? 0) >= 90) problems.push({ key: 'disk:' + h.id, sev: 2, host: h.id, src: 'Homefleet', text: `Storage ${Math.round(h.disk!)}% full` });
    }
    const units = new Map(hosts.map((h) => [h.id, h.units || []])); for (const h of hosts) { const { out, n } = hideUnits(h, problems, viewOf(hk(h.id))); if (n) h.hidden = n; for (const p of out) { muted.add(p.key); problems.splice(problems.indexOf(p), 1); } }
    for (const p of problems) { p.since ??= since.get(p.key) ?? Date.now(); if (p.host) { const h = hosts.find((x) => low(x.id) === low(p.host!) || short(x.id) === short(p.host!)); if (h) p.host = h.id; } }
    for (const p of problems) { const a = acks.get(p.key); p.ack = a && holds(a, p) ? { at: a.at, until: a.until } : undefined; }
    problems.sort((a, b) => +!!a.ack - +!!b.ack || b.sev - a.sev || a.since! - b.since!);
    return { conns, hosts, problems, muted, units };
  }
  let before = new Map<string, string>(), dirty = '';
  /** Merkt sich, seit wann etwas gestört ist, und schreibt das Logbuch. */
  function track() {
    const { problems, conns, muted } = assemble(), now = new Map(problems.map((p) => [p.key, p.text])); if (conns.some((c) => live.get(c.id)?.ok == null) && Date.now() - started < 60_000) return;
    for (const p of problems) if (!since.has(p.key)) { since.set(p.key, p.since!); if (!first && p.sev > 1) store.event(p.sev, p.text); }
    for (const [k, t] of before) if (!now.has(k) && !muted.has(k) && !/^(bk|ph|uc):/.test(k)) store.event(0, 'Resolved: ' + t);
    for (const k of since.keys()) if (!now.has(k)) since.delete(k); before = now; first = false; const j = JSON.stringify([...since]); if (j !== dirty) { dirty = j; store.set('since', j); }
    // Schlimmer geworden oder Frist vorbei: wieder melden. Kurz weg gilt noch nicht als gelöst, und ein stummer Dienst sagt nichts aus.
    let changed = false; for (const [k, a] of acks) {
      const p = problems.find((x) => x.key === k), src = Number(k.split(':')[1]);
      if (p) { if (a.gone) { delete a.gone; changed = true; } if (!holds(a, p)) { acks.delete(k); changed = true; store.event(p.sev, 'Reported again: ' + p.text); } }
      else if (conns.some((c) => c.id === src && live.get(src)?.ok !== true)) continue;
      else if (!a.gone) { a.gone = Date.now(); changed = true; } else if (Date.now() - a.gone > 5 * 60_000) { acks.delete(k); changed = true; }
    } if (changed) saveAcks();
  }
  function sampleAll() { const ts = Math.floor(Date.now() / 60_000) * 60_000; for (const h of assemble().hosts) if (h.online !== false && (h.cpu != null || h.ram != null || h.disk != null)) store.sample(ts, h.id, h.cpu ?? null, h.ram ?? null, h.disk ?? null); }
  const timers = [setInterval(() => probes().then(track), 30_000), setInterval(sampleAll, 60_000), setInterval(() => store.tidy(), 6 * 36e5)]; timers.forEach((t) => t.unref()); probes(); sync();

  const pub = (c: Conn) => { const l = live.get(c.id); return { id: c.id, type: c.type, name: c.name, ok: l ? l.ok : null, error: l?.error || '', at: l?.at || 0, ms: l?.ms || 0, can: c.actions && !!PLUGINS[c.type].acts, enabled: c.enabled, url: c.url.startsWith('unix:') ? '' : c.url }; };
  // Woraus sich bei einem Dienst oder Host wählen lässt
  function options(conn: number, host: string) {
    if (conn) { const c = store.conn(conn); if (!c || !PARTS[c.type]) throw new Error('This connection does not exist.'); return { k: 'c' + conn, title: c.name, parts: PARTS[c.type], noun: NOUN[c.type] || '', items: items(c.type, live.get(conn)?.res || {}), ranges: RANGES[c.type] || [] }; }
    const a = assemble(), h = a.hosts.find((x) => low(x.id) === low(host)); if (!h) throw new Error('This host does not exist.'); const parts = hostParts({ ...h, units: a.units.get(h.id) }), n = new Set<string>();
    return { k: hk(h.id), title: h.id, parts, noun: ({ docker: 'Containers', proxmox: 'VMs and CTs', storage: 'Disks' } as any)[h.type] || '', items: a.units.get(h.id)!.filter((u) => !n.has(u.n) && n.add(u.n)).map((u) => ({ id: u.n, n: u.n })), ranges: parts.some(([k]) => k === 'hist') ? RANGES.host : [] };
  }
  return {
    sync, restart, poll,
    view(conn: number, host: string) { const { k, ...o } = options(conn, host); return { ...o, ...viewOf(k) }; },
    async setView(conn: number, host: string, b: any) {
      const o = options(conn, host), old = viewOf(o.k), v = readView(b, old, o.parts, o.items.map((i) => i.id), o.ranges); if (v.off.length || v.hide.length || v.range) views.set(o.k, v); else views.delete(o.k); saveViews(); track();
      // Ein neuer Zeitraum braucht neue Zahlen. Dauert das länger, kommen sie mit der nächsten Abfrage nach.
      if (conn && v.range !== old.range) await Promise.race([(async () => { await live.get(conn)?.busy; await poll(conn); })(), new Promise((r) => setTimeout(r, 12_000).unref())]);
    },
    /** Umbenannt oder entfernt: Die Auswahl zieht mit um oder verschwindet. */
    moveView(from: string, to = '') { const a = from.startsWith('c:') ? 'c' + from.slice(2) : hk(from), v = views.get(a); if (!v || (to && hk(to) === a)) return; views.delete(a); if (to) views.set(hk(to), v); saveViews(); },
    stop() { stopped = true; timers.forEach(clearInterval); for (const l of live.values()) clearTimeout(l.timer); },
    state() { const a = assemble(); return { at: Date.now(), hosts: a.hosts.map((h) => trimHost(h, viewOf(hk(h.id)))), problems: a.problems.slice(0, 80), svc: a.conns.map((c) => { const v = viewOf('c' + c.id), res = live.get(c.id)?.res || {}, seen = items(c.type, res); return { ...pub(c), ...(PARTS[c.type] ? { off: v.off, range: v.range, ranges: RANGES[c.type], hidden: v.hide.filter((x) => seen.some((i) => i.id === x)).length } : {}), data: applyView(c.type, c.id, res, v).data || null }; }) }; },
    status: () => store.conns().map(pub),
    async test(c: Conn) { const t = Date.now(); try { await PLUGINS[c.type].poll(c, {}); return { ok: true, ms: Date.now() - t }; } catch (e) { return { ok: false, error: explain(e) }; } },
    async act(id: number, name: string, target: string) {
      const c = store.conn(id), p = c && PLUGINS[c.type]; if (!c || !p?.act || !c.enabled) throw new Error('This connection does not exist.'); if (!c.actions) throw new Error('Actions are turned off for this connection.');
      const l = live.get(id) || fresh(); try { await p.act(c, l.mem, name, target); } catch (e) { throw new Error(explain(e)); } store.event(0, `Action “${name}” via ${c.name}${target && target.length < 40 ? ': ' + target : ''}`); setTimeout(() => poll(id), 1200).unref();
    },
    async detail(id: number, what: string, target: string) { const c = store.conn(id), p = c && PLUGINS[c.type]; if (!c || !p?.detail || !c.enabled) throw new Error('This connection does not exist.'); try { return await p.detail(c, live.get(id)?.mem || {}, what, target); } catch (e) { throw new Error(explain(e)); } },
    /** Quittiert Probleme oder nimmt das zurück. hours 0 heißt: bis zur Lösung. */
    ack(keys: string[], hours: number, undo: boolean) {
      let n = 0; for (const p of assemble().problems) { if (!keys.includes(p.key) || !!p.ack !== undo) continue; n++; if (undo) acks.delete(p.key); else acks.set(p.key, { at: Date.now(), sev: p.sev, until: hours ? Date.now() + hours * 36e5 : 0 }); store.event(0, (undo ? 'Acknowledgement removed: ' : 'Acknowledged: ') + p.text); }
      if (n) saveAcks(); return n;
    },
    async scan() { await Promise.all([probes(), ...[...live.keys()].map(poll)]); track(); }
  };
}
export type Engine = ReturnType<typeof createEngine>;
