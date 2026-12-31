import { call, HttpError, pool } from '../http.ts';
import { lands } from '../geo.ts';
import type { Conn, Plugin, Problem } from '../types.ts';

const clip = (t: any, n = 120) => String(t ?? '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, n), num = (v: any) => Number(v) || 0, MIN = 60_000;
const NOTE = { stats: 'Traffic is missing. The token needs the permission Zone, Analytics: Read.', tunnels: 'Tunnels are missing. The token needs the permission Account, Cloudflare Tunnel: Read.' };
const SUM = 'requests cachedRequests bytes cachedBytes threats', QUERY = `query($z:string,$a:Time,$b:Time){viewer{zones(filter:{zoneTag:$z}){all:httpRequests1hGroups(limit:1,filter:{datetime_geq:$a,datetime_lt:$b}){sum{${SUM} countryMap{clientCountryName requests threats}} uniq{uniques}} hours:httpRequests1hGroups(limit:30,orderBy:[datetime_ASC],filter:{datetime_geq:$a,datetime_lt:$b}){dimensions{datetime} sum{requests cachedRequests threats}}}}}`;
/** Fehlt ein Recht, bleibt nur dieser Teil leer. Alles andere, etwa ein Ausfall, meldet die Abfrage wie gewohnt. */
const denied = (e: any) => { if (e instanceof HttpError && [400, 401, 403].includes(e.status)) return null; throw e; };

/** Liest Domains, Verkehr und Tunnel. Selten geänderte Angaben werden zwischengespeichert, damit das Kontingent der API reicht. */
export const cloudflare: Plugin = {
  type: 'cloudflare', name: 'Cloudflare', group: 'dienst', example: 'https://api.cloudflare.com', preset: 'https://api.cloudflare.com', secret: 'API token',
  hint: 'Create a custom API token in your Cloudflare profile with these read permissions: Zone, Zone: Read. Zone, Analytics: Read. Account, Cloudflare Tunnel: Read. Add Zone, DNS: Read if you configure your tunnels in a local file. Do not use the Global API Key. Homefleet asks the servers of Cloudflare for this.',
  async poll(c: Conn, mem) {
    const get = async (p: string, max = 5) => { const out: any[] = []; for (let i = 1; i <= max; i++) { const r = await call(c, `/client/v4${p}${p.includes('?') ? '&' : '?'}per_page=50&page=${i}`, { headers: { authorization: 'Bearer ' + c.secret } }), l = Array.isArray(r?.result) ? r.result : []; out.push(...l); if (l.length < 50) break; } return out; }, one = async (p: string) => (await call(c, '/client/v4' + p, { headers: { authorization: 'Bearer ' + c.secret } }))?.result;
    const keep = async <T>(k: string, ms: number, f: () => Promise<T>): Promise<T> => { const o = mem[k]; if (o && Date.now() - o.at < ms) return o.v; const v = await f(); mem[k] = { at: Date.now(), v }; return v; };
    // Einen Schlüssel mit falschem Aufbau lehnt Cloudflare mit 400 ab.
    const Z = await keep('zones', 10 * MIN, () => get('/zones').catch((e) => { throw e instanceof HttpError && [400, 403].includes(e.status) ? new HttpError(401, '') : e; })); if (!Z.length) throw new Error('The token does not see any domain. It needs the permission Zone, Zone: Read.');
    const zones = Z.slice(0, 30), accounts = [...new Set<string>(Z.map((z) => z.account?.id).filter(Boolean))].slice(0, 5), notes: string[] = [], problems: Problem[] = [];

    const stats = await keep('stats', 5 * MIN, async () => {
      const b = new Date(), a = new Date(b.getTime() - 24 * 60 * MIN), iso = (d: Date) => d.toISOString().slice(0, 19) + 'Z';
      return pool(zones, 3, async (z) => { const r = await call(c, '/client/v4/graphql', { method: 'POST', headers: { authorization: 'Bearer ' + c.secret }, body: { query: QUERY, variables: { z: z.id, a: iso(a), b: iso(b) } } }).catch(denied), q = r?.data?.viewer?.zones?.[0]; return { id: z.id, ok: !!q && !r.errors?.length, all: q?.all?.[0], hours: q?.hours || [] }; });
    });
    if (stats.every((s) => !s.ok)) notes.push(NOTE.stats);
    const total = { req: 0, cached: 0, bytes: 0, saved: 0, threats: 0, visitors: 0 }, by = new Map<string, { req: number; threats: number }>(), hour = new Map<number, number[]>();
    for (const s of stats) {
      const q = s.all?.sum || {}; total.req += num(q.requests); total.cached += num(q.cachedRequests); total.bytes += num(q.bytes); total.saved += num(q.cachedBytes); total.threats += num(q.threats); total.visitors += num(s.all?.uniq?.uniques);
      for (const m of q.countryMap || []) { const o = by.get(m.clientCountryName) || { req: 0, threats: 0 }; o.req += num(m.requests); o.threats += num(m.threats); by.set(m.clientCountryName, o); }
      for (const h of s.hours) { const t = Date.parse(h.dimensions?.datetime); if (!t) continue; const o = hour.get(t) || [0, 0, 0]; o[0] += num(h.sum?.requests); o[1] += num(h.sum?.cachedRequests); o[2] += num(h.sum?.threats); hour.set(t, o); }
    }
    const all = new Map(lands().map((l) => [l.cc, l])), countries = [...by].map(([cc, v]) => { const l = all.get(cc); return { cc: clip(cc, 3), name: l?.name || (cc === 'T1' ? 'Tor network' : 'Unknown'), lat: l?.lat ?? null, lon: l?.lon ?? null, ...v }; }).sort((a, b) => b.req - a.req).slice(0, 20);

    let seen = false; const T: any[] = [], routes: any[] = [];
    for (const a of accounts) { const l = await get(`/accounts/${a}/cfd_tunnel?is_deleted=false`).catch(denied); if (!l) continue; seen = true; T.push(...l.map((t) => ({ ...t, a }))); } if (!seen && accounts.length) notes.push(NOTE.tunnels);
    const tunnels = T.filter((t) => !t.deleted_at).slice(0, 40).map((t) => ({ id: String(t.id), n: clip(t.name, 60), st: ['healthy', 'degraded', 'down'].includes(t.status) ? t.status : 'inactive', colos: [...new Set<string>((t.connections || []).map((x: any) => clip(x.colo_name, 8).toUpperCase()).filter(Boolean))].slice(0, 6), links: (t.connections || []).length, since: Date.parse((t.status === 'down' ? t.conns_inactive_at : t.conns_active_at) || '') || null })), state = new Map(tunnels.map((t) => [t.id, t.st]));
    if (T.length) {
      const R = await keep('routes', 5 * MIN, async () => {
        const out: { t: string; n: string; to: string }[] = [], bare = new Set<string>(); await pool(T.slice(0, 40), 3, async (t) => { const g = ((await one(`/accounts/${t.a}/cfd_tunnel/${t.id}/configurations`).catch(denied))?.config?.ingress || []).filter((x: any) => x.hostname); if (!g.length) bare.add(t.id); for (const x of g) out.push({ t: t.id, n: clip(x.hostname, 80) + (x.path ? ' /' + clip(x.path, 20).replace(/^[\^/]+/, '') : ''), to: clip(x.service, 60) }); });
        // Liegt die Konfiguration nur auf dem Server, verraten die DNS-Einträge, welche Namen zum Tunnel führen.
        if (bare.size) await pool(zones, 3, async (z) => { for (const d of (await get(`/zones/${z.id}/dns_records?type=CNAME`).catch(denied)) || []) { const t = /^([0-9a-f-]{36})\.cfargotunnel\.com$/i.exec(d.content || '')?.[1]; if (t && bare.has(t)) out.push({ t, n: clip(d.name, 80), to: '' }); } });
        return out;
      });
      for (const r of R) { const st = state.get(r.t); if (st) routes.push({ id: r.t + ':' + r.n, t: r.t, n: r.n, to: r.to, tls: true, on: st !== 'inactive', bad: st === 'down' ? 'is unreachable because its tunnel is down' : '', part: st === 'degraded' ? 'tunnel degraded' : '' }); }
      routes.sort((a, b) => +!!b.bad - +!!a.bad || a.n.localeCompare(b.n));
    }
    for (const t of tunnels) if (t.st === 'down' || t.st === 'degraded') problems.push({ key: `cf:${c.id}:${t.id}`, sev: t.st === 'down' ? 2 : 1, src: 'Cloudflare', text: t.st === 'down' ? `The Cloudflare tunnel ${t.n} is down` : `The Cloudflare tunnel ${t.n} has lost some of its connections` });
    for (const z of zones) if (z.status === 'moved') problems.push({ key: `cf:${c.id}:zone:${z.id}`, sev: 2, src: 'Cloudflare', text: `${clip(z.name, 80)} no longer uses the name servers of Cloudflare` });
    const per = new Map(stats.map((s) => [s.id, s.all?.sum]));
    return { problems, data: { total, notes, tunnels, routes, countries, hours: [...hour].sort((a, b) => a[0] - b[0]).slice(-24), zones: zones.map((z) => ({ id: String(z.id), n: clip(z.name, 80), st: z.paused ? 'paused' : clip(z.status, 20), req: per.get(z.id) ? num(per.get(z.id).requests) : null })).sort((a, b) => (b.req ?? 0) - (a.req ?? 0)) } };
  }
};
