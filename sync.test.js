import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore, normalize, freshState } from '../js/store.js';
import { mergeStates, serialize, sameState } from '../js/merge.js';
import { createSync, parseRepo, b64enc, b64dec, SyncError } from '../js/sync.js';
import { createMockGithub } from './mock-github.js';
import { workoutText } from '../js/calc.js';

const memory = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), _m: m };
};
const sets = (...a) => a.map(([w, r, done = true]) => ({ w, r, done }));
const day = (u, ...s) => ({ note: '', u, items: [{ id: `i${u}`, exId: 'd1', sets: sets(...s) }] });
const base = () => ({ ...freshState(), workouts: {} });
const wait = (ms = 5) => new Promise((r) => setTimeout(r, ms));

// ───────── слияние ─────────
test('слияние: разные дни объединяются, один день — побеждает свежая версия', () => {
  const a = base();
  const b = base();
  a.workouts['2026-12-01'] = day(100, [60, 8]);
  a.workouts['2026-12-02'] = day(100, [70, 5]);
  b.workouts['2026-12-02'] = day(200, [72.5, 5]);
  b.workouts['2026-12-03'] = day(150, [40, 10]);
  const m = mergeStates(a, b);
  assert.deepEqual(Object.keys(m.workouts), ['2026-12-01', '2026-12-02', '2026-12-03']);
  assert.equal(m.workouts['2026-12-02'].items[0].sets[0].w, 72.5);
  assert.ok(sameState(m, mergeStates(b, a)), 'порядок аргументов не важен');
  assert.ok(sameState(m, mergeStates(m, a)) && sameState(m, mergeStates(m, b)), 'повторное слияние ничего не меняет');
});

test('слияние: надгробие удаляет, а позднее пересозданный день остаётся', () => {
  const a = base();
  const b = base();
  a.workouts['2026-12-01'] = day(100, [60, 8]);
  b.workouts['2026-12-01'] = day(100, [60, 8]);
  a.workouts['2026-12-02'] = day(100, [60, 8]);
  b.workouts['2026-12-02'] = day(100, [60, 8]);
  delete a.workouts['2026-12-01']; // на телефоне удалили 1 декабря
  a.gone['2026-12-01'] = 300;
  delete a.workouts['2026-12-02'];
  a.gone['2026-12-02'] = 300;
  b.workouts['2026-12-02'] = day(400, [90, 3]); // а на другом устройстве 2 декабря потом правили
  const m = mergeStates(a, b);
  assert.equal(m.workouts['2026-12-01'], undefined);
  assert.equal(m.workouts['2026-12-02'].items[0].sets[0].w, 90);
});

test('слияние: удалённое упражнение пропадает вместе с подходами, настройки — по времени', () => {
  const a = base();
  const b = base();
  a.exercises = a.exercises.filter((e) => e.id !== 'd1');
  a.gone['x:d1'] = 300;
  b.workouts['2026-12-01'] = day(100, [60, 8]);
  a.settings.restSec = 120;
  a.meta.settingsU = 500;
  const m = mergeStates(a, b);
  assert.equal(m.exercises.some((e) => e.id === 'd1'), false);
  assert.equal(m.workouts['2026-12-01'], undefined, 'день, где остались только подходы удалённого упражнения, исчез');
  assert.equal(m.settings.restSec, 120);
});

test('serialize → normalize возвращает то же самое состояние', () => {
  const a = base();
  a.workouts['2026-12-01'] = day(123, [62.5, 8], [62.5, 7, false]);
  a.workouts['2026-12-01'].note = 'Хорошо «пошло»';
  a.gone['2026-11-30'] = 77;
  const text = serialize(a);
  assert.doesNotThrow(() => JSON.parse(text));
  const back = normalize(JSON.parse(text));
  assert.ok(back);
  assert.ok(sameState(back, a));
  assert.equal(serialize(back), text);
});

// ───────── метки времени в хранилище ─────────
test('стор: правка объекта напрямую ставит метку, удаление оставляет надгробие', async () => {
  const st = createStore(memory());
  st.addItem('2026-12-01', 'd1');
  st.flush();
  const w = st.state.workouts['2026-12-01'];
  const u1 = w.u;
  assert.ok(u1 > 0);
  await wait(3);
  w.items[0].sets[0].w = 80; // так делает интерфейс
  st.save();
  st.flush();
  assert.ok(st.state.workouts['2026-12-01'].u > u1);
  st.deleteWorkout('2026-12-01');
  st.flush();
  assert.ok(st.state.gone['2026-12-01'] > 0);
  const ex = st.addExercise('Тест', 'Другое');
  st.flush();
  st.removeExercise(ex.id);
  st.flush();
  assert.ok(st.state.gone[`x:${ex.id}`] > 0);
});

test('стор: adopt не считается правкой, replace отмечает удалённое и свежее', () => {
  const st = createStore(memory());
  let changes = 0;
  st.onChange = () => changes++;
  const n = base();
  n.workouts['2026-12-05'] = day(50, [10, 10]);
  st.adopt(n);
  assert.equal(changes, 0);
  assert.equal(st.state.workouts['2026-12-05'].u, 50, 'метка из облака не перезаписана');
  const next = base();
  next.workouts['2026-12-06'] = day(1, [20, 5]);
  st.replace(next, { restamp: true });
  assert.equal(changes, 1);
  assert.ok(st.state.gone['2026-12-05'] > 0, 'то, чего нет в импорте, считается удалённым');
  assert.ok(st.state.workouts['2026-12-06'].u > 1000, 'импортированное считается свежим');
});

test('стор: старые данные без меток читаются, метки нулевые', () => {
  const m = memory();
  const old = { v: 1, exercises: [{ id: 'a', name: 'Жим', group: 'Грудь' }], workouts: { '2026-01-02': { note: '', items: [{ id: 'x', exId: 'a', sets: [{ w: 50, r: 5, done: true }] }] } }, settings: {}, meta: { lastExport: null } };
  m.setItem('podhody.v1', JSON.stringify(old));
  const st = createStore(m);
  assert.equal(st.state.workouts['2026-01-02'].u, 0);
  assert.deepEqual(st.state.gone, {});
});

// ───────── движок синхронизации ─────────
function device(gh, opts = {}) {
  const storage = memory();
  const store = createStore(storage);
  let applied = 0;
  const sync = createSync({ store, storage, fetch: gh.fetch, debounceMs: 1e9, onApplied: () => applied++, ...opts });
  return { store, storage, sync, get applied() { return applied; } };
}
const train = (d, date, w, r = 8) => {
  d.store.addItem(date, 'd1', 1);
  d.store.state.workouts[date].items.at(-1).sets[0] = { w, r, done: true };
  d.store.save();
  d.store.flush();
};

test('parseRepo и base64 с кириллицей', () => {
  assert.deepEqual(parseRepo(' me/podhody-data '), { owner: 'me', repo: 'podhody-data' });
  assert.deepEqual(parseRepo('https://github.com/me/podhody-data.git/'), { owner: 'me', repo: 'podhody-data' });
  assert.equal(parseRepo('podhody-data'), null);
  assert.equal(parseRepo('a b/c'), null);
  const s = 'Жим лёжа 62,5×8 💪'.repeat(5000);
  assert.equal(b64dec(b64enc(s)), s);
});

test('подключение: пустое облако → файл создаётся; токен в данные и экспорт не попадает', async () => {
  const gh = createMockGithub();
  const d = device(gh);
  train(d, '2026-12-01', 60);
  await d.sync.connect('me/podhody-data', 'tok');
  assert.equal(d.sync.status.state, 'idle');
  const remote = gh.state.files['data.json'];
  assert.ok(remote);
  assert.ok(JSON.parse(remote.text).workouts['2026-12-01']);
  assert.equal(remote.text.includes('tok'), false);
  assert.equal(JSON.stringify(d.store.state).includes('tok'), false);
  assert.ok(d.storage.getItem('podhody.sync.v1').includes('tok'), 'токен только в своём ключе');
});

test('два устройства: данные расходятся в обе стороны, лишних записей нет', async () => {
  const gh = createMockGithub();
  const A = device(gh);
  const B = device(gh);
  train(A, '2026-12-01', 60);
  await A.sync.connect('me/podhody-data', 'tok');
  train(B, '2026-12-02', 70);
  await B.sync.connect('me/podhody-data', 'tok');
  assert.deepEqual(Object.keys(B.store.state.workouts).sort(), ['2026-12-01', '2026-12-02']);
  assert.ok(B.applied >= 1);
  await A.sync.syncNow({ manual: true });
  assert.deepEqual(Object.keys(A.store.state.workouts).sort(), ['2026-12-01', '2026-12-02']);
  const puts = () => gh.state.calls.filter((c) => c.startsWith('PUT')).length;
  const before = puts();
  await A.sync.syncNow({ manual: true });
  await B.sync.syncNow({ manual: true });
  assert.equal(puts(), before, 'когда всё совпало, в облако ничего не пишется');
});

test('удаление и правка доходят до другого устройства', async () => {
  const gh = createMockGithub();
  const A = device(gh);
  const B = device(gh);
  train(A, '2026-12-01', 60);
  train(A, '2026-12-02', 65);
  await A.sync.connect('me/podhody-data', 'tok');
  await B.sync.connect('me/podhody-data', 'tok');
  await wait(3);
  A.store.deleteWorkout('2026-12-01');
  A.store.flush();
  await wait(3);
  B.store.state.workouts['2026-12-02'].items[0].sets[0].w = 67.5;
  B.store.save();
  B.store.flush();
  await A.sync.syncNow({ manual: true });
  await B.sync.syncNow({ manual: true });
  await A.sync.syncNow({ manual: true });
  for (const d of [A, B]) {
    assert.equal(d.store.state.workouts['2026-12-01'], undefined);
    assert.equal(d.store.state.workouts['2026-12-02'].items[0].sets[0].w, 67.5);
  }
});

test('конфликт записи (409): повторяет с новой версией и ничего не теряет', async () => {
  const gh = createMockGithub();
  const A = device(gh);
  const B = device(gh);
  train(A, '2026-12-01', 60);
  await A.sync.connect('me/podhody-data', 'tok');
  await B.sync.connect('me/podhody-data', 'tok');
  train(B, '2026-12-03', 80);
  // между чтением и записью у B успевает записать A
  const orig = gh.fetch;
  let injected = false;
  B.sync = createSync({
    store: B.store,
    storage: B.storage,
    debounceMs: 1e9,
    fetch: async (url, init) => {
      if (!injected && init?.method === 'PUT') {
        injected = true;
        train(A, '2026-12-02', 70);
        await A.sync.syncNow({ manual: true });
      }
      return orig(url, init);
    },
  });
  await B.sync.syncNow({ manual: true });
  assert.ok(injected);
  assert.equal(B.sync.status.state, 'idle');
  const keys = Object.keys(JSON.parse(gh.state.files['data.json'].text).workouts);
  assert.deepEqual(keys, ['2026-12-01', '2026-12-02', '2026-12-03']);
});

test('нет сети: статус «offline», правки живы; потом отправляются', async () => {
  const gh = createMockGithub();
  const d = device(gh);
  await d.sync.connect('me/podhody-data', 'tok');
  gh.state.down = true;
  train(d, '2026-12-01', 60);
  const st = await d.sync.syncNow({ manual: true });
  assert.equal(st.state, 'offline');
  assert.ok(d.store.state.workouts['2026-12-01']);
  gh.state.down = false;
  assert.equal((await d.sync.syncNow({ manual: true })).state, 'idle');
  assert.ok(JSON.parse(gh.state.files['data.json'].text).workouts['2026-12-01']);
});

test('плохой токен, чужой репозиторий, публичный репозиторий', async () => {
  const gh = createMockGithub();
  const d = device(gh);
  await assert.rejects(d.sync.connect('me/podhody-data', 'wrong'), (e) => e instanceof SyncError && e.kind === 'auth');
  assert.equal(d.sync.connected, false);
  await assert.rejects(d.sync.connect('me/other', 'tok'), (e) => e.kind === 'notfound');
  await assert.rejects(d.sync.connect('plain', 'tok'), (e) => e.kind === 'input');
  gh.state.isPrivate = false;
  await assert.rejects(d.sync.connect('me/podhody-data', 'tok'), (e) => e.kind === 'public');
  assert.equal(d.storage.getItem('podhody.sync.v1'), null, 'неудачное подключение ничего не сохраняет');
});

test('токен отозвали: ошибка, повторы не сыплются, после смены токена работает', async () => {
  const gh = createMockGithub();
  const d = device(gh);
  await d.sync.connect('me/podhody-data', 'tok');
  gh.state.failNext = { status: 401 };
  assert.equal((await d.sync.syncNow()).kind, 'auth');
  const n = gh.state.calls.length;
  await d.sync.syncNow(); // заблокировано, пока не вмешается человек
  assert.equal(gh.state.calls.length, n);
  const st = await d.sync.setToken('tok');
  assert.equal(st.state, 'idle');
});

test('файл в облаке повреждён: не перезаписываем', async () => {
  const gh = createMockGithub({ files: { 'data.json': { text: '{"oops":', sha: 'x1' } } });
  const d = device(gh);
  train(d, '2026-12-01', 60);
  await assert.rejects(d.sync.connect('me/podhody-data', 'tok'), (e) => e.kind === 'data');
  assert.equal(gh.state.files['data.json'].text, '{"oops":');
  assert.equal(gh.state.calls.some((c) => c.startsWith('PUT')), false);
});

test('пока человек вводит данные, чужие правки не подставляются', async () => {
  const gh = createMockGithub();
  const A = device(gh);
  let typing = true;
  const B = device(gh, { busy: () => typing });
  train(A, '2026-12-01', 60);
  await A.sync.connect('me/podhody-data', 'tok');
  await B.sync.connect('me/podhody-data', 'tok');
  assert.equal(B.store.state.workouts['2026-12-01'], undefined, 'пока вводит — не трогаем');
  assert.equal(B.sync.status.hasDeferred, true);
  typing = false;
  await B.sync.syncNow({ manual: true });
  assert.ok(B.store.state.workouts['2026-12-01']);
});

// ───────── текст для тренера ─────────
test('текст для тренера: только выполненные подходы, тоннаж, заметка; пустой план', () => {
  const ex = new Map([['d1', { name: 'Жим штанги лёжа' }], ['d5', { name: 'Подтягивания' }]]);
  const wk = {
    note: 'Лёгкий день',
    items: [
      { id: 'a', exId: 'd1', sets: sets([60, 8], [62.5, 6], [62.5, null, false]) },
      { id: 'b', exId: 'd5', sets: sets([null, 10]) },
      { id: 'c', exId: 'd1', sets: sets([20, 10, false]) },
    ],
  };
  const t = workoutText('2026-12-18', wk, ex).replace(/\u00a0/g, ' ');
  assert.equal(t, ['Тренировка: пятница, 18 декабря 2026', '', '1. Жим штанги лёжа — 60×8, 62,5×6', '2. Подтягивания — 10 повт.', '', 'Подходов: 3 · Тоннаж: 855 кг', '', 'Заметка: Лёгкий день'].join('\n'));
  const plan = { note: '', items: [{ id: 'a', exId: 'd1', sets: sets([60, 8, false]) }, { id: 'b', exId: 'd5', sets: sets([null, null, false]) }] };
  const p = workoutText('2026-12-18', plan, ex);
  assert.ok(p.startsWith('План тренировки'));
  assert.ok(p.includes('1. Жим штанги лёжа — 60×8') && p.includes('2. Подтягивания'));
  assert.equal(p.includes('Тоннаж'), false);
});

test('«Удалить все данные» с облаком: пустота доходит до другого устройства; импорт старой копии без меток', async () => {
  const gh = createMockGithub();
  const A = device(gh);
  const B = device(gh);
  train(A, '2026-12-01', 60);
  train(A, '2026-12-02', 65);
  await A.sync.connect('me/podhody-data', 'tok');
  await B.sync.connect('me/podhody-data', 'tok');
  assert.equal(Object.keys(B.store.state.workouts).length, 2);
  await wait(3);
  A.store.reset();
  await A.sync.syncNow({ manual: true });
  assert.deepEqual(JSON.parse(gh.state.files['data.json'].text).workouts, {});
  await B.sync.syncNow({ manual: true });
  assert.deepEqual(Object.keys(B.store.state.workouts), []);
  // восстановление из старой копии (формат первой версии, без меток времени) побеждает удаление
  await wait(3);
  const legacy = { v: 1, exercises: [{ id: 'd1', name: 'Жим штанги лёжа', group: 'Грудь' }], workouts: { '2026-12-01': { note: '', items: [{ id: 'q', exId: 'd1', sets: [{ w: 60, r: 8, done: true }] }] } }, settings: {}, meta: { lastExport: null } };
  A.store.replace(normalize(legacy), { restamp: true });
  await A.sync.syncNow({ manual: true });
  await B.sync.syncNow({ manual: true });
  assert.deepEqual(Object.keys(B.store.state.workouts), ['2026-12-01']);
});
