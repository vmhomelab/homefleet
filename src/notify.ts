import { call, explain, HttpError } from './http.ts';
import { sendMail } from './smtp.ts';
import type { Conn, Problem } from './types.ts';
import type { Store } from './store.ts';
import { clock, dayOf } from './report.ts';

export type Channel = { id: number; type: string; name: string; enabled: boolean; url: string; user: string; secret: string; to: string; from: string; port: number; tls: 'tls' | 'starttls' | 'none'; insecure: boolean };
type Field = { key: 'url' | 'user' | 'secret' | 'to' | 'from' | 'port' | 'tls'; label: string; placeholder?: string; optional?: boolean; preset?: string };
export const KINDS: Record<string, { name: string; hint: string; fields: Field[]; cert?: boolean }> = {
  ntfy: { name: 'ntfy', cert: true, hint: 'Push messages through the free ntfy app. On ntfy.sh, anyone who knows the topic can read along, so choose a long random one or use your own server.', fields: [{ key: 'url', label: 'Server', preset: 'https://ntfy.sh' }, { key: 'to', label: 'Topic', placeholder: 'e.g. fleet-8f3kq2x' }, { key: 'secret', label: 'Access token', optional: true }] },
  telegram: { name: 'Telegram', hint: 'Create a bot with @BotFather, send it any message, and enter your chat ID. @userinfobot tells you yours.', fields: [{ key: 'secret', label: 'Bot token' }, { key: 'to', label: 'Chat ID', placeholder: 'e.g. 123456789' }] },
  discord: { name: 'Discord', hint: 'In the channel settings, open Integrations, Webhooks, create a webhook and copy its URL.', fields: [{ key: 'secret', label: 'Webhook URL' }] },
  email: { name: 'E-mail', cert: true, hint: 'Sends through your own mailbox. Many providers require an app password.', fields: [{ key: 'url', label: 'Mail server', placeholder: 'e.g. smtp.example.com' }, { key: 'tls', label: 'Encryption', preset: 'tls' }, { key: 'port', label: 'Port', preset: '465' }, { key: 'user', label: 'User name', optional: true }, { key: 'secret', label: 'Password', optional: true }, { key: 'from', label: 'Sender', placeholder: 'homefleet@example.com' }, { key: 'to', label: 'Recipients, separated by commas' }] },
  webhook: { name: 'Webhook', cert: true, hint: 'Sends JSON by POST with title, message, severity and the list of problems, for example to n8n, Node-RED or Home Assistant.', fields: [{ key: 'url', label: 'Address', placeholder: 'http://192.168.1.20:5678/webhook/homefleet' }, { key: 'secret', label: 'Bearer token', optional: true }] }
};
export type Settings = { min: 2 | 3; resolved: boolean; prints: boolean; grace: number; quiet: boolean; from: string; until: string; crit: boolean; tz: string; link: string; /** Wochenbericht: Wochentag (0 = Sonntag), Uhrzeit und Kanal (0 = alle) */ week: boolean; wday: number; wtime: string; wto: number };
const START: Settings = { min: 2, resolved: true, prints: true, grace: 1, quiet: false, from: '22:00', until: '07:00', crit: true, tz: 'UTC', link: '', week: false, wday: 1, wtime: '08:00', wto: 0 };
type Msg = { title: string; text: string; sev: number; problems?: { text: string; severity: string; host?: string; source: string }[] };
const LEVEL = ['info', 'info', 'warning', 'critical'], DOT = ['🟢', '🔵', '🟡', '🔴'], s = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export function readSettings(b: any, old: Settings): Settings {
  const n = { ...old }; if (b.min !== undefined) n.min = Number(b.min) === 3 ? 3 : 2; for (const k of ['resolved', 'prints', 'quiet', 'crit', 'week'] as const) if (b[k] !== undefined) n[k] = !!b[k]; if (b.grace !== undefined) n.grace = Math.min(60, Math.max(0, Math.round(Number(b.grace)) || 0));
  if (b.wday !== undefined) n.wday = Math.min(6, Math.max(0, Math.round(Number(b.wday)) || 0)); if (b.wto !== undefined) n.wto = Number(b.wto) || 0;
  for (const k of ['from', 'until', 'wtime'] as const) if (b[k] !== undefined) { if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(b[k])) throw new Error('Please enter the time as hh:mm.'); n[k] = b[k]; }
  if (b.tz !== undefined) { try { new Intl.DateTimeFormat('en', { timeZone: s(b.tz, 60) }); n.tz = s(b.tz, 60) || 'UTC'; } catch { throw new Error('Unknown time zone.'); } }
  if (b.link !== undefined) { const l = s(b.link, 200).replace(/\/+$/, ''), u = l && URL.parse(l); if (l && (!u || !/^https?:$/.test(u.protocol) || u.username)) throw new Error('The address for links must start with http:// or https://.'); n.link = l; } return n;
}
/** Liegt der Zeitpunkt in der Ruhezeit? Die Uhrzeit gilt in der Zeitzone des Browsers, der sie gespeichert hat. */
export function isQuiet(c: Settings, at: number) { if (!c.quiet || c.from === c.until) return false; const t = new Intl.DateTimeFormat('en-GB', { timeZone: c.tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at); return c.from < c.until ? t >= c.from && t < c.until : t >= c.from || t < c.until; }

export function readChannel(b: any, all: Channel[]): Channel {
  const old = b.id ? all.find((c) => c.id === Number(b.id)) : undefined; if (b.id && !old) throw new Error('This channel does not exist.'); const type = old?.type || s(b.type, 20), k = KINDS[type]; if (!k) throw new Error('Unknown channel.');
  const has = (x: string) => k.fields.some((f) => f.key === x), v = (x: 'url' | 'user' | 'to' | 'from') => (has(x) ? s(b[x], 300) : ''); const c: Channel = { id: old?.id || 0, type, name: s(b.name, 32) || k.name, enabled: b.enabled !== false, url: v('url').replace(/\/+$/, ''), user: v('user'), secret: s(b.secret, 2000), to: v('to'), from: v('from'), port: has('port') ? Number(b.port) : 0, tls: ['tls', 'starttls', 'none'].includes(b.tls) ? b.tls : 'tls', insecure: !!b.insecure && !!k.cert };
  // Ein gespeicherter Schlüssel geht nur an die Adresse, für die er eingegeben wurde.
  if (!c.secret && old?.secret && !b.clear) { if (old.url !== c.url || (c.insecure && !old.insecure) || old.tls !== c.tls || old.port !== c.port) throw new Error('The address or encryption has changed. For security, please enter the key again.'); c.secret = old.secret; }
  for (const f of k.fields) if (!f.optional && !c[f.key]) throw new Error(`Missing: ${f.label}.`); if (/[\r\n]/.test(Object.values(c).join(''))) throw new Error('Line breaks are not allowed.');
  if (type === 'ntfy' || type === 'webhook') { const u = URL.parse(c.url); if (!u || !/^https?:$/.test(u.protocol) || u.username || (type === 'ntfy' && (u.search || u.hash))) throw new Error('Please enter a full address with http:// or https://.'); }
  if (type === 'ntfy' && !/^[-\w]{1,64}$/.test(c.to)) throw new Error('The topic may only contain letters, digits, - and _.'); if (type === 'telegram' && (!/^\d+:[\w-]{20,}$/.test(c.secret) || !/^(-?\d+|@\w+)$/.test(c.to))) throw new Error('The bot token or chat ID does not look right.');
  if (type === 'discord' && !/^https:\/\/(?:\w+\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(c.secret)) throw new Error('This is not a Discord webhook URL.');
  if (type === 'email') { if (!/^[\w.:-]+$/.test(c.url)) throw new Error('Please enter only the name of the mail server.'); if (!(c.port > 0 && c.port < 65536)) throw new Error('Please enter a port.'); for (const m of [c.from, ...c.to.split(',')]) if (!/^[^\s<>@]+@[^\s<>@]+$/.test(m.trim())) throw new Error('Please check the e-mail addresses.'); if (c.tls === 'none' && c.secret) throw new Error('Without encryption, Homefleet does not send a password.'); }
  return c;
}

async function send(c: Channel, m: Msg, link: string) {
  const at = (url: string) => ({ url, insecure: c.insecure }) as Conn, o = { method: 'POST', timeout: 12_000, raw: true }, icon = DOT[m.sev] || '';
  if (c.type === 'ntfy') return void (await call(at(c.url), '/', { ...o, headers: c.secret ? { authorization: 'Bearer ' + c.secret } : {}, body: { topic: c.to, title: m.title, message: m.text, priority: m.sev === 3 ? 5 : m.sev === 2 ? 3 : 2, tags: [m.sev === 3 ? 'red_circle' : m.sev === 2 ? 'yellow_circle' : 'green_circle'], ...(link ? { click: link } : {}) } }));
  if (c.type === 'telegram') { try { await call(at('https://api.telegram.org'), `/bot${c.secret}/sendMessage`, { ...o, body: { chat_id: c.to, text: `${icon} ${m.title}\n${m.text}${link ? '\n\n' + link : ''}`.slice(0, 4000), link_preview_options: { is_disabled: true } } }); } catch (e) { if (e instanceof HttpError && e.status === 400) throw new Error('Telegram does not know this chat. Have you sent the bot a message first?'); if (e instanceof HttpError && e.status === 404) throw new Error('Telegram does not accept this bot token.'); throw e; } return; }
  if (c.type === 'discord') { const u = new URL(c.secret); return void (await call(at(u.origin), u.pathname, { ...o, body: { username: 'Homefleet', allowed_mentions: { parse: [] }, embeds: [{ title: m.title.slice(0, 250), description: m.text.slice(0, 3900), color: [0x6fc3a4, 0x4fd3e4, 0xdfe6a4, 0xff8f4d][m.sev], ...(link ? { url: link } : {}) }] } })); }
  if (c.type === 'email') return sendMail({ host: c.url, port: c.port, tls: c.tls, user: c.user, secret: c.secret, from: c.from, to: c.to, insecure: c.insecure, subject: `Homefleet: ${m.title}`, text: m.text + (link ? '\n\n' + link : '') + '\n' });
  const u = new URL(c.url); await call(at(u.origin), u.pathname + u.search, { ...o, headers: c.secret ? { authorization: 'Bearer ' + c.secret } : {}, body: { title: m.title, message: m.text, severity: m.sev === 0 ? 'ok' : LEVEL[m.sev], problems: m.problems || [], link: link || undefined, time: new Date().toISOString() } });
}

/** Meldet neue und gelöste Probleme an die eingerichteten Kanäle. Quittiertes und Wartungen bleiben still. */
export function createNotifier(store: Store, t: { minute?: number; gone?: number } = {}) {
  const minute = t.minute ?? 60_000, wait = t.gone ?? 2 * 60_000; let set: Settings = { ...START, ...JSON.parse(store.get('alerts') || '{}') }, channels: Channel[] = JSON.parse(store.unseal(store.get('channels') || '') || '[]'), stopped = false;
  const sent = new Map<string, { sev: number; text: string }>(JSON.parse(store.get('sent') || '[]')), gone = new Map<string, number>(), status = new Map<number, { ok: boolean; error: string; at: number }>(), timers = new Set<NodeJS.Timeout>(); let later: Msg[] = [], dirty = JSON.stringify([...sent]);
  const keep = () => store.set('channels', store.seal(JSON.stringify(channels))), AGAIN = [10, 60, 300, 900, 1800, 3600];
  function push(c: Channel, m: Msg, n = 0) {
    send(c, m, set.link).then(() => status.set(c.id, { ok: true, error: '', at: Date.now() }), (e) => {
      if (stopped) return; const error = explain(e); status.set(c.id, { ok: false, error, at: Date.now() }); const no = e instanceof HttpError && e.status >= 400 && e.status < 500 && e.status !== 429 && e.status !== 408; if (n >= AGAIN.length || no) return store.event(1, `Notification via ${c.name} failed: ${error}`);
      const x = setTimeout(() => { timers.delete(x); const cur = channels.find((q) => q.id === c.id); if (cur?.enabled) push(cur, m, n + 1); }, AGAIN[n] * 1000); x.unref(); timers.add(x);
    });
  }
  const all = (m: Msg) => channels.filter((c) => c.enabled).forEach((c) => push(c, m)), night = (sev: number) => isQuiet(set, Date.now()) && !(sev === 3 && set.crit);
  return {
    check(problems: Problem[], muted: (key: string) => boolean, silent: (key: string) => boolean) {
      const now = Date.now(), on = channels.some((c) => c.enabled), fresh: Problem[] = [], back: string[] = [];
      for (const p of problems) { gone.delete(p.key); const was = sent.get(p.key); if (p.ack) { sent.delete(p.key); continue; } if (p.sev < set.min || (was && was.sev >= p.sev)) continue; if (on && (now - (p.since || now) < set.grace * minute || night(p.sev))) continue; sent.set(p.key, { sev: p.sev, text: p.text }); if (on) fresh.push(p); }
      for (const [k, v] of sent) { if (problems.some((p) => p.key === k)) continue; if (muted(k)) { sent.delete(k); gone.delete(k); continue; } if (silent(k)) continue; const g = gone.get(k) ?? now; gone.set(k, g); if (now - g < wait || (on && set.resolved && night(v.sev))) continue; sent.delete(k); gone.delete(k); if (on && set.resolved) back.push(v.text); }
      if (fresh.length) { const sev = Math.max(...fresh.map((p) => p.sev)), one = fresh.length === 1, line = (p: Problem) => [p.host && !p.text.includes(p.host) ? p.host : '', p.src].filter(Boolean).join(', '), also = (p: Problem) => (p.hits?.length ? `Also affected: ${p.hits.slice(0, 6).join(', ')}${p.hits.length > 6 ? ` and ${p.hits.length - 6} more` : ''}` : ''); all({ sev, title: one ? fresh[0].text : `${fresh.length} new problems`, text: one ? `${sev === 3 ? 'Outage' : 'Warning'}, reported by ${line(fresh[0])}${also(fresh[0]) && '\n' + also(fresh[0])}` : fresh.slice(0, 15).map((p) => `${DOT[p.sev]} ${p.text} (${line(p)})${also(p) && '\n   ' + also(p)}`).join('\n') + (fresh.length > 15 ? `\nand ${fresh.length - 15} more` : ''), problems: fresh.map((p) => ({ text: p.text, severity: LEVEL[p.sev], host: p.host, source: p.src })) }); }
      if (back.length) all({ sev: 0, title: back.length === 1 ? 'Resolved: ' + back[0] : `${back.length} problems resolved`, text: back.length === 1 ? 'Everything is fine again.' : back.slice(0, 15).map((b) => '🟢 ' + b).join('\n') });
      if (later.length && !night(0)) { later.forEach(all); later = []; }
      const j = JSON.stringify([...sent]); if (j !== dirty) { dirty = j; store.set('sent', j); }
    },
    /** Fertige oder abgebrochene Drucke */
    print(printer: string, job: string, ok: boolean) { if (!set.prints || !channels.some((c) => c.enabled)) return; const m: Msg = { sev: ok ? 0 : 2, title: `${printer}: print ${ok ? 'finished' : 'failed'}`, text: job || 'Unnamed print' }; if (night(0)) later = [...later, m].slice(-20); else all(m); },
    /** Einzelne Nachricht, etwa von einer Reaktion. In der Ruhezeit wartet sie. */
    say(sev: number, title: string, text: string) { if (stopped || !channels.some((c) => c.enabled)) return; const m: Msg = { sev, title, text }; if (night(sev)) later = [...later, m].slice(-20); else all(m); },
    /** Zeit für den Wochenbericht? War Homefleet zur eingestellten Zeit aus, kommt er später am selben Tag. */
    due() { if (!set.week || !channels.some((c) => c.enabled && (!set.wto || c.id === set.wto))) return false; const c = clock(Date.now(), set.tz), d = dayOf(Date.now(), set.tz); if (c.wd !== set.wday || c.t < set.wtime || store.get('reported') === d) return false; store.set('reported', d); return true; },
    report(m: Msg) { const l = channels.filter((c) => c.enabled && (!set.wto || c.id === set.wto)); l.forEach((c) => push(c, m)); return l.length; },
    quiet: () => isQuiet(set, Date.now()),
    settings: () => set, setSettings(b: any) { const was = set.week + set.wtime + set.wday; set = readSettings(b, set); if (set.week && was !== set.week + set.wtime + set.wday) { const c = clock(Date.now(), set.tz); store.set('reported', c.wd === set.wday && c.t >= set.wtime ? dayOf(Date.now(), set.tz) : ''); } store.set('alerts', JSON.stringify(set)); },
    list: () => channels.map(({ secret, ...c }) => ({ ...c, hasSecret: !!secret, status: status.get(c.id) })),
    save(b: any) { const c = readChannel(b, channels); if (c.id) channels = channels.map((x) => (x.id === c.id ? c : x)); else { if (channels.length >= 20) throw new Error('No more than 20 channels.'); c.id = Math.max(0, ...channels.map((x) => x.id)) + 1; channels = [...channels, c]; } status.delete(c.id); keep(); return c.id; },
    drop(id: number) { channels = channels.filter((c) => c.id !== id); keep(); if (set.wto === id) { set = { ...set, wto: 0 }; store.set('alerts', JSON.stringify(set)); } },
    async test(b: any) { const c = readChannel(b, channels); try { await send(c, { sev: 0, title: 'Test message', text: 'Homefleet can reach you here.' }, set.link); return { ok: true }; } catch (e) { return { ok: false, error: explain(e) }; } },
    stop() { stopped = true; timers.forEach(clearTimeout); }
  };
}
