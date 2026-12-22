import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppState } from '../types';
import { Autosave, type Saved } from './autosave';
import { mergeStates, stable } from './mergeState';
import { supabase } from './supabase';
import { isLocalTemplateFile, storeTemplateFile } from './templateFiles';

export const STORAGE_KEY = 'setdocs_app_data_v4';

export type SyncStatus = 'loading' | 'local' | 'saving' | 'saved' | 'error' | 'conflict';

const emptyState = (): AppState => ({
  productions: [{ id: `p-${Date.now()}`, title: 'Nuova produzione', createdAt: new Date().toISOString() }],
  people: [],
  templates: [],
});

/** Accetta anche i salvataggi delle versioni precedenti, ignorando i campi non più usati. */
export const normalizeState = (raw: unknown): AppState | null => {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Partial<AppState>;
  if (!Array.isArray(value.productions)) return null;
  return {
    productions: value.productions,
    people: Array.isArray(value.people) ? value.people : [],
    // Il vecchio template demo puntava a un PDF esterno: non lo portiamo avanti.
    templates: Array.isArray(value.templates) ? value.templates.filter(t => !t.fileUrl?.startsWith('https://pdf-lib.js.org/')) : [],
  };
};

const DAMAGED = 'I dati salvati in questo browser non sono leggibili. Ne ho conservato una copia e riparto da vuoto: se hai un backup, ripristinalo dalle Impostazioni.';

/** `damaged` quando c'era qualcosa ma non si legge: la copia resta da parte, il prossimo salvataggio non la cancella. */
const readLocal = (): { state: AppState | null; damaged: boolean } => {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { state: null, damaged: false };
    const state = normalizeState(JSON.parse(raw));
    if (state) return { state, damaged: false };
  } catch { /* gestito sotto */ }
  try { if (raw) localStorage.setItem(`${STORAGE_KEY}_damaged`, raw); } catch { /* spazio finito */ }
  return { state: null, damaged: Boolean(raw) };
};

/** Carica i PDF salvati nel browser nello storage privato prima del primo salvataggio online. */
const uploadLocalTemplates = async (state: AppState, userId: string): Promise<AppState> => {
  const templates = await Promise.all(state.templates.map(async template => {
    if (!isLocalTemplateFile(template.fileUrl)) return template;
    const blob = await (await fetch(template.fileUrl)).blob();
    return { ...template, fileUrl: await storeTemplateFile(blob, template.id, userId) };
  }));
  return { ...state, templates };
};

/**
 * Stato dell'app con salvataggio automatico.
 * - Senza Supabase (o senza utente): localStorage.
 * - Con Supabase: una riga `app_state` per utente; al primo accesso importa i dati
 *   già presenti nel browser. Le modifiche fatte su due dispositivi si uniscono; solo se
 *   toccano lo stesso dato lo stato diventa `conflict` e sceglie l'utente.
 */
export const useAppData = (userId: string | null) => {
  const remote = Boolean(supabase && userId);
  const [data, setDataState] = useState<AppState | null>(null);
  const [status, setStatus] = useState<SyncStatus>('loading');
  const [error, setError] = useState<string | null>(null);
  const latest = useRef<AppState | null>(null);
  const saver = useRef<Autosave<AppState> | null>(null);

  const show = useCallback((state: AppState) => { latest.current = state; setDataState(state); }, []);

  const load = useCallback(async () => {
    setStatus('loading');
    setError(null);
    saver.current?.stop();
    saver.current = null;
    if (!remote || !supabase || !userId) {
      const local = readLocal();
      show(local.state ?? emptyState());
      setStatus('local');
      if (local.damaged) setError(DAMAGED);
      return;
    }
    const client = supabase;
    const read = async () => {
      const { data: row, error: readError } = await client
        .from('app_state').select('data, updated_at').eq('owner_id', userId).maybeSingle();
      if (readError) throw new Error(readError.message);
      if (!row) return null;
      const state = normalizeState(row.data);
      // Mai ripartire da vuoto qui: il primo salvataggio cancellerebbe i dati online.
      if (!state) throw new Error('i dati online hanno un formato che non riconosco. Non li ho modificati: contatta l’assistenza SmartSet.');
      return { data: state, version: row.updated_at as string };
    };
    const start = (initial: Saved<AppState>) => {
      saver.current?.stop();
      saver.current = new Autosave<AppState>(initial, {
        write: async (state, version) => {
          const { data: saved, error: saveError } = await client
            .from('app_state').update({ data: state }).eq('owner_id', userId).eq('updated_at', version).select('updated_at');
          if (saveError) throw new Error(`Salvataggio non riuscito: ${saveError.message}. Riprovo da solo.`);
          return (saved?.[0]?.updated_at as string | undefined) ?? null;
        },
        read: async () => {
          const row = await read();
          if (!row) throw new Error('Salvataggio non riuscito: i dati online non ci sono più.');
          return row;
        },
        merge: mergeStates,
        onMerged: show,
        onStatus: (next, message) => { setStatus(next); setError(message); },
      });
      show(initial.data);
      setStatus('saved');
    };
    try {
      const row = await read();
      if (row) { start(row); return; }
    } catch (e) {
      setError(`Impossibile caricare i dati: ${e instanceof Error ? e.message : String(e)}`);
      setStatus('error');
      return;
    }
    try {
      const local = readLocal();
      const initial = await uploadLocalTemplates(local.state ?? emptyState(), userId);
      const { data: inserted, error: insertError } = await client
        .from('app_state').insert({ owner_id: userId, data: initial }).select('updated_at').single();
      if (insertError) throw insertError;
      start({ data: initial, version: inserted.updated_at });
      if (local.damaged) setError(DAMAGED);
    } catch (e) {
      setError(`Prima sincronizzazione non riuscita: ${e instanceof Error ? e.message : String(e)}`);
      setStatus('error');
    }
  }, [remote, userId, show]);

  useEffect(() => { load(); return () => saver.current?.stop(); }, [load]);

  const setData = useCallback((update: AppState | ((prev: AppState) => AppState)) => {
    if (!latest.current) return;
    const next = typeof update === 'function' ? update(latest.current) : update;
    show(next);
    if (saver.current) { saver.current.change(next); return; }
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      setError(null);
    } catch {
      setError('Spazio del browser esaurito: le ultime modifiche non sono salvate. Esporta un backup e rimuovi i template più pesanti.');
    }
  }, [show]);

  /** Tornando sulla scheda: prende le novità degli altri dispositivi prima che diventino un conflitto. */
  const pull = useCallback(async () => {
    const current = saver.current;
    if (!supabase || !userId || !current || current.pending) return;
    const { data: row } = await supabase.from('app_state').select('data, updated_at').eq('owner_id', userId).maybeSingle();
    const state = normalizeState(row?.data);
    if (!row || !state || current !== saver.current || current.pending || stable(state) === stable(current.latest)) return;
    current.adopt({ data: state, version: row.updated_at });
    show(state);
  }, [userId, show]);

  useEffect(() => {
    if (!remote) return;
    const warn = (e: BeforeUnloadEvent) => { if (saver.current?.pending) e.preventDefault(); };
    const online = () => void saver.current?.flush();
    // Chiudendo o cambiando app sul telefono non si aspettano gli 800 ms.
    const visibility = () => { if (document.visibilityState === 'hidden') online(); else void pull(); };
    window.addEventListener('beforeunload', warn);
    window.addEventListener('online', online);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      window.removeEventListener('beforeunload', warn);
      window.removeEventListener('online', online);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [remote, pull]);

  const keepMine = useCallback(() => saver.current?.keepMine(), []);

  return { data, setData, status, error, reload: load, keepMine, remote };
};
