import test from 'node:test';
import assert from 'node:assert/strict';
import { Autosave, type SaveStatus } from './autosave';
import { mergeStates } from './mergeState';
import type { AppState, Person } from '../types';

const person = (id: string, extra: Partial<Person> = {}) => ({ id, productionId: 'p', name: id, role: 'Crew', department: '', whatsapp: '', hubToken: id, ...extra }) as Person;
const state = (...people: Person[]): AppState => ({ productions: [{ id: 'p', title: 'Film', createdAt: '' }], people, templates: [] });

const setup = (initial: AppState) => {
  const cloud = { data: initial, version: 'v1' };
  const log: SaveStatus[] = [];
  const net = { down: false, during: () => {} };
  const saver = new Autosave<AppState>({ ...cloud }, {
    write: async (data, version) => {
      if (net.down) throw new Error('rete');
      net.during();
      await Promise.resolve();
      if (version !== cloud.version) return null;
      cloud.data = data;
      return (cloud.version = `v${Number(cloud.version.slice(1)) + 1}`);
    },
    read: async () => ({ ...cloud }), merge: mergeStates, onStatus: s => log.push(s), onMerged: () => {},
  });
  return { cloud, log, net, saver };
};

test('una modifica fatta durante il salvataggio non si perde', async () => {
  const { cloud, net, saver } = setup(state());
  saver.change(state(person('a')));
  net.during = () => { net.during = () => {}; saver.change(state(person('a'), person('b'))); };
  await saver.flush();
  assert.deepEqual(cloud.data.people.map(p => p.id), ['a', 'b']);
  assert.equal(saver.pending, false);
  saver.stop();
});

test('modifiche a persone o campi diversi si uniscono, quelle allo stesso campo chiedono', async () => {
  const { cloud, log, saver } = setup(state(person('a'), person('b'), person('c')));
  cloud.data = state(person('a', { role: 'DOP' }), person('b')); cloud.version = 'v9';           // altrove: ruolo di a, c eliminata
  saver.change(state(person('a', { whatsapp: '333' }), person('b'), person('c'), person('d')));  // qui: telefono di a, d aggiunta
  await saver.flush();
  assert.equal(log.at(-1), 'saved');
  assert.deepEqual(cloud.data.people.map(p => [p.id, p.role, p.whatsapp]), [['a', 'DOP', '333'], ['b', 'Crew', ''], ['d', 'Crew', '']]);

  cloud.data = state(person('a', { role: 'Gaffer' })); cloud.version = 'v20';
  saver.change(state(person('a', { role: 'Grip' })));
  await saver.flush();
  assert.equal(log.at(-1), 'conflict');
  assert.equal(cloud.data.people[0].role, 'Gaffer');   // niente sovrascritture senza scelta
  saver.keepMine();
  await saver.flush();
  assert.equal(cloud.data.people[0].role, 'Grip');
  saver.stop();
});

test('senza rete la modifica resta in attesa e riparte', async () => {
  const { cloud, log, net, saver } = setup(state());
  net.down = true;
  saver.change(state(person('a')));
  await saver.flush();
  assert.equal(log.at(-1), 'error');
  assert.equal(saver.pending, true);
  net.down = false;
  await saver.flush();
  assert.equal(cloud.data.people.length, 1);
  saver.stop();
});

test('«Tieni quella di qui» sostituisce solo il dato conteso', async () => {
  const start = state(person('a', { notes: '' }), person('b'), person('c'));
  const { cloud, log, saver } = setup(start);
  // Altrove: nota e telefono di a, ruolo di b, c eliminata, d aggiunta.
  cloud.data = state(person('a', { notes: 'là', whatsapp: '333' }), person('b', { role: 'DOP' }), person('d')); cloud.version = 'v9';
  // Qui: altra nota di a, b eliminata, c modificata.
  saver.change(state(person('a', { notes: 'qui' }), person('c', { role: 'Grip' })));
  await saver.flush();
  assert.equal(log.at(-1), 'conflict');
  saver.keepMine();
  await saver.flush();
  assert.equal(log.at(-1), 'saved');
  assert.deepEqual(cloud.data.people.map(p => [p.id, p.role, p.notes, p.whatsapp]).sort(),
    [['a', 'Crew', 'qui', '333'], ['c', 'Grip', undefined, ''], ['d', 'Crew', undefined, '']]);
  assert.deepEqual(saver.latest, cloud.data);
  saver.stop();
});

test('tenere una persona modificata qui tiene anche la sua produzione, eliminata altrove', async () => {
  const { cloud, saver } = setup(state(person('a')));
  cloud.data = { productions: [], people: [], templates: [] }; cloud.version = 'v9';
  saver.change(state(person('a', { role: 'Grip' })));
  await saver.flush();
  saver.keepMine();
  await saver.flush();
  assert.deepEqual([cloud.data.productions.map(p => p.id), cloud.data.people.map(p => p.role)], [['p'], ['Grip']]);
  saver.stop();
});
