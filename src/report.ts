import type { Store } from './store.ts';
import type { Fleet, Guest } from './fleet.ts';
import { low } from './fleet.ts';
import type { Host, Problem } from './types.ts';

/** Kalendertag in der Zeitzone des Benutzers */
export const dayOf = (at: number, tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
export const clock = (at: number, tz: string) => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at).map((x) => [x.type, x.value])); return { wd: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday), t: p.hour + ':' + p.minute }; };
const span = (ms: number) => { const m = Math.round(ms / 60_000); return m < 1 ? 'under a minute' : m < 60 ? m + ' min' : m < 2880 ? `${Math.floor(m / 60)} h ${m % 60} min` : Math.round(m / 1440) + ' days'; }, some = (l: string[], n = 6) => l.slice(0, n).join(', ') + (l.length > n ? ` and ${l.length - n} more` : '');

/** Ausfälle aus dem Logbuch: Beginn und passende Lösung */
export function outages(log: { ts: number; sev: number; text: string }[], now: number) {
  const out: { text: string; at: number; end: number | null }[] = []; for (const e of log) { if (e.sev === 3) { if (!e.text.startsWith('Reported again: ')) out.push({ text: e.text, at: e.ts, end: null }); } else if (e.text.startsWith('Resolved: ')) { const o = out.findLast((x) => x.end === null && x.text === e.text.slice(10)); if (o) o.end = e.ts; } } return out.map((o) => ({ ...o, ms: (o.end ?? now) - o.at }));
}
/** Stromverbrauch der letzten Tage. Ohne gemessenen Gesamtwert zählt die Summe der Hosts. */
export function power(f: Fleet, rows: { day: string; host: string; wh: number | null }[], today: string) {
  const l = rows.filter((r) => r.wh != null), days = new Map<string, { sum: number; all: number | null }>(), hosts = new Map<string, { wh: number; d: Set<string> }>();
  for (const r of l) { const d = days.get(r.day) || { sum: 0, all: null }; if (r.host) { d.sum += r.wh!; const h = hosts.get(low(r.host)) || { wh: 0, d: new Set() }; if (r.day !== today) { h.wh += r.wh!; h.d.add(r.day); } hosts.set(low(r.host), h); } else d.all = r.wh; days.set(r.day, d); }
  const list = [...days].map(([day, d]) => ({ day, wh: Math.round(f.power.total && d.all != null ? d.all : d.sum) })), full = list.filter((d) => d.day !== today); return { list, avg: full.length ? full.reduce((s, d) => s + d.wh, 0) / full.length : null, host: (id: string) => { const h = hosts.get(low(id)); return h?.d.size ? h.wh / h.d.size : null; } };
}
export const money = (f: Fleet, wh: number) => { const v = (wh / 1000) * f.power.price; return `${f.power.cur}${/[A-Za-z]$/.test(f.power.cur) ? ' ' : ''}${v.toFixed(2)}`; };

export function weekly(store: Store, f: Fleet, s: { hosts: Host[]; problems: Problem[]; guests: Guest[] | null }, tz: string, now = Date.now()) {
  const from = now - 7 * 864e5, today = dayOf(now, tz), a = dayOf(from, tz), rows = store.days(a, today), out: string[] = [], down = outages(store.log(from), now), date = (t: number) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(t);
  // Verfügbarkeit
  const up = new Map<string, { up: number; n: number; name: string }>(); for (const r of rows) if (r.host && r.n) { const o = up.get(low(r.host)) || { up: 0, n: 0, name: r.host }; o.up += r.up; o.n += r.n; up.set(low(r.host), o); }
  const av = [...up.values()].map((o) => ({ n: o.name, p: (o.up / o.n) * 100, off: o.n - o.up })).sort((x, y) => x.p - y.p), bad = av.filter((x) => x.p < 100);
  if (av.length) out.push('AVAILABILITY\n' + (bad.length ? bad.slice(0, 8).map((x) => `${x.n}: ${(Math.floor(x.p * 100) / 100).toFixed(2)}%, ${span(x.off * 60_000)} offline`).join('\n') + (av.length > bad.length ? `\n${av.length - bad.length} other host${av.length - bad.length > 1 ? 's' : ''}: 100%` : '') : `All ${av.length} hosts were online the whole time.`));
  out.push('OUTAGES\n' + (down.length ? down.sort((x, y) => y.ms - x.ms).slice(0, 8).map((o) => `${date(o.at)}: ${o.text}, ${o.end !== null ? 'lasted ' + span(o.ms) : s.problems.some((p) => p.text === o.text) ? 'still open' : 'end unknown'}`).join('\n') + (down.length > 8 ? `\nand ${down.length - 8} more` : '') : 'None this week.'));
  const full = s.hosts.filter((h) => h.full !== undefined || (h.disk ?? 0) >= 85).sort((x, y) => (x.full ?? 999) - (y.full ?? 999)); if (s.hosts.some((h) => h.disk != null)) out.push('STORAGE\n' + (full.length ? full.slice(0, 8).map((h) => `${h.id}: ${Math.round(h.disk ?? 0)}% full${h.full !== undefined ? `, will be full in about ${h.full} days` : ''}`).join('\n') : 'Nothing is close to full.'));
  if (s.guests) { const g = s.guests.filter((x) => x.st !== 'skip'), none = g.filter((x) => x.st === 'none'), old = g.filter((x) => x.st === 'old'), fail = store.log(from).filter((e) => e.sev === 2 && /^Backup .*failed$/.test(e.text)); if (g.length) out.push('BACKUPS\n' + [none.length ? `No backup: ${some(none.map((x) => x.n))}` : '', old.length ? `Older than ${f.backup.days} days: ${some(old.map((x) => x.n))}` : '', fail.length ? `${fail.length} failed this week` : ''].filter(Boolean).join('\n').replace(/^$/, `All ${g.length} VMs and CTs have a current backup.`)); }
  const p = power(f, rows, today), sum = p.list.reduce((x, d) => x + d.wh, 0); if (sum) { const old = power(f, store.days(dayOf(now - 14 * 864e5, tz), dayOf(from - 864e5, tz)), today).list, was = old.reduce((x, d) => x + d.wh, 0), top = s.hosts.map((h) => ({ n: h.id, wh: rows.filter((r) => low(r.host) === low(h.id)).reduce((x, r) => x + (r.wh || 0), 0) })).filter((x) => x.wh > 0).sort((x, y) => y.wh - x.wh); out.push(`POWER\n${(sum / 1000).toFixed(1)} kWh, about ${money(f, sum)}${old.length >= 6 && was ? `, ${Math.abs(Math.round((sum / was - 1) * 100))}% ${sum >= was ? 'more' : 'less'} than the week before` : ''}${top.length ? `\nBiggest: ${top.slice(0, 3).map((x) => `${x.n} ${(x.wh / 1000).toFixed(1)} kWh`).join(', ')}` : ''}`); }
  const sec = s.hosts.reduce((x, h) => x + (h.sec || 0), 0), ups = s.hosts.reduce((x, h) => x + (h.ups || 0), 0); if (ups) out.push(`UPDATES\n${ups} pending${sec ? `, ${sec} of them for security` : ''}`);
  const open = s.problems.filter((x) => !x.ack && x.sev > 1).length; return { sev: 0, title: `Weekly report: ${down.length ? down.length + (down.length === 1 ? ' outage' : ' outages') : 'no outages'}${open ? `, ${open} open problem${open > 1 ? 's' : ''}` : ''}`, text: out.join('\n\n') };
}
