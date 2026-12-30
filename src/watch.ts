/** Grenzwerte in Prozent, soon in Tagen. 0 schaltet eine Warnung ab. */
export type Limits = { cpu: number; ram: number; disk: number; soon: number };
export const BASE: Limits = { cpu: 0, ram: 0, disk: 90, soon: 14 };
export const LIMIT_KEYS = ['cpu', 'ram', 'disk', 'soon'] as const;

export function readLimits(b: any): Partial<Limits> {
  const o: Partial<Limits> = {}; for (const k of LIMIT_KEYS) { if (b?.[k] === undefined || b[k] === null || b[k] === '') continue; const v = Number(b[k]); if (!Number.isInteger(v) || v < 0 || (v > 0 && v < (k === 'soon' ? 1 : 10)) || v > (k === 'soon' ? 90 : 100)) throw new Error(k === 'soon' ? 'Please enter 1 to 90 days, or 0 to turn it off.' : 'Please enter 10 to 100 percent, or 0 to turn it off.'); o[k] = v; } return o;
}

/** Wann ist der Speicher voll? Gerade durch die Messwerte seit dem letzten Aufräumen. Null heißt: keine belastbare Aussage. */
export function forecast(rows: { ts: number; disk: number | null }[]): { days: number; perDay: number } | null {
  let l = rows.filter((r): r is { ts: number; disk: number } => r.disk != null); for (let i = l.length - 1; i > 0; i--) if (l[i - 1].disk - l[i].disk > 3) { l = l.slice(i); break; }
  if (l.length < 24 || l.at(-1)!.ts - l[0].ts < 3 * 864e5) return null;
  const n = l.length, x = l.map((r) => (r.ts - l[0].ts) / 864e5), y = l.map((r) => r.disk), mx = x.reduce((a, b) => a + b, 0) / n, my = y.reduce((a, b) => a + b, 0) / n; let xy = 0, xx = 0, yy = 0; for (let i = 0; i < n; i++) { xy += (x[i] - mx) * (y[i] - my); xx += (x[i] - mx) ** 2; yy += (y[i] - my) ** 2; }
  const perDay = xy / xx; if (perDay < 0.02 || !yy || xy * xy / (xx * yy) < 0.6) return null; const days = Math.max(0, (100 - y.at(-1)!) / perDay); return days > 365 ? null : { days, perDay };
}
