import { randomBytes } from 'node:crypto';
import type { Conn, Host, Unit } from './types.ts';
import type { Store } from './store.ts';

/** Auslöser und Aktion einer Regel. Container stehen mit Namen da, weil sich ihre Kennung bei jedem Update ändert. */
export type When = { t: 'unit'; host: string; unit: string } | { t: 'host'; host: string } | { t: 'svc'; conn: number } | { t: 'mon'; conn: number; id: string } | { t: 'ups'; conn: number; id: string };
export type Do = { t: 'unit'; host: string; unit: string; act: 'start' | 'stop' | 'restart' } | { t: 'node'; conn: number; node: string } | { t: 'ha'; conn: number; id: string } | { t: 'poe'; conn: number; id: string };
export type Rule = { id: string; name: string; on: boolean; when: When; st: 'bad' | 'stop' | 'any'; below: number; mins: number; do: Do; max: number; tell: boolean };
export type Facts = { hosts: Host[]; conns: Conn[]; units: Map<string, Unit[]>; ok: (id: number) => boolean | null; data: (id: number) => any; rest: (id: number) => boolean };
type Pick<T> = { v: T; n: string; g: string };
const low = (t: string) => t.toLowerCase(), clip = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/[\x00-\x1f]/g, ' ').trim().slice(0, n) : ''), H = 36e5;
/** Über alle Regeln zusammen, falls sich Regeln gegenseitig anstoßen */
export const ALL = 20;
const DID = { start: 'start', stop: 'stop', restart: 'restart' }, ACT = { start: 'Start', stop: 'Stop', restart: 'Restart' };

export function createRules(store: Store, run: (conn: number, name: string, target: string, log: string) => Promise<void>, say: (sev: number, title: string, text: string) => void, minute = 60_000) {
  let rules: Rule[] = JSON.parse(store.get('rules') || '[]'); const runs = new Map<string, number[]>(JSON.parse(store.get('ruleRuns') || '[]')), since = new Map<string, number>(), fired = new Set<string>(), capped = new Map<string, number>(), byHand = new Map<string, { t: number; down: boolean }>(), busy = new Set<string>();
  const keep = () => store.set('rules', JSON.stringify(rules)), saveRuns = () => store.set('ruleRuns', JSON.stringify([...runs])), recent = (id: string) => (runs.get(id) || []).filter((t) => Date.now() - t < H);
  const hostOf = (f: Facts, n: string) => f.hosts.find((h) => low(h.id) === low(n)), only = (l: Unit[] | undefined, n: string) => { const x = (l || []).filter((u) => u.n === n && u.k !== 'disk'); return x.length === 1 ? x[0] : undefined; };

  /** true = Bedingung erfüllt, false = nicht, null = gerade nicht zu sagen. Dann zählt die Zeit neu. */
  function holds(r: Rule, f: Facts): boolean | null {
    const w = r.when;
    if (w.t === 'unit') { const h = hostOf(f, w.host); if (!h || h.maint || h.asleep || !h.conn || f.ok(h.conn) !== true) return null; const u = only(f.units.get(h.id), w.unit); if (!u) return null; const k = low(h.id + '/' + u.n); const o = byHand.get(k); if (o && u.st === 'stop') { o.down = true; return false; } if (o && (o.down || Date.now() - o.t > 2 * 60_000)) byHand.delete(k); else if (o) return null; return r.st === 'stop' ? u.st === 'stop' : r.st === 'bad' ? !!u.bad : u.st === 'stop' || !!u.bad; }
    if (w.t === 'host') { const h = hostOf(f, w.host); return !h || h.maint || h.asleep || h.online === null ? null : h.online === false; }
    if (!f.conns.some((c) => c.id === w.conn) || f.rest(w.conn)) return null; const ok = f.ok(w.conn); if (w.t === 'svc') return ok === null ? null : !ok; if (ok !== true) return null; const d = f.data(w.conn);
    if (w.t === 'mon') { const m = d?.monitors?.find((x: any) => String(x.id) === w.id); return !m ? null : m.st === 0; }
    const l = (d?.upses || []).filter((u: any) => !w.id || u.id === w.id); if (!l.length || l.every((u: any) => u.st === 'lost')) return null; return l.some((u: any) => u.st === 'battery' && (!r.below || (u.charge != null && u.charge <= r.below)));
  }
  /** Was die Regel jetzt auslösen würde. Fehlt die Freigabe, steht der Grund im Fehler. */
  function aim(d: Do, f: Facts): { conn: number; name: string; target: string; what: string } {
    const need = (id: number | undefined) => { const c = f.conns.find((x) => x.id === id); if (!c) throw new Error('The connection for this action no longer exists or is disabled.'); if (!c.actions) throw new Error(`Actions are not allowed for ${c.name}.`); return c; };
    if (d.t === 'unit') { const h = hostOf(f, d.host); if (!h) throw new Error(`${d.host} is not known at the moment.`); const c = need(h.conn), u = only(f.units.get(h.id), d.unit); if (!u?.id || !['docker', 'proxmox'].includes(c.type)) throw new Error(`${d.unit} was not found on ${h.id}.`); return { conn: c.id, name: d.act, target: u.id, what: `${DID[d.act]} ${u.n} on ${h.id}` }; }
    const c = need(d.conn); if (d.t === 'node') { if (c.type !== 'proxmox' || !f.hosts.some((h) => h.conn === c.id && h.id === d.node)) throw new Error(`${d.node} is not known at the moment.`); return { conn: c.id, name: 'shutdown', target: 'node/' + d.node, what: `shut down ${d.node}` }; }
    if (d.t === 'ha') { const x = f.data(c.id)?.acts?.find((q: any) => q.id === d.id); if (!x) throw new Error(`${d.id} was not found in ${c.name}.`); return { conn: c.id, name: 'run', target: d.id, what: `run ${x.n}` }; }
    const [dev, port] = d.id.split('/'), x = f.data(c.id)?.devices?.find((q: any) => q.id === dev); if (!x?.ports?.some((p: any) => String(p.i) === port && p.poe)) throw new Error('This port was not found.'); return { conn: c.id, name: 'power', target: d.id, what: `restart power on port ${port} of ${x.n}` };
  }
  const tag = (c: Conn) => c.name, why = (r: Rule, f: Facts) => { const w = r.when, c = 'conn' in w ? f.conns.find((x) => x.id === w.conn) : undefined, m = r.mins ? ` for ${r.mins} minute${r.mins === 1 ? '' : 's'}` : ''; return w.t === 'unit' ? `${w.unit} ${r.st === 'stop' ? 'has been stopped' : r.st === 'bad' ? 'has not been healthy' : 'has not been running properly'}${m}` : w.t === 'host' ? `${w.host} has been offline${m}` : w.t === 'svc' ? `${c?.name} has not responded${m}` : w.t === 'mon' ? `${f.data(w.conn)?.monitors?.find((x: any) => String(x.id) === w.id)?.n || 'the monitor'} has not been reachable${m}` : `power has been out${m}${r.below ? `, battery at ${r.below}% or less` : ''}`; };
  function options(f: Facts) {
    const when: Pick<When>[] = [], act: Pick<Do>[] = [], uniq = (h: Host) => (f.units.get(h.id) || []).filter((u, _i, l) => u.k !== 'disk' && l.filter((x) => x.n === u.n).length === 1);
    for (const h of f.hosts) if (h.conn && ['docker', 'proxmox'].includes(f.conns.find((c) => c.id === h.conn)?.type || '')) for (const u of uniq(h)) when.push({ v: { t: 'unit', host: h.id, unit: u.n }, n: u.n, g: (h.type === 'docker' ? 'Container on ' : 'VM or CT on ') + h.id });
    for (const c of f.conns) { if (c.type === 'kuma') for (const m of f.data(c.id)?.monitors || []) when.push({ v: { t: 'mon', conn: c.id, id: String(m.id) }, n: m.n, g: 'Monitor in ' + tag(c) }); if (c.type === 'nut') { const l = f.data(c.id)?.upses || []; for (const u of l) when.push({ v: { t: 'ups', conn: c.id, id: u.id }, n: l.length > 1 || f.conns.filter((x) => x.type === 'nut').length > 1 ? `Power failure at ${u.n}` : 'Power failure', g: 'Power' }); } }
    for (const h of f.hosts) when.push({ v: { t: 'host', host: h.id }, n: h.id + ' is offline', g: 'Host' }); for (const c of f.conns) if (!['docker', 'ollama', 'openai'].includes(c.type)) when.push({ v: { t: 'svc', conn: c.id }, n: c.name + ' does not respond', g: 'Service' });
    for (const a of ['restart', 'start', 'stop'] as const) for (const h of f.hosts) { const c = f.conns.find((x) => x.id === h.conn); if (c?.actions && ['docker', 'proxmox'].includes(c.type)) for (const u of uniq(h)) if (u.id) act.push({ v: { t: 'unit', host: h.id, unit: u.n, act: a }, n: `${ACT[a]} ${u.n}`, g: `${ACT[a]} on ${h.id}` }); }
    for (const c of f.conns) { if (!c.actions) continue; if (c.type === 'proxmox') for (const h of f.hosts) if (h.conn === c.id && h.type === 'proxmox') act.push({ v: { t: 'node', conn: c.id, node: h.id }, n: `Shut down ${h.id} with everything on it`, g: 'Shut down a Proxmox node' }); if (c.type === 'homeassistant') for (const x of f.data(c.id)?.acts || []) act.push({ v: { t: 'ha', conn: c.id, id: x.id }, n: x.n, g: 'Run in ' + tag(c) }); if (c.type === 'unifi') for (const d of f.data(c.id)?.devices || []) for (const p of d.ports || []) if (p.poe) act.push({ v: { t: 'poe', conn: c.id, id: `${d.id}/${p.i}` }, n: `Restart power on port ${p.i}`, g: 'PoE on ' + d.n }); }
    return { when, act };
  }
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b), forget = (id: string) => { since.delete(id); fired.delete(id); capped.delete(id); };
  async function go(r: Rule, f: Facts) {
    const now = Date.now(), all = [...runs.values()].flat().filter((t) => now - t < H).length, l = recent(r.id);
    if (l.length >= r.max || all >= ALL) { if (!capped.has(r.id)) { capped.set(r.id, now); store.event(2, `Reaction “${r.name}” is paused: ${l.length >= r.max ? `limit of ${r.max} per hour reached` : `limit of ${ALL} per hour for all reactions reached`}`); if (r.tell) say(2, `Reaction “${r.name}” is paused`, `It has reached its limit per hour, and the cause is still there: ${why(r, f)}.`); } return; }
    capped.delete(r.id); runs.set(r.id, [...l, now]); saveRuns(); fired.add(r.id); since.set(r.id, now); busy.add(r.id); const reason = why(r, f);
    try { const a = aim(r.do, f); await run(a.conn, a.name, a.target, `Reaction “${r.name}”: ${a.what}, because ${reason}`); if (r.tell) say(1, `Reaction “${r.name}”`, `Homefleet did this: ${a.what}.\nReason: ${reason}.`); }
    catch (e: any) { if (r.when.t === 'ups') fired.delete(r.id); store.event(2, `Reaction “${r.name}” failed: ${e.message}`); if (r.tell) say(2, `Reaction “${r.name}” failed`, `${e.message}\nReason for the attempt: ${reason}.`); } finally { busy.delete(r.id); }
  }
  return {
    check(f: Facts) {
      for (const r of rules) {
        if (!r.on || busy.has(r.id)) continue; const v = holds(r, f); if (!v) { if (v === null && r.when.t === 'ups') since.delete(r.id); else forget(r.id); continue; } const at = since.get(r.id) ?? Date.now(); since.set(r.id, at);
        // Ein Stromausfall löst nur einmal aus. Sonst ginge ein Rechner, den jemand wieder einschaltet, gleich noch einmal aus.
        if (fired.has(r.id) && r.when.t === 'ups') continue; if (Date.now() - at >= (fired.has(r.id) ? Math.max(5, r.mins) : r.mins) * minute) void go(r, f);
      }
    },
    /** Selbst Gestopptes startet keine Regel wieder, bis es von Hand gestartet wurde. */
    hand(host: string, unit: string) { byHand.set(low(host + '/' + unit), { t: Date.now(), down: false }); },
    list(f: Facts) { const o = options(f); return { rules: rules.map((r) => { let error = ''; try { aim(r.do, f); } catch (e: any) { error = e.message; } const v = holds(r, f), s = since.get(r.id); return { ...r, error, now: v, since: r.on && s && v ? s : 0, last: runs.get(r.id)?.at(-1) || 0, used: recent(r.id).length, paused: capped.has(r.id) }; }), ...o }; },
    save(b: any, f: Facts) {
      const old = rules.find((r) => r.id === b.id); if (b.id && !old) throw new Error('This reaction does not exist.'); const name = clip(b.name, 60); if (!name) throw new Error('Please enter a name.'); const o = options(f), when = o.when.find((x) => same(x.v, b.when))?.v || (old && same(old.when, b.when) ? old.when : null), act = o.act.find((x) => same(x.v, b.do))?.v || (old && same(old.do, b.do) ? old.do : null);
      if (!when) throw new Error('Please choose what triggers the reaction.'); if (!act) throw new Error('Please choose an action that is allowed for its connection.'); const ups = when.t === 'ups', mins = Math.round(Number(b.mins)), max = Math.round(Number(b.max)), below = ups ? Math.round(Number(b.below) || 0) : 0;
      if (!(mins >= (ups ? 0 : 1) && mins <= 1440)) throw new Error(`Please enter ${ups ? 0 : 1} to 1440 minutes.`); if (!(max >= 1 && max <= 10)) throw new Error('Please allow 1 to 10 runs per hour.'); if (!(below >= 0 && below <= 100)) throw new Error('Please enter 0 to 100 percent.'); if (!old && rules.length >= 50) throw new Error('There are already 50 reactions.');
      if (when.t === 'unit' && act.t === 'unit' && when.host === act.host && when.unit === act.unit && act.act === 'stop' && b.st === 'stop') throw new Error('It is already stopped in this case. Please choose another action.');
      const r: Rule = { id: old?.id || randomBytes(6).toString('hex'), name, on: b.on !== false, when, st: when.t === 'unit' && ['bad', 'stop', 'any'].includes(b.st) ? b.st : 'bad', below, mins, do: act, max, tell: b.tell !== false }; rules = old ? rules.map((x) => (x.id === r.id ? r : x)) : [...rules, r]; forget(r.id); keep(); store.event(0, `Reaction ${old ? 'changed' : 'added'}: ${name}${r.on ? '' : ' (off)'}`); return r.id;
    },
    drop(id: string) { const r = rules.find((x) => x.id === id); if (!r) return; rules = rules.filter((x) => x.id !== id); forget(id); keep(); store.event(0, 'Reaction removed: ' + r.name); },
    move(from: string, to: string) { let n = 0; for (const r of rules) for (const x of [r.when, r.do] as any[]) if (x.host && low(x.host) === low(from)) { x.host = to; n++; } if (n) keep(); }
  };
}
