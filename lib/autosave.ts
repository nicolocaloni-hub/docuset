export interface Saved<T> { data: T; version: string }
export type SaveStatus = 'saving' | 'saved' | 'error' | 'conflict';

interface Options<T> {
  /** Scrive solo se la versione online è ancora `version`; `null` se nel frattempo è cambiata. */
  write: (data: T, version: string) => Promise<string | null>;
  read: () => Promise<Saved<T>>;
  merge: (base: T, mine: T, theirs: T) => T | null;
  onStatus: (status: SaveStatus, error: string | null) => void;
  /** Dati arrivati da un altro dispositivo e uniti a quelli locali. */
  onMerged: (data: T) => void;
}

/**
 * Un salvataggio alla volta: due sovrapposti userebbero la stessa versione e il secondo
 * sembrerebbe un conflitto. Le modifiche fatte durante l'invio partono subito dopo.
 */
export class Autosave<T> {
  latest: T;
  private base: T;
  private version: string;
  private dirty = false;
  private running = false;
  private conflict: Saved<T> | null = null;
  private failures = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(initial: Saved<T>, private options: Options<T>) {
    this.latest = this.base = initial.data;
    this.version = initial.version;
  }

  get pending() { return this.dirty || this.running; }

  change(data: T, delay = 800) {
    this.latest = data;
    this.dirty = true;
    if (this.conflict) return;
    this.options.onStatus('saving', null);
    this.schedule(delay);
  }

  /** Dati più recenti letti mentre qui non c'era nulla da salvare. */
  adopt(remote: Saved<T>) {
    this.latest = this.base = remote.data;
    this.version = remote.version;
  }

  /** L'utente ha scelto di tenere le sue modifiche al posto di quelle online. */
  keepMine() {
    if (!this.conflict) return;
    this.base = this.conflict.data;
    this.version = this.conflict.version;
    this.conflict = null;
    this.change(this.latest, 0);
  }

  stop() { clearTimeout(this.timer); this.stopped = true; }
  private stopped = false;

  private schedule(delay: number) {
    clearTimeout(this.timer);
    if (!this.stopped) this.timer = setTimeout(() => void this.flush(), delay);
  }

  async flush(): Promise<void> {
    if (this.running || this.conflict || this.stopped || !this.dirty) return;
    clearTimeout(this.timer);
    this.running = true;
    try {
      while (this.dirty && !this.stopped) {
        this.dirty = false;
        const sent = this.latest;
        const version = await this.options.write(sent, this.version);
        if (version) { this.version = version; this.base = sent; continue; }
        const remote = await this.options.read();
        const merged = this.options.merge(this.base, this.latest, remote.data);
        this.dirty = true;
        if (!merged) { this.conflict = remote; this.options.onStatus('conflict', null); return; }
        this.base = remote.data;
        this.version = remote.version;
        this.latest = merged;
        this.options.onMerged(merged);
      }
      this.failures = 0;
      if (!this.stopped) this.options.onStatus('saved', null);
    } catch (e) {
      this.dirty = true;
      this.options.onStatus('error', e instanceof Error ? e.message : String(e));
      this.schedule(Math.min(60_000, 5000 * 2 ** this.failures++));   // riprova da solo
    } finally {
      this.running = false;
    }
  }
}
