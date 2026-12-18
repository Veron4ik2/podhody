// Слияние двух копий данных (телефон ↔ облако). Чистые функции, без DOM и сети.
//
// Правило простое: у каждой тренировки и упражнения есть время последнего изменения `u`,
// побеждает более свежая версия; удаление — это «надгробие» в `gone` со своим временем.
// Так правки с двух устройств не затирают друг друга, пока меняются разные дни.

const ts = (x) => (Number.isFinite(x?.u) ? x.u : 0);
/** Из двух версий — более свежая. При равенстве — облачная, чтобы оба устройства пришли к одному результату. */
const newer = (local, remote) => (local && remote ? (ts(remote) >= ts(local) ? remote : local) : local || remote);
const clone = (x) => JSON.parse(JSON.stringify(x));

export function mergeStates(local, remote) {
  const gone = {};
  for (const src of [local.gone, remote.gone]) {
    for (const [k, t] of Object.entries(src || {})) gone[k] = Math.max(gone[k] || 0, t);
  }
  const dead = (key, obj) => gone[key] > 0 && gone[key] >= ts(obj);

  const lx = new Map(local.exercises.map((e) => [e.id, e]));
  const rx = new Map(remote.exercises.map((e) => [e.id, e]));
  const exercises = [];
  for (const id of new Set([...lx.keys(), ...rx.keys()])) {
    const e = newer(lx.get(id), rx.get(id));
    if (!dead(`x:${id}`, e)) exercises.push(clone(e));
  }
  const have = new Set(exercises.map((e) => e.id));

  const workouts = {};
  for (const d of [...new Set([...Object.keys(local.workouts), ...Object.keys(remote.workouts)])].sort()) {
    const w = newer(local.workouts[d], remote.workouts[d]);
    if (dead(d, w)) continue;
    // Упражнение могли удалить на другом устройстве — его подходов в тренировках быть не должно.
    const items = clone(w.items.filter((it) => have.has(it.exId)));
    if (items.length) workouts[d] = { note: w.note, items, u: ts(w) };
  }

  const lu = local.meta?.settingsU || 0;
  const ru = remote.meta?.settingsU || 0;
  const lastExport = [local.meta?.lastExport, remote.meta?.lastExport].filter(Boolean).sort().pop() ?? null;

  return {
    v: 1,
    exercises,
    workouts,
    gone,
    settings: clone(ru >= lu ? remote.settings : local.settings),
    meta: { lastExport, settingsU: Math.max(lu, ru) },
  };
}

const sortKeys = (v) => {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])]));
  return v;
};
const line = (v) => JSON.stringify(sortKeys(v));

/**
 * Текст файла data.json в облаке. Порядок ключей и упражнений фиксирован, каждая тренировка
 * на своей строке — в истории коммитов GitHub видно, какой день изменился.
 */
export function serialize(state) {
  const exercises = [...state.exercises]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((e) => ({ id: e.id, name: e.name, group: e.group, u: ts(e) }));
  const dates = Object.keys(state.workouts).sort();
  const gone = Object.fromEntries(Object.keys(state.gone || {}).sort().map((k) => [k, state.gone[k]]));
  const meta = { lastExport: state.meta?.lastExport ?? null, settingsU: state.meta?.settingsU || 0 };
  const rows = (list) => (list.length ? `\n${list.join(',\n')}\n` : '');
  return (
    [
      '{',
      '"app":"podhody","v":1,',
      `"settings":${line(state.settings)},`,
      `"meta":${line(meta)},`,
      `"gone":${line(gone)},`,
      `"exercises":[${rows(exercises.map((e) => `  ${line(e)}`))}],`,
      `"workouts":{${rows(dates.map((d) => `  ${JSON.stringify(d)}:${line({ ...state.workouts[d], u: ts(state.workouts[d]) })}`))}}`,
      '}',
    ].join('\n') + '\n'
  );
}

export const sameState = (a, b) => serialize(a) === serialize(b);
