import type { Host, Problem, Result } from './types.ts';

/** Auswahl je Dienst oder Host: off = ausgeblendete Angaben, hide = ausgeblendete Einträge, range = Zeitraum. Neues ist immer sichtbar. */
export type View = { off: string[]; hide: string[]; range: string };
type Pair = [string, string];
export const EMPTY: View = { off: [], hide: [], range: '' };

const DNS: Pair[] = [['total', 'Queries'], ['blocked', 'Blocked queries'], ['share', 'Blocked share'], ['ms', 'Response time'], ['lock', 'Animated lock'], ['hist', 'History'], ['topBlocked', 'Most blocked'], ['topClients', 'Top clients'], ['log', 'Recent queries']];
const MEDIA: Pair[] = [['play', 'Now playing'], ['lib', 'Library']], NAS: Pair[] = [['nums', 'System'], ['pools', 'Storage'], ['disks', 'Disks']], PROXY: Pair[] = [['nums', 'Totals'], ['routes', 'Routes'], ['certs', 'Certificates']], VPN: Pair[] = [['nums', 'Totals'], ['map', 'Map'], ['peers', 'Devices']];
export const PARTS: Record<string, Pair[]> = {
  adguard: DNS, pihole: DNS,
  printbuddy: [['job', 'Print progress'], ['temps', 'Temperatures'], ['spools', 'Filament'], ['queue', 'Queue']],
  patchhaven: [['nums', 'Totals'], ['dock', 'Dry dock and packages'], ['list', 'Hosts']],
  kuma: [['nums', 'Totals'], ['radar', 'Radar'], ['beats', 'Heartbeat list']],
  prtg: [['nums', 'Totals'], ['gauge', 'Gauges'], ['lamps', 'Sensor field'], ['bad', 'Messages'], ['groups', 'Groups']],
  unifi: [['rate', 'Download and upload'], ['clients', 'Clients'], ['topo', 'Network map'], ['ports', 'Ports'], ['devices', 'Devices'], ['aps', 'Clients per access point']],
  netdata: [['cpu', 'CPU'], ['ram', 'Memory'], ['net', 'Network'], ['io', 'Disks'], ['alarms', 'Alerts']],
  beszel: [['nums', 'Averages'], ['cpu', 'CPU'], ['ram', 'RAM'], ['disk', 'Disk'], ['temp', 'Temperature'], ['up', 'Uptime']],
  zabbix: [['nums', 'Totals'], ['list', 'Problem list']],
  homeassistant: [['weather', 'Weather'], ['sea', 'Weather over the sea'], ['climate', 'Temperature and humidity'], ['power', 'Power'], ['energy', 'Energy'], ['air', 'Air quality'], ['open', 'Doors, windows, alarms'], ['battery', 'Batteries'], ['other', 'Other sensors']],
  nut: [['flow', 'Power flow'], ['nums', 'Readings']], jellyfin: MEDIA, plex: MEDIA, truenas: NAS, synology: NAS, traefik: PROXY, npm: PROXY, cloudflare: [['stats', 'Requests, cache and threats'], ['hist', 'Requests by hour'], ['routes', 'Public addresses'], ['tunnels', 'Tunnels'], ['zones', 'Domains'], ['lands', 'Countries of your visitors']], tailscale: VPN, wireguard: VPN,
  pbs: [['stores', 'Datastores'], ['tasks', 'Recent tasks'], ['groups', 'Last backup per guest']]
};
const HOURS: Pair[] = [['6', '6 hours'], ['24', '24 hours'], ['168', '7 days'], ['720', '30 days']];
export const RANGES: Record<string, Pair[]> = {
  adguard: [['', 'As set in AdGuard'], ...HOURS], pihole: HOURS.map(([k, t]): Pair => [k === '24' ? '' : k, t]),
  kuma: [['1d', '24 hours'], ['', '30 days'], ['365d', '1 year']], netdata: [['', '1 minute'], ['600', '10 minutes'], ['3600', '1 hour'], ['21600', '6 hours']],
  host: [['', '24 hours'], ['72', '3 days'], ['168', '7 days'], ['336', '14 days']]
};
export const NOUN: Record<string, string> = { printbuddy: 'Printers', patchhaven: 'Hosts', kuma: 'Monitors', prtg: 'Sensor groups', unifi: 'Devices', beszel: 'Systems', homeassistant: 'Sensors', nut: 'Power supplies', pbs: 'Datastores', truenas: 'Pools', synology: 'Volumes', traefik: 'Routes', npm: 'Proxy hosts', cloudflare: 'Tunnels', tailscale: 'Devices', wireguard: 'Devices' };

export function hostParts(h: Host): Pair[] {
  const chart: Pair[] = [['hist', 'History']], ups: Pair[] = h.ups != null ? [['ups', 'Pending updates']] : [];
  if (h.kind === 'printer' && h.conn) return [['progress', 'Progress'], ['nozzle', 'Nozzle temperature'], ['bed', 'Bed temperature']];
  return [['cpu', 'CPU'], ['ram', 'RAM'], ...(h.type === 'network' ? [['ports', 'Ports'] as Pair] : [['disk', 'Storage'] as Pair]), ...(h.temp != null ? [['temp', 'Temperature'] as Pair] : []), ...ups, ...chart, ...(h.units?.length ? [['units', { docker: 'Container list', proxmox: 'List of VMs and CTs', storage: 'Disk list' }[h.type as string] || 'Contents'] as Pair] : [])];
}

/** PRTG liefert alle Sensoren in einer Liste. Die Ansicht entsteht erst nach der Auswahl der Gruppen. */
export function prtgData(all: any[]) {
  const n: Record<string, number> = { up: 0, warn: 0, down: 0, paused: 0, other: 0 }, groups: Record<string, number> = {}; for (const s of all) { n[s.k]++; groups[s.g] = (groups[s.g] || 0) + 1; }
  return { n, total: all.length, lamps: all.slice(0, 600).map((s) => s.k), bad: all.filter((s) => s.k === 'down' || s.k === 'warn').slice(0, 30).map(({ k, n: name, d, m, v }) => ({ k, n: name, d, m, v })), groups: Object.entries(groups).sort((a, b) => b[1] - a[1]).slice(0, 10) };
}

const LIST: Record<string, string> = { printbuddy: 'printers', patchhaven: 'hosts', kuma: 'monitors', unifi: 'devices', beszel: 'systems', homeassistant: 'items', nut: 'upses', pbs: 'stores', truenas: 'pools', synology: 'pools', traefik: 'routes', npm: 'routes', cloudflare: 'tunnels', tailscale: 'peers', wireguard: 'peers' };
/** Alles, was sich bei diesem Dienst einzeln ausblenden lässt. */
export function items(type: string, res: Result): { id: string; n: string }[] {
  const d: any = res.data; if (type === 'prtg') return [...new Set<string>((res.keep || []).map((s) => s.g))].sort((a, b) => a.localeCompare(b)).map((g) => ({ id: g, n: g }));
  return LIST[type] && d ? (d[LIST[type]] || []).map((x: any) => ({ id: String(x.id), n: x.n })) : [];
}
/** Nimmt Ausgeblendetes aus der Antwort eines Dienstes heraus, samt seinen Hosts und Problemen. Das Original bleibt unverändert. */
export function applyView(type: string, id: number, res: Result, v: View): Result {
  let r = res; const d: any = res.data; if (!d) return res;
  if (type === 'kuma' && d.monitors[0]?.ups) { const w = v.range || '30d'; r = { ...r, data: { ...d, monitors: d.monitors.map(({ ups, ...m }: any) => ({ ...m, up: ups[w] ?? null })) } }; }
  if (!v.hide.length) return r;
  const gone = new Set(v.hide), pre = ({ printbuddy: 'pb', patchhaven: 'ph', unifi: 'uf', beszel: 'bz', homeassistant: 'ha', nut: 'ups', pbs: 'pbs', truenas: 'nas', synology: 'nas', traefik: 'px', npm: 'px', cloudflare: 'cf', tailscale: 'vp', wireguard: 'vp' } as any)[type], keys = v.hide.flatMap((x) => (type === 'kuma' ? [`uk:${id}:${x}`, `uc:${id}:${x}`] : pre ? [`${pre}:${id}:${x}`] : []));
  if (type === 'prtg') { const all = res.keep || [], out = new Set(all.filter((s) => gone.has(s.g)).map((s) => `pr:${id}:${s.id}`)); return { ...r, data: prtgData(all.filter((s) => !gone.has(s.g))), problems: res.problems?.filter((p) => !out.has(p.key)) }; }
  const k = LIST[type]; if (!k) return r; const cut = d[k].filter((x: any) => gone.has(String(x.id))), dev = new Set(cut.map((x: any) => String(x.id)));
  const ups = res.ups && type === 'patchhaven' ? Object.fromEntries(Object.entries(res.ups).filter(([, x]) => !cut.some((h: any) => res.ups![h.n] === x))) : res.ups;
  return { ...r, ups, data: { ...r.data, [k]: (r.data as any)[k].filter((x: any) => !gone.has(String(x.id))), ...(type === 'cloudflare' ? { routes: d.routes.filter((x: any) => !gone.has(x.t)) } : {}) }, hosts: ['pbs', 'truenas', 'synology'].includes(type) ? res.hosts?.map((h) => { const units = h.units!.filter((u) => !cut.some((x: any) => x.n === u.n)); return { ...h, units, disk: units.length ? Math.max(...units.map((u) => u.fill ?? 0)) : null }; }) : res.hosts?.filter((h) => !dev.has(h.dev || '')), problems: res.problems?.filter((p) => !keys.some((q) => p.key === q || (type !== 'kuma' && p.key.startsWith(q + ':')))) };
}
/** Blendet Container, VMs oder Platten eines Hosts aus. */
export function hideUnits(h: Host, problems: Problem[], v: View) {
  if (!v.hide.length || !h.units?.length) return { out: [] as Problem[], n: 0 }; const gone = new Set(v.hide), was = h.units.length, names = h.units.filter((u) => gone.has(u.n)).map((u) => `ct:${h.conn}:${u.n}`);
  h.units = h.units.filter((u) => !gone.has(u.n)); return { out: problems.filter((p) => names.includes(p.key)), n: was - h.units.length };
}
/** Für die Anzeige: ausgeblendete Werte verlassen den Server gar nicht erst. Gemessen und gewarnt wird weiter. */
export function trimHost(h: Host, v: View): Host {
  if (!v.off.length && !v.range) return h; const full = v.off.includes('disk') ? undefined : h.full; const off = new Set(v.off), o: Host = { ...h, full, off: v.off, range: v.range }; for (const k of ['cpu', 'ram', 'disk'] as const) if (off.has(k)) o[k] = null; if (off.has('ups')) { delete o.ups; delete o.sec; delete o.fixing; } if (off.has('temp')) delete o.temp;
  o.facts = h.facts?.filter(([k]) => !off.has(k.toLowerCase())); return o;
}
/** Prüft Eingaben. Fehlende Felder bleiben, wie sie waren; Ausgeblendetes, das gerade nicht gemeldet wird, bleibt ausgeblendet. */
export function readView(b: any, old: View, parts: Pair[], known: string[], ranges: Pair[]): View {
  const list = (l: unknown) => [...new Set((Array.isArray(l) ? l : []).filter((x): x is string => typeof x === 'string' && x.length <= 200))].slice(0, 500), v = { ...old };
  if (b.off !== undefined) v.off = list(b.off).filter((x) => parts.some(([k]) => k === x)); if (b.hide !== undefined) v.hide = [...new Set([...list(b.hide).filter((x) => known.includes(x)), ...old.hide.filter((x) => !known.includes(x))])].slice(0, 500);
  if (b.range !== undefined) { if (b.range !== '' && !ranges.some(([k]) => k === b.range)) throw new Error('Unknown period.'); v.range = b.range; } return v;
}
