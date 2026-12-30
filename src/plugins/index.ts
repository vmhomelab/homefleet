import { call } from '../http.ts';
import type { Conn, Plugin } from '../types.ts';
import { beszel, docker, patchhaven, proxmox } from './hosts.ts';
import { adguard, kuma, netdata, pihole, printbuddy, prtg, unifi, zabbix } from './services.ts';

// Neue Dienste kommen hier dazu: Plugin schreiben, in die Liste eintragen, fertig.
const model = [{ key: 'model', label: 'Modell', placeholder: 'leer = erstes verfügbares' }];
export const aiKey = (c: Conn): Record<string, string> => (c.secret ? { authorization: 'Bearer ' + c.secret } : {});
const ollama: Plugin = { type: 'ollama', name: 'Ollama', group: 'ki', example: 'http://192.168.1.12:11434', secret: 'Schlüssel', secretOptional: true, opts: model, hint: 'Beantwortet Fragen auf der Seite Assistent. Das Modell bekommt nur den aktuellen Zustand zu lesen und kann nichts schalten.', async poll(c) { const l = (await call(c, '/api/tags', { headers: aiKey(c) })).models.map((m: any) => m.name); if (!l.length) throw new Error('Ollama hat noch kein Modell geladen.'); return { data: { models: l } }; } };
const openai: Plugin = { type: 'openai', name: 'Hermes Agent', group: 'ki', example: 'http://192.168.1.12:8642', secret: 'API_SERVER_KEY', secretOptional: true, opts: model, hint: 'Passt auch für andere Dienste mit OpenAI-Schnittstelle. Achtung: Hermes ist selbst ein Agent mit eigenen Werkzeugen. Was er damit darf, stellst du in Hermes ein, nicht hier.', async poll(c) { const l = (await call(c, '/v1/models', { headers: aiKey(c) })).data.map((m: any) => m.id); return { data: { models: l } }; } };
export const PLUGINS: Record<string, Plugin> = Object.fromEntries([docker, proxmox, beszel, patchhaven, kuma, unifi, pihole, adguard, printbuddy, prtg, zabbix, netdata, ollama, openai].map((p) => [p.type, p]));
