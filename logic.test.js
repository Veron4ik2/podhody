import test from 'node:test';
import assert from 'node:assert/strict';
import {
  toKey, fromKey, addDays, weekStart, daysBetween, monthGrid, parseNum, fmtNum, fmtSet, fmtLong, fmtDay,
  e1rm, suggest, lastSession, exerciseSeries, weeklyBuckets, rangeStats, groupSets, personalRecords,
  workoutStats, niceScale, dayNumber,
} from '../js/calc.js';
import { createStore, normalize, freshState, toCSV, toJSON } from '../js/store.js';

const set = (w, r, done = true) => ({ w, r, done });
const memory = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), _m: m };
};

test('даты: локальные ключи, понедельник, сетка месяца', () => {
  assert.equal(toKey(new Date(2026, 11, 18, 23, 59)), '2026-12-18'); // не уезжает в UTC
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(weekStart('2026-12-18'), '2026-12-14'); // пятница → понедельник
  assert.equal(weekStart('2026-12-20'), '2026-12-14'); // воскресенье
  assert.equal(weekStart('2026-12-14'), '2026-12-14');
  assert.equal(daysBetween('2026-03-28', '2026-03-30'), 2);
  assert.equal(dayNumber('1970-01-02'), 1);
  const g = monthGrid(2026, 11); // декабрь 2026 начинается во вторник
  assert.equal(g[0][0].key, '2026-11-30');
  assert.equal(g[0][0].inMonth, false);
  assert.equal(g[0][1].key, '2026-12-01');
  assert.equal(g.at(-1)[6].key >= '2026-12-31', true);
  assert.ok(g.every((w) => w.length === 7));
  assert.equal(monthGrid(2027, 1).length, 4); // февраль 2027: с понедельника 1-го ровно 4 недели
  assert.equal(monthGrid(2026, 1).length, 5); // февраль 2026 начинается в воскресенье → 5 недель
});

test('подписи дат', () => {
  assert.equal(fmtLong('2026-12-18'), 'пятница, 18 декабря');
  assert.equal(fmtDay('2026-12-08', new Date(2026, 11, 18)), '8 дек');
  assert.equal(fmtDay('2025-12-08', new Date(2026, 11, 18)), '8 дек 2025');
});

test('ввод чисел', () => {
  assert.equal(parseNum('62,5'), 62.5);
  assert.equal(parseNum(' 60 '), 60);
  assert.equal(parseNum('62.'), 62);
  assert.equal(parseNum(''), null);
  assert.equal(parseNum('abc'), null);
  assert.equal(parseNum('-5'), null);
  assert.equal(parseNum('1e3'), null);
  assert.equal(parseNum('100000'), null);
  assert.equal(parseNum('0'), 0);
  assert.equal(fmtNum(62.5), '62,5');
  assert.equal(fmtNum(60), '60');
  assert.equal(fmtNum(null), '');
  assert.equal(fmtSet(set(60, 8)), '60×8');
  assert.equal(fmtSet(set(null, 12)), '12 повт.');
});

test('расчётный 1ПМ (Эпли)', () => {
  assert.equal(e1rm(100, 1), 100);
  assert.ok(Math.abs(e1rm(100, 5) - 116.6667) < 1e-3);
  assert.equal(e1rm(100, 13), null);
  assert.equal(e1rm(0, 10), null);
  assert.equal(e1rm(null, 10), null);
});

test('подсказка для пустых полей подхода', () => {
  const last = [set(60, 8), set(60, 8), set(57.5, 7)];
  // нет выполненных → берём тот же по счёту подход прошлой тренировки
  let sets = [{ w: null, r: null, done: false }, { w: null, r: null, done: false }, { w: null, r: null, done: false }];
  assert.deepEqual(suggest(sets, 0, last), { w: 60, r: 8 });
  assert.deepEqual(suggest(sets, 2, last), { w: 57.5, r: 7 });
  // первый подход сделан тяжелее прошлого → второй предлагаем по нему, а не по прошлой тренировке
  sets = [set(65, 8), { w: null, r: null, done: false }];
  assert.deepEqual(suggest(sets, 1, last), { w: 65, r: 8 });
  // введённое не затирается
  sets = [{ w: 70, r: null, done: false }];
  assert.deepEqual(suggest(sets, 0, last), { w: 70, r: 8 });
  // прошлых нет и предыдущий не выполнен → цепочка подсказок
  sets = [{ w: 40, r: 10, done: false }, { w: null, r: null, done: false }];
  assert.deepEqual(suggest(sets, 1, null), { w: 40, r: 10 });
  assert.deepEqual(suggest([{ w: null, r: null, done: false }], 0, null), { w: null, r: null });
  // прошлый раз короче: берём последний подход
  assert.deepEqual(suggest([{ w: null, r: null }, { w: null, r: null }, { w: null, r: null }, { w: null, r: null }], 3, last), { w: 57.5, r: 7 });
});

const sample = () => ({
  '2026-12-01': { note: '', items: [{ id: 'a', exId: 'bench', sets: [set(60, 8), set(60, 8), set(60, 6, false)] }] },
  '2026-12-08': { note: '', items: [{ id: 'b', exId: 'bench', sets: [set(62.5, 8), set(62.5, 7)] }, { id: 'c', exId: 'squat', sets: [set(100, 5)] }] },
  '2026-12-15': { note: '', items: [{ id: 'd', exId: 'bench', sets: [set(65, 5)] }, { id: 'e', exId: 'pull', sets: [set(null, 10), set(0, 8)] }] },
  '2026-12-16': { note: '', items: [{ id: 'f', exId: 'bench', sets: [set(100, 1, false)] }] }, // запланирована, не выполнена
});

test('объём и подходы тренировки считают только выполненные', () => {
  const w = sample();
  assert.deepEqual(workoutStats(w['2026-12-01']), { sets: 2, volume: 960 });
  assert.deepEqual(workoutStats(w['2026-12-16']), { sets: 0, volume: 0 });
});

test('последняя тренировка с упражнением', () => {
  const w = sample();
  assert.equal(lastSession(w, 'bench', '2026-12-08').date, '2026-12-01');
  assert.equal(lastSession(w, 'bench', '2026-12-08').sets.length, 2);
  assert.equal(lastSession(w, 'bench', '2026-12-01'), null);
  assert.equal(lastSession(w, 'bench', '2026-12-31').date, '2026-12-15'); // 16-е не выполнено — пропускаем
});

test('серия по упражнению', () => {
  const s = exerciseSeries(sample(), 'bench');
  assert.deepEqual(s.map((p) => p.date), ['2026-12-01', '2026-12-08', '2026-12-15']);
  assert.equal(s[0].volume, 960);
  assert.equal(s[1].maxW, 62.5);
  assert.equal(s[2].maxW, 65);
  assert.ok(Math.abs(s[2].e1rm - 65 * (1 + 5 / 30)) < 1e-9);
  const pull = exerciseSeries(sample(), 'pull')[0];
  assert.equal(pull.maxW, 0); // со своим весом
  assert.equal(pull.maxR, 10);
  assert.equal(pull.e1rm, null);
});

test('недели, периоды, группы, рекорды', () => {
  const w = sample();
  const b = weeklyBuckets(w, '2026-12-18', 3);
  assert.deepEqual(b.map((x) => x.start), ['2026-11-30', '2026-12-07', '2026-12-14']);
  assert.deepEqual(b.map((x) => x.workouts), [1, 1, 1]);
  assert.equal(b[1].sets, 3);
  assert.deepEqual(rangeStats(w, '2026-12-01', '2026-12-08'), { workouts: 2, sets: 5, volume: 960 + 62.5 * 15 + 500 });
  const exById = new Map([['bench', { group: 'Грудь' }], ['squat', { group: 'Ноги' }], ['pull', { group: 'Спина' }]]);
  const g = groupSets(w, exById, '2026-12-01', '2026-12-31');
  assert.equal(g.get('Грудь'), 5);
  assert.equal(g.get('Ноги'), 1);
  assert.equal(g.get('Спина'), 2);
  const exs = [{ id: 'bench', name: 'Жим' }, { id: 'squat', name: 'Присед' }, { id: 'pull', name: 'Подтяг' }, { id: 'none', name: 'Нет данных' }];
  const pr = personalRecords(w, exs);
  assert.equal(pr.length, 3);
  assert.equal(pr[0].ex.id, 'bench'); // свежие сверху (15 дек)
  assert.equal(pr[0].bestW.w, 65);
  assert.equal(pr.find((p) => p.ex.id === 'squat').bestW.w, 100);
});

test('шкала осей', () => {
  const s = niceScale(0, 37, 4);
  assert.equal(s.min, 0);
  assert.ok(s.max >= 37);
  assert.ok(s.ticks.length >= 3 && s.ticks.length <= 7);
  const l = niceScale(58.5, 66, 4);
  assert.ok(l.min <= 58.5 && l.max >= 66);
  const flat = niceScale(5, 5, 4);
  assert.ok(flat.min < 5 && flat.max > 5);
  assert.equal(niceScale(0, 1, 4).max, 1);
});

test('хранилище: добавление, перенос, удаление', () => {
  const st = createStore(memory());
  const ex = st.state.exercises[0];
  const it = st.addItem('2026-12-18', ex.id, 4);
  assert.equal(it.sets.length, 4);
  st.addItem('2026-12-18', st.state.exercises[1].id);
  st.moveItem('2026-12-18', it.id, 1);
  assert.equal(st.state.workouts['2026-12-18'].items[1].id, it.id);
  st.moveItem('2026-12-18', it.id, 1); // дальше некуда — без эффекта
  assert.equal(st.state.workouts['2026-12-18'].items[1].id, it.id);

  it.sets[0] = set(50, 10);
  st.copyWorkout('2026-12-18', '2026-12-20');
  const copy = st.state.workouts['2026-12-20'];
  assert.equal(copy.items.length, 2);
  assert.equal(copy.items.find((x) => x.exId === ex.id).sets[0].w, 50);
  assert.equal(copy.items.find((x) => x.exId === ex.id).sets[0].done, false); // галочки не копируются
  assert.notEqual(copy.items[0].id, st.state.workouts['2026-12-18'].items[0].id);

  st.removeItem('2026-12-20', copy.items[0].id);
  st.removeItem('2026-12-20', copy.items[0].id);
  assert.equal(st.state.workouts['2026-12-20'], undefined); // пустой день исчезает

  st.removeExercise(ex.id);
  assert.equal(st.state.exercises.find((e) => e.id === ex.id), undefined);
  assert.equal(st.state.workouts['2026-12-18'].items.length, 1);
});

test('хранилище: запись и чтение, отложенная запись, битые данные', async () => {
  const mem = memory();
  const a = createStore(mem);
  a.addItem('2026-12-18', a.state.exercises[0].id);
  a.flush();
  const b = createStore(mem);
  assert.equal(b.state.workouts['2026-12-18'].items.length, 1);

  // flush без изменений — ничего не ломает
  b.flush();

  mem.setItem('podhody.v1', '{ это не json');
  const c = createStore(mem);
  assert.equal(c.state.exercises.length > 0, true);
  assert.equal(mem.getItem('podhody.v1.corrupt'), '{ это не json'); // копия сохранена
});

test('нормализация и импорт чужих/испорченных данных', () => {
  assert.equal(normalize(null), null);
  assert.equal(normalize({ v: 2 }), null);
  assert.equal(normalize({ v: 1, exercises: [], workouts: [] }), null);
  const n = normalize({
    v: 1,
    exercises: [{ id: 'x', name: ' Жим ', group: 'Нет такой' }, { id: 'x', name: 'дубль' }, { id: 'y', name: '' }],
    workouts: {
      '2026-12-01': { items: [{ id: 'i', exId: 'x', sets: [{ w: '60', r: 8, done: 'yes' }, { w: 62.5, r: -1, done: true }] }, { exId: 'нет', sets: [] }] },
      'мусор': { items: [] },
      '2026-12-02': { items: [] },
    },
    settings: { restSec: 5, autoRest: 'да' },
  });
  assert.equal(n.exercises.length, 1);
  assert.equal(n.exercises[0].name, 'Жим');
  assert.equal(n.exercises[0].group, 'Другое');
  assert.deepEqual(Object.keys(n.workouts), ['2026-12-01']);
  const sets = n.workouts['2026-12-01'].items[0].sets;
  assert.deepEqual(sets[0], { w: null, r: 8, done: false });
  assert.deepEqual(sets[1], { w: 62.5, r: null, done: true });
  assert.equal(n.settings.restSec, 90);
  assert.equal(n.settings.autoRest, true);
});

test('экспорт: JSON возвращается обратно, CSV с BOM и запятой', () => {
  const st = createStore(memory());
  const item = st.addItem('2026-12-18', st.state.exercises[0].id, 1);
  item.sets[0] = set(62.5, 8);
  st.flush(); // запись отмечает время изменения тренировки (u), оно тоже должно пережить экспорт
  const back = normalize(JSON.parse(toJSON(st.state)));
  assert.deepEqual(back.workouts, st.state.workouts);
  const csv = toCSV(st.state);
  assert.ok(csv.startsWith('\ufeffДата;Упражнение;'));
  assert.ok(csv.includes('2026-12-18;Жим штанги лёжа;Грудь;1;62,5;8;1'));
});

test('начальное состояние валидно', () => {
  const s = freshState();
  assert.deepEqual(normalize(JSON.parse(JSON.stringify(s))), s);
  assert.equal(new Set(s.exercises.map((e) => e.name)).size, s.exercises.length);
});
