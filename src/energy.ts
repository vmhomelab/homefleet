import type { Source } from './fleet.ts';

/** Sensoren für Erzeuger, Netz und Haus. grid und bat dürfen ein Vorzeichen haben oder aus zwei Sensoren bestehen. */
export type Energy = { solar: string; solar2: string; grid: string; gridOut: string; gridRev: boolean; bat: string; batIn: string; batRev: boolean; soc: string; house: string; feed: number };
export const NO_ENERGY: Energy = { solar: '', solar2: '', grid: '', gridOut: '', gridRev: false, bat: '', batIn: '', batRev: false, soc: '', house: '', feed: 0 };
export const SENSORS = ['solar', 'solar2', 'grid', 'gridOut', 'bat', 'batIn', 'soc', 'house'] as const, FLAGS = ['gridRev', 'batRev'] as const;
/** Alles in Watt. grid: positiv ist Bezug, negativ Einspeisung. bat: positiv heißt, der Akku gibt ab. rest: das Haus ohne Homelab. */
export type Flow = { sun: number | null; bat: number | null; soc: number | null; grid: number; use: number; lab: number; rest: number | null; miss: string[]; open: boolean };

const PART: Record<string, string> = { solar: 'solar', solar2: 'solar', grid: 'grid', gridOut: 'grid', bat: 'battery', batIn: 'battery', house: 'house' };
/** gone sagt, ob die Verbindung hinter einem Sensor gerade nicht antwortet. */
export function flow(e: Energy, l: Source[], levels: Source[], lab: number, gone: (id: string) => boolean): Flow {
  // Viele Wechselrichter melden sich nachts ab: Das ist kein Fehler, sondern null Ertrag.
  const miss = new Set<string>(), w = (k: keyof typeof PART) => { const id = e[k as 'solar']; if (!id) return null; const v = l.find((x) => x.id === id)?.w; if (v !== undefined) return v;
    if (PART[k] !== 'solar' || gone(id)) miss.add(PART[k]); return 0; };
  const pair = (a: number | null, b: number | null, rev: boolean) => (a === null && b === null ? null : b === null ? (rev ? -a! : a!) : Math.abs(a ?? 0) - Math.abs(b));
  const s1 = w('solar'), s2 = w('solar2'), sun = s1 === null && s2 === null ? null : Math.max(0, s1 ?? 0) + Math.max(0, s2 ?? 0), g = pair(w('grid'), w('gridOut'), e.gridRev), bat = pair(w('bat'), w('batIn'), e.batRev), house = w('house');
  const made = (sun ?? 0) + (bat ?? 0), known = house ?? (g === null ? null : made + g), use = Math.max(lab, known ?? lab), soc = e.soc ? levels.find((x) => x.id === e.soc)?.w ?? null : null;
  // Ohne Netz- und Hauszähler ist der Verbrauch des Hauses unbekannt. Dann zählt nur das Homelab, und open sagt das dazu.
  return { sun, bat, soc: soc === null ? null : Math.min(100, Math.max(0, soc)), grid: g ?? use - made, use, lab, rest: known === null ? null : Math.max(0, use - lab), miss: [...miss], open: known === null && (sun !== null || bat !== null) };
}

/** Mittelwerte über fünf Minuten. i ist Bezug, o Einspeisung, getrennt, damit sie sich nicht gegenseitig aufheben. */
export type Row = { n: number; s: number | null; b: number | null; c: number | null; i: number; o: number; u: number; l: number; r: number | null; h: Record<string, number> };
export const STEP = 5 * 60_000;
export function blend(old: Row | null, f: Flow, hosts: { id: string; w: number }[]): Row {
  const n = old?.n || 0, mix = (a: number | null | undefined, b: number | null) => (b === null ? a ?? null : a == null ? b : Math.round(((a * n + b) / (n + 1)) * 10) / 10);
  return { n: n + 1, s: mix(old?.s, f.sun), b: mix(old?.b, f.bat), c: mix(old?.c, f.soc), i: mix(old?.i, Math.max(0, f.grid))!, o: mix(old?.o, Math.max(0, -f.grid))!, u: mix(old?.u, f.use)!, l: mix(old?.l, f.lab)!, r: mix(old?.r, f.rest), h: { ...old?.h, ...Object.fromEntries(hosts.map((h) => [h.id, mix(old?.h[h.id], h.w)!])) } };
}
