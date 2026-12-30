import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { gunzipSync } from 'node:zlib';

/** Land einer Internetadresse, nachgeschlagen in der mitgelieferten Datei. Es wird niemand gefragt. Neu bauen: tools/geo.mjs */
export type Land = { cc: string; name: string; lat: number; lon: number };
type Table = { n: number; key: Float64Array; cc: Uint8Array };
let data: { v4: Table; v6: Table; lands: Land[] } | undefined;
function load(): NonNullable<typeof data> {
  if (data) return data; const b = gunzipSync(readFileSync(new URL('./geo.bin.gz', import.meta.url))), h = b.readUInt32LE(0), head = JSON.parse(b.toString('utf8', 4, 4 + h)); let at = 4 + h;
  // Je Tabelle liegen die Bytes der Abstände spaltenweise, danach die Nummern der Länder. 48 Bit passen genau in eine Gleitkommazahl.
  const table = (n: number, bytes: number): Table => { const key = new Float64Array(n); let sum = 0; for (let i = 0; i < n; i++) { let d = 0; for (let k = bytes - 1; k >= 0; k--) d = d * 256 + b[at + k * n + i]; key[i] = sum += d; } const cc = Uint8Array.from(b.subarray(at + bytes * n, at + (bytes + 1) * n)); at += (bytes + 1) * n; return { n, key, cc }; };
  return (data = { v4: table(head.v4, 4), v6: table(head.v6, 6), lands: head.lands.map(([cc, name, lat, lon]: any) => ({ cc, name, lat, lon })) });
}
const v4 = (ip: string) => ip.split('.').reduce((s, x) => s * 256 + Number(x), 0);
/** Die ersten 48 Bit genügen, feiner vergibt niemand Länder. */
function v6(ip: string) { const [a, b = ''] = ip.split('::'), l = a ? a.split(':') : [], r = b ? b.split(':') : [], all = ip.includes('::') ? [...l, ...Array(Math.max(0, 8 - l.length - r.length)).fill('0'), ...r] : l; return parseInt(all[0] || '0', 16) * 2 ** 32 + parseInt(all[1] || '0', 16) * 65536 + parseInt(all[2] || '0', 16); }
/** Entfernt Port, Klammern und Zone. Leer heißt: keine Adresse. */
export function bare(t: unknown) { let s = String(t ?? '').trim(); const m = /^\[([^\]]+)\](?::\d+)?$/.exec(s) || /^(\d+(?:\.\d+){3}):\d+$/.exec(s); if (m) s = m[1]; s = s.replace(/%.*$/, '').replace(/^::ffff:(?=\d+\.)/i, ''); return isIP(s) ? s : ''; }
/** Adressen aus Heimnetz, VPN und Anbieternetz haben keinen Ort. */
export const local = (ip: string) => (isIP(ip) === 6 ? /^(::1?$|f[cd]|fe[89ab]|ff|64:ff9b:)/i.test(ip) : /^(0|10|127)\.|^169\.254\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\.|^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|^(22[4-9]|2[3-5]\d)\./.test(ip));
export function landOf(addr: unknown): Land | null {
  const ip = bare(addr); if (!ip || local(ip)) return null; const six = isIP(ip) === 6, d = load(), t = six ? d.v6 : d.v4, k = six ? v6(ip) : v4(ip); let a = 0, b = t.n - 1; if (k < t.key[0]) return null;
  while (a < b) { const m = (a + b + 1) >> 1; if (t.key[m] <= k) a = m; else b = m - 1; } return d.lands[t.cc[a] - 1] || null;
}
export const lands = (): Land[] => load().lands;
export const land = (cc: string): Land | null => load().lands.find((l: Land) => l.cc === cc) || null;
