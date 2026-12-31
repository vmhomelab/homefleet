import net from 'node:net';
import tls from 'node:tls';
import { randomBytes } from 'node:crypto';
import { day, type Notes } from './notes.ts';
import type { Conn, Host, Problem } from './types.ts';
import type { Store } from './store.ts';

/** Etwas, das abläuft. Ohne addr und auto gilt der von Hand eingetragene Tag. */
export type Item = { id: string; kind: 'cert' | 'domain' | 'other'; n: string; auto: boolean; at: string };
export type Due = { key: string; kind: 'cert' | 'domain' | 'warranty' | 'key' | 'other'; n: string; days: number | null; at: string; src: string; host?: string; own?: string; error?: string; checked?: number };
type Seen = { at: string; t: number; error: string };
export const WARN = { cert: 14, domain: 30, warranty: 30, other: 30 }, H = 36e5;
const clip = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/[\x00-\x1f]/g, ' ').trim().slice(0, n) : ''), iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const HOST = /^(?=.{1,253}$)[a-z0-9_](?:[a-z0-9_-]*[a-z0-9])?(?:\.[a-z0-9_](?:[a-z0-9_-]*[a-z0-9])?)*$/i;
export const split = (a: string) => { const m = /^(?:https:\/\/)?(\[[\da-f:.]+\]|[^:/\s]+)(?::(\d{1,5}))?\/?$/i.exec(a), h = m?.[1].replace(/^\[|\]$/g, '') || '', p = Number(m?.[2] || 443); return m && (net.isIP(h) || HOST.test(h)) && p > 0 && p < 65536 ? { h, p } : null; };

/** Ablauftag des Zertifikats, das eine Adresse vorzeigt. Gültig muss es nicht sein, gelesen wird nur das Datum. */
export const certOf = (addr: string) => new Promise<string>((ok, no) => {
  const a = split(addr); if (!a) return no(new Error('Please check the address.'));
  const s = tls.connect({ host: a.h, port: a.p, ...(net.isIP(a.h) ? {} : { servername: a.h }), rejectUnauthorized: false, timeout: 10_000 }), end = (e?: Error, t = '') => { s.destroy(); e ? no(e) : ok(t); };
  s.on('secureConnect', () => { const t = Date.parse(s.getPeerCertificate()?.valid_to || ''); Number.isNaN(t) ? end(new Error('The address shows no certificate.')) : end(undefined, iso(t)); }); s.on('timeout', () => end(new Error('No response from this address.'))); s.on('error', (e: any) => end(new Error(e.code === 'ENOTFOUND' || e.code === 'EAI_AGAIN' ? 'The name cannot be resolved.' : e.code === 'ECONNREFUSED' ? 'Connection refused. Is the port correct?' : 'No encrypted connection to this address.')));
});
/** Ablauftag einer Domain. Die Liste der zuständigen Stellen kommt von der IANA, gefragt wird die Registrierungsstelle selbst. */
export async function domainOf(name: string, boot = 'https://data.iana.org/rdap/dns.json'): Promise<string> {
  const get = async (u: string) => { let r: Response; try { r = await fetch(u, { headers: { accept: 'application/rdap+json, application/json' }, signal: AbortSignal.timeout(15_000) }); } catch { throw new Error('The registry cannot be reached.'); } if (r.status === 404) throw new Error('The registry does not know this domain. Please enter it without a subdomain.'); if (!r.ok) throw new Error(`The registry reports an error (HTTP ${r.status}).`); return (await r.json()) as any; };
  const end = name.split('.').pop()!.toLowerCase(), base = ((await get(boot)).services as [string[], string[]][]).find(([t]) => t.includes(end))?.[1], url = base?.find((u) => u.startsWith('https:')) || (boot.startsWith('http:') ? base?.[0] : undefined), none = `The registry of .${end} does not publish end dates. Please enter the date yourself.`; if (!url) throw new Error(none);
  const t = Date.parse((await get(url.replace(/\/?$/, '/') + 'domain/' + encodeURIComponent(name.toLowerCase()))).events?.find((e: any) => e.eventAction === 'expiration')?.eventDate || ''); if (Number.isNaN(t)) throw new Error(none); return iso(t);
}

export function createDates(store: Store, notes: Notes, today: () => string, boot?: string) {
  const saved = JSON.parse(store.get('dates') || '{}'); let warn = { ...WARN, ...saved.warn }, items: Item[] = saved.items || [], stopped = false; const seen = new Map<string, Seen>(JSON.parse(store.get('datesSeen') || '[]')), busy = new Set<string>();
  const keep = () => store.set('dates', JSON.stringify({ warn, items })), left = (at: string) => Math.round((Date.parse(at) - Date.parse(today())) / 864e5);
  async function look(i: Item) {
    if (busy.has(i.id)) return; busy.add(i.id); const old = seen.get(i.id); let at = '', error = ''; try { at = i.kind === 'cert' ? await certOf(i.n) : await domainOf(i.n, boot); } catch (e: any) { error = e.message; }
    busy.delete(i.id); const now = items.find((x) => x.id === i.id); if (stopped || !now?.auto || now.n !== i.n) return; seen.set(i.id, { at: at || old?.at || '', t: Date.now(), error }); store.set('datesSeen', JSON.stringify([...seen]));
  }
  // Zertifikate zweimal am Tag, Domains alle drei Tage. Nach einem Fehler bald noch einmal.
  const stale = (i: Item) => { const s = seen.get(i.id); return !s || Date.now() - s.t > (s.error ? H : i.kind === 'cert' ? 12 * H : 72 * H); };
  const check = () => Promise.all(items.filter((i) => i.auto && stale(i)).slice(0, 10).map(look));
  return {
    check, warn: () => warn,
    setWarn(b: any) { const w: any = { ...warn }; for (const k of Object.keys(WARN)) if (b?.[k] !== undefined) { const n = Math.round(Number(b[k])); if (!(n >= 0 && n <= 365)) throw new Error('Please enter 0 to 365 days.'); w[k] = n; } warn = w; keep(); },
    async save(b: any) {
      const old = items.find((x) => x.id === b.id); if (b.id && !old) throw new Error('This entry does not exist.'); const kind = old?.kind || (['cert', 'domain', 'other'].includes(b.kind) ? b.kind : 'other') as Item['kind'], auto = kind === 'cert' || (kind === 'domain' && !!b.auto), n = clip(b.n, 253); if (!n) throw new Error('Please enter a name.');
      if (kind === 'cert' && !split(n)) throw new Error('Please enter a name or IP, with a port if it is not 443.'); if (kind === 'domain' && (!HOST.test(n) || !n.includes('.'))) throw new Error('Please enter a domain, e.g. example.com'); const at = auto ? '' : day(b.at); if (!auto && !at) throw new Error('Please enter the date.');
      if (items.some((x) => x.id !== old?.id && x.kind === kind && x.n.toLowerCase() === n.toLowerCase())) throw new Error('This entry already exists.'); if (!old && items.length >= 200) throw new Error('There are already 200 entries.');
      const i: Item = { id: old?.id || randomBytes(6).toString('hex'), kind, n, auto, at }; if (old && old.n !== n) seen.delete(i.id); items = old ? items.map((x) => (x.id === i.id ? i : x)) : [...items, i]; keep(); if (auto) { seen.delete(i.id); await look(i); } return i.id;
    },
    drop(id: string) { items = items.filter((x) => x.id !== id); seen.delete(id); keep(); store.set('datesSeen', JSON.stringify([...seen])); },
    /** Alles mit einem Ablauftag: eigene Einträge, Garantien und was die Dienste melden */
    list(hosts: Host[], conns: Conn[], data: (id: number) => any): Due[] {
      const out: Due[] = items.map((i) => { const s = i.auto ? seen.get(i.id) : undefined, at = i.auto ? s?.at || '' : i.at; return { key: `exp:${i.kind}:${i.id}`, kind: i.kind, n: i.n, at, days: at ? left(at) : null, src: i.auto ? (i.kind === 'cert' ? 'Checked by Homefleet' : 'From the registry') : 'Entered by hand', own: i.id, error: s?.error || undefined, checked: s?.t }; });
      for (const h of hosts) { const n = notes.all.get(h.id.toLowerCase()); if (n?.warranty) out.push({ key: `exp:warranty:${h.id}`, kind: 'warranty', n: h.id, at: n.warranty, days: left(n.warranty), src: n.shop || 'Logbook', host: h.id }); }
      const auto = (key: string, kind: Due['kind'], n: string, d: unknown, src: string) => { if (typeof d !== 'number' || !Number.isFinite(d)) return; const x = Math.floor(d); out.push({ key, kind, n, days: x, at: iso(Date.parse(today()) + x * 864e5), src }); };
      for (const c of conns) { const d = data(c.id); if (!d) continue; if (c.type === 'npm') for (const x of d.certs || []) auto(`px:${c.id}:cert:${x.id}`, 'cert', x.n, x.days, c.name); if (c.type === 'kuma') for (const x of d.monitors || []) auto(`uc:${c.id}:${x.id}`, 'cert', x.n, x.cert, c.name); if (c.type === 'tailscale') for (const x of d.peers || []) auto(`vp:${c.id}:${x.id}`, 'key', x.n, x.exp, c.name); }
      return out.sort((a, b) => (a.days ?? 1e6) - (b.days ?? 1e6) || a.n.localeCompare(b.n));
    },
    /** Meldungen dazu. Für Zertifikate aus Diensten gilt damit die eigene Frist statt der des Dienstes. */
    apply(list: Due[], problems: Problem[]) {
      for (const d of list) {
        if (d.kind === 'key') continue; const i = problems.findIndex((p) => p.key === d.key), src = i >= 0 ? problems[i].src : 'Homefleet', lim = warn[d.kind]; if (i >= 0) problems.splice(i, 1); if (d.days === null || !lim || d.days > lim) continue;
        if (d.kind === 'warranty' && d.days < 0) continue; const when = d.days < 0 ? 'has expired' : d.days ? `expires in ${d.days} day${d.days === 1 ? '' : 's'}` : 'expires today';
        problems.push({ key: d.key, sev: d.kind === 'cert' && d.days < 0 ? 3 : 2, src, ...(d.host ? { host: d.host } : {}), text: d.kind === 'cert' ? `The certificate for ${d.n} ${when}` : d.kind === 'domain' ? `The domain ${d.n} ${when}` : d.kind === 'warranty' ? `The warranty of ${d.n} ${d.days ? when.replace('expires', 'ends') : 'ends today'}` : `${d.n} ${when}` });
      }
    },
    stop() { stopped = true; }
  };
}
