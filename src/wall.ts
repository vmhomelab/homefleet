import type { Engine } from './engine.ts';

/** Zustand für den Wandbildschirm: nur, was dort zu sehen ist. Keine internen Adressen, Kennungen, Fehlertexte oder Paketlisten. Die Netzwerk-Tour zeigt die Namen der Routen, aber nie ihr Ziel. */
export function wallState(s: ReturnType<Engine['state']>) {
  const pick = (o: any, keys: string[]) => Object.fromEntries(keys.filter((k) => o?.[k] !== undefined).map((k) => [k, o[k]])), svc: { type: string; name?: string; data: any }[] = [], routes = (l: any[]) => (l || []).slice(0, 60).map((r) => ({ n: r.n, on: !!r.on, bad: !!r.bad }));
  for (const v of s.svc) {
    const d: any = v.data; if (!d) continue;
    if (v.type === 'unifi') svc.push({ type: v.type, data: { off: v.off, clients: d.clients, devices: (d.devices || []).map((x: any) => ({ ...pick(x, ['on', 'role', 'rx', 'tx']), used: (x.ports || []).filter((p: any) => p.on).length })) } });
    else if (v.type === 'adguard' || v.type === 'pihole') svc.push({ type: v.type, data: pick({ ...d, off: v.off?.filter((k) => ['total', 'share', 'hist'].includes(k)) }, ['total', 'blocked', 'series', 'unit', 'hours', 'off']) });
    else if (v.type === 'printbuddy') svc.push({ type: v.type, data: { conn: v.id, printers: (d.printers || []).map((x: any) => ({ ...pick(x, ['n', 'state', 'job', 'pct', 'left', 'layer', 'layers', 'nozzle', 'bed']), dev: String(x.id) })) } });
    else if (v.type === 'homeassistant') { if (d.weather) svc.push({ type: v.type, data: { ...(v.off?.includes('weather') ? {} : pick(d.weather, ['temp', 'unit'])), ...(v.off?.includes('sea') ? {} : { st: d.weather.st }), sun: d.sun } }); }
    else if (v.type === 'nut') svc.push({ type: v.type, data: { upses: (d.upses || []).map((x: any) => pick(x, ['n', 'st', 'charge', 'left'])) } });
    else if (v.type === 'traefik' || v.type === 'npm') { const has = (k: string) => !v.off?.includes(k), z = (d.certs || []).map((x: any) => x.days).filter((x: any) => x != null); svc.push({ type: v.type, name: v.name, data: { routes: has('routes') ? routes(d.routes) : [], cert: has('certs') && z.length ? Math.min(...z) : null } }); }
    else if (v.type === 'cloudflare') { const has = (k: string) => !v.off?.includes(k); svc.push({ type: v.type, name: v.name, data: { off: v.off, total: has('stats') ? pick(d.total, ['req', 'cached', 'threats', 'visitors']) : { req: 0, cached: 0, threats: 0, visitors: 0 }, hours: has('hist') ? d.hours : [], routes: has('routes') ? routes(d.routes) : [], tunnels: has('tunnels') ? (d.tunnels || []).map((t: any) => pick(t, ['n', 'st'])) : [], countries: has('lands') ? (d.countries || []).slice(0, 10).map((c: any) => pick(c, ['name', 'lat', 'lon', 'req'])) : [] } }); }
    else if (v.type === 'proxmox') svc.push({ type: v.type, data: { storage: (d.storage || []).map((x: any) => pick(x, ['used', 'total'])) } });
  }
  return {
    at: s.at, look: s.look, hush: s.hush, watt: s.watt, svc,
    geo: s.geo && { home: s.geo.home, places: s.geo.places.map((p) => ({ name: p.name, lat: p.lat, lon: p.lon, n: p.l.length, on: p.l.some((x) => x.on) })) },
    hosts: s.hosts.map((h) => ({ ...pick(h, ['id', 'type', 'kind', 'conn', 'dev', 'online', 'cpu', 'ram', 'disk', 'on', 'ups', 'sec', 'own', 'off', 'full', 'net', 'asleep', 'watt', 'bk', 'saving', 'needs', 'fixing']), maint: h.maint ? { until: h.maint.until } : undefined, units: (h.units || []).slice(0, 60).map((u) => pick(u, ['n', 'k', 'st', 'cpu', 'ram', 'fill', 'bad', 'bk'])) })),
    // Verbindungsfehler können Adressen nennen, deshalb steht hier nur, welcher Dienst fehlt.
    problems: s.problems.map((p) => ({ ...pick(p, ['key', 'sev', 'host', 'src', 'since']), hits: p.hits?.length, text: p.key.startsWith('conn:') ? `No connection to ${s.svc.find((v) => 'conn:' + v.id === p.key)?.name || p.src}` : p.text, ack: !!p.ack })),
    // Notlicht: Eine USV läuft auf Akku
    power: s.svc.some((v) => v.type === 'nut' && (v.data as any)?.upses?.some((u: any) => u.st === 'battery')) || undefined
  };
}
