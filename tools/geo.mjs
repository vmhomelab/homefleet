// Baut src/geo.bin.gz: welcher Adressbereich gehört zu welchem Land, dazu Name und Mitte jedes Landes.
// Aufruf: node tools/geo.mjs <Ordner von @ip-location-db/geo-whois-asn-country> <ne_50m_admin_0_countries.geojson>
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
const [, , dir, land] = process.argv, lands = {};
for (const { properties: p } of JSON.parse(readFileSync(land, 'utf8')).features) { const c = p.ISO_A2_EH; if (/^[A-Z]{2}$/.test(c) && !lands[c]) lands[c] = [p.NAME_LONG || p.NAME, Math.round(p.LABEL_Y * 10) / 10, Math.round(p.LABEL_X * 10) / 10]; }
const cc = Object.keys(lands).sort(), idx = new Map(cc.map((c, i) => [c, i + 1])), rows = (f) => readFileSync(`${dir}/geo-whois-asn-country-${f}-num.csv`, 'utf8').trim().split('\n').map((l) => { const [a, b, c] = l.replaceAll('"', '').split(','); return [BigInt(a), BigInt(b), idx.get(c) || 0]; });
// Nur Anfänge speichern: Der Bereich reicht bis zum nächsten Eintrag, Lücken bekommen die Nummer 0.
function pack(l, shift, bytes) {
  const out = []; let end = -1n, last = -1; const put = (s, c) => { if (c === last) return; if (out.length && out.at(-1)[0] === s) out.at(-1)[1] = c; else out.push([s, c]); last = c; };
  l.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)); for (const [a, b, c] of l) { const s = a >> shift, e = b >> shift; if (s <= end) { if (e <= end) continue; } else if (s > end + 1n) put(end + 1n, 0); put(s > end ? s : end + 1n, c); end = e; } put(end + 1n, 0);
  const n = out.length, B = Buffer.alloc(n * (bytes + 1)); let prev = 0n; out.forEach(([s, c], i) => { let d = s - prev; prev = s; for (let k = 0; k < bytes; k++) { B[k * n + i] = Number(d & 255n); d >>= 8n; } B[bytes * n + i] = c; }); return { n, B };
}
const v4 = pack(rows('ipv4'), 0n, 4), v6 = pack(rows('ipv6'), 80n, 6), head = Buffer.from(JSON.stringify({ v4: v4.n, v6: v6.n, lands: cc.map((c) => [c, ...lands[c]]) })), size = Buffer.alloc(4); size.writeUInt32LE(head.length);
const gz = gzipSync(Buffer.concat([size, head, v4.B, v6.B]), { level: 9 }); writeFileSync(new URL('../src/geo.bin.gz', import.meta.url), gz); console.log(`${v4.n} + ${v6.n} Bereiche, ${cc.length} Länder, ${(gz.length / 1e6).toFixed(2)} MB`);
