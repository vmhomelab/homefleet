export type Conn = {
  id: number; type: string; name: string; url: string; user: string; secret: string;
  insecure: boolean; actions: boolean; enabled: boolean; every: number; opt: Record<string, string>;
  /** gewählter Zeitraum, leer = Vorgabe des Dienstes */
  range?: string;
};
/** Netzwerkverkehr in Byte je Sekunde. Manche Dienste kennen nur die Summe. */
export type Net = { rx?: number; tx?: number; sum?: number };
export type Unit = { n: string; k: 'ct' | 'vm' | 'lxc' | 'disk'; st: 'run' | 'stop' | 'restart'; id?: string; img?: string; port?: string; cpu?: number; ram?: number; fill?: number; info?: string; bad?: boolean; net?: Net; /** Stand der Sicherung */ bk?: 'ok' | 'old' | 'none' | 'job' | 'skip'; bkAt?: number };
export type Host = {
  id: string; type: 'docker' | 'proxmox' | 'storage' | 'network' | 'device'; kind?: string; conn?: number; dev?: string;
  online: boolean | null; cpu?: number | null; ram?: number | null; disk?: number | null; info?: string; on?: string; own?: boolean; units?: Unit[]; can?: boolean; ups?: number; sec?: number; facts?: [string, string][]; off?: string[]; range?: string; hidden?: number;
  /** Wartung bis (0 = bis auf Weiteres), by = der Host, für den sie eingetragen ist */
  maint?: { until: number; by: string; conn?: number };
  net?: Net;
  /** in so vielen Tagen ist der Speicher voll */
  full?: number;
  /** ausgeschaltet, darf das aber sein; wake: lässt sich wecken; waking: Weckpaket ist unterwegs */
  asleep?: boolean; wake?: boolean; waking?: boolean;
  /** Leistung in Watt, Stand der Sicherungen an Bord und wohin gerade gesichert wird ('' = unbekannt) */
  watt?: number; bk?: 'ok' | 'old' | 'none'; saving?: string;
  /** Temperatur in °C; fixing: gerade werden Updates eingespielt */
  temp?: number; fixing?: boolean;
  /** Hosts, auf die dieser angewiesen ist */
  needs?: { id: string; bad: boolean }[];
};
export type Metric = { cpu?: number; ram?: number; disk?: number; temp?: number; online?: boolean; info?: string; units?: Unit[]; disks?: Unit[]; net?: Net };
export type Problem = { key: string; sev: 1 | 2 | 3; text: string; host?: string; src: string; since?: number; ack?: { at: number; until: number; maint?: string; /** Ursache: der ausgefallene oder schlafende Knoten, an dem es hängt */ cause?: string; asleep?: boolean }; /** hängt daran */ hits?: string[] };
/** Was ein Plugin nach jeder Abfrage liefert. */
export type Result = {
  data?: Record<string, unknown>; hosts?: Host[]; metrics?: Record<string, Metric>;
  ups?: Record<string, { n: number; sec: number }>; problems?: Problem[];
  /** bleibt auf dem Server */
  keep?: any[];
  /** gerade beendete Drucke */
  done?: { id: string; n: string; job: string; ok: boolean }[];
};
export type Plugin = {
  type: string; name: string; group: 'host' | 'dienst' | 'ki'; example: string; hint: string;
  /** eigenes Protokoll statt http, z. B. nut:, und voreingetragene Adresse */
  scheme?: string; preset?: string;
  user?: string; secret?: string; secretOptional?: boolean; opts?: { key: string; label: string; placeholder?: string }[];
  /** Beschreibt, was „Aktionen erlauben“ hier freischaltet. Fehlt es, kann das Plugin nur lesen. */
  acts?: string;
  poll(c: Conn, mem: Record<string, any>): Promise<Result>;
  act?(c: Conn, mem: Record<string, any>, name: string, target: string): Promise<string | void>;
  detail?(c: Conn, mem: Record<string, any>, what: string, target: string): Promise<unknown>;
};
