import type { Store } from './store.ts';

/** Eigene Notizen zu einem Host. Tage stehen als JJJJ-MM-TT. */
export type Note = { id: string; hw: string; bought: string; warranty: string; shop: string; text: string; log: { d: string; t: string }[] };
const low = (t: string) => t.trim().toLowerCase(), text = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/[\x00-\x09\x0b-\x1f]/g, ' ').trim().slice(0, n) : '');
export const day = (v: unknown, what = 'date') => { const t = text(v, 10); if (t && (!/^\d{4}-\d\d-\d\d$/.test(t) || Number.isNaN(Date.parse(t)) || new Date(t).toISOString().slice(0, 10) !== t)) throw new Error(`Please check the ${what}.`); return t; };

export function createNotes(store: Store) {
  const all = new Map<string, Note>(JSON.parse(store.get('notes') || '[]')), keep = () => store.set('notes', JSON.stringify([...all]));
  return {
    all,
    of: (host: string): Note => all.get(low(host)) || { id: host, hw: '', bought: '', warranty: '', shop: '', text: '', log: [] },
    save(host: string, b: any) {
      const log = (Array.isArray(b.log) ? b.log : []).slice(0, 200).map((x: any) => ({ d: day(x?.d, 'date of the change'), t: text(x?.t, 300) })).filter((x: { t: string }) => x.t).sort((x: { d: string }, y: { d: string }) => y.d.localeCompare(x.d));
      const n: Note = { id: host, hw: text(b.hw, 500), bought: day(b.bought, 'purchase date'), warranty: day(b.warranty, 'warranty date'), shop: text(b.shop, 120), text: text(b.text, 5000), log };
      if (n.bought && n.warranty && n.warranty < n.bought) throw new Error('The warranty cannot end before the purchase.');
      if (!all.has(low(host)) && all.size >= 500) throw new Error('There are already notes for 500 hosts.');
      if (n.hw || n.bought || n.warranty || n.shop || n.text || log.length) all.set(low(host), n); else all.delete(low(host)); keep(); return n;
    },
    /** Notizen ziehen beim Umbenennen mit um. Beim Entfernen bleiben sie, falls der Host zurückkommt. */
    move(from: string, to: string) { const n = all.get(low(from)); if (!n || !to || low(from) === low(to)) return; all.delete(low(from)); all.set(low(to), { ...n, id: to }); keep(); }
  };
}
export type Notes = ReturnType<typeof createNotes>;
