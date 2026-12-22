import type { AppState } from '../types';

/** JSON con le chiavi in ordine: Postgres (jsonb) le riordina, quindi il testo semplice non è confrontabile. */
export const stable = (value: unknown): string => JSON.stringify(value, (_key, v) =>
  v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v) ?? '';

const same = (a: unknown, b: unknown) => stable(a) === stable(b);
const CONFLICT = Symbol('conflict');

/** Unione a tre: vince chi ha cambiato il valore; se l'hanno cambiato entrambi in modo diverso è un conflitto. */
const pick = <T>(base: T, mine: T, theirs: T): T | typeof CONFLICT =>
  same(mine, theirs) || same(base, mine) ? theirs : same(base, theirs) ? mine : CONFLICT;

const mergeList = <T extends { id: string }>(base: T[], mine: T[], theirs: T[], preferMine: boolean): T[] | typeof CONFLICT => {
  const [b, m, t] = [base, mine, theirs].map(list => new Map(list.map(item => [item.id, item])));
  const merged: T[] = [];
  for (const id of new Set([...t.keys(), ...m.keys()])) {
    let item = pick(b.get(id), m.get(id), t.get(id));
    const [mineItem, theirItem] = [m.get(id), t.get(id)];
    if (item === CONFLICT && mineItem && theirItem) {
      // Stessa scheda, campi diversi (qui il telefono, là il ruolo): si tengono entrambi.
      const fields: Record<string, unknown> = {};
      for (const key of new Set([...Object.keys(theirItem), ...Object.keys(mineItem)]) as Set<keyof T & string>) {
        let value = pick(b.get(id)?.[key], mineItem[key], theirItem[key]);
        if (value === CONFLICT && preferMine) value = mineItem[key];
        if (value === CONFLICT) return CONFLICT;
        if (value !== undefined) fields[key] = value;
      }
      item = fields as T;
    }
    if (item === CONFLICT && preferMine) item = mineItem;
    if (item === CONFLICT) return CONFLICT;
    if (item) merged.push(item);
  }
  return merged;
};

/**
 * Unisce le modifiche fatte qui e su un altro dispositivo. `null` se riguardano lo stesso dato,
 * a meno che `preferMine` faccia vincere quello di qui.
 */
export const mergeStates = (base: AppState, mine: AppState, theirs: AppState, preferMine = false): AppState | null => {
  const productions = mergeList(base.productions, mine.productions, theirs.productions, preferMine);
  const people = mergeList(base.people, mine.people, theirs.people, preferMine);
  const templates = mergeList(base.templates, mine.templates, theirs.templates, preferMine);
  if (productions === CONFLICT || people === CONFLICT || templates === CONFLICT) return null;
  if (preferMine) {
    // Una persona tenuta da qui non deve restare senza la sua produzione, se altrove è stata eliminata.
    const kept = new Set(productions.map(p => p.id));
    productions.push(...mine.productions.filter(p => !kept.has(p.id) && people.some(person => person.productionId === p.id)));
  }
  return { productions, people, templates };
};
