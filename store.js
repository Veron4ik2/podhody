// Хранилище: один JSON-документ в localStorage + операции над ним.
// Это рабочая копия на телефоне. Главная копия — в облаке (js/sync.js), если оно подключено;
// без облака данные живут только здесь, и резервная копия — экспорт в «Ещё».

export const GROUPS = ['Грудь', 'Спина', 'Ноги', 'Плечи', 'Бицепс', 'Трицепс', 'Пресс', 'Другое'];
const KEY = 'podhody.v1';
const SAVE_DELAY_MS = 250;

export const uid = () =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

const DEFAULT_EXERCISES = [
  ['Жим штанги лёжа', 'Грудь'],
  ['Жим гантелей на наклонной', 'Грудь'],
  ['Разводка гантелей', 'Грудь'],
  ['Становая тяга', 'Спина'],
  ['Подтягивания', 'Спина'],
  ['Тяга штанги в наклоне', 'Спина'],
  ['Тяга верхнего блока', 'Спина'],
  ['Тяга нижнего блока', 'Спина'],
  ['Приседания со штангой', 'Ноги'],
  ['Жим ногами', 'Ноги'],
  ['Румынская тяга', 'Ноги'],
  ['Выпады с гантелями', 'Ноги'],
  ['Сгибание ног лёжа', 'Ноги'],
  ['Подъём на носки стоя', 'Ноги'],
  ['Жим штанги стоя', 'Плечи'],
  ['Жим гантелей сидя', 'Плечи'],
  ['Махи гантелей в стороны', 'Плечи'],
  ['Обратные разведения', 'Плечи'],
  ['Подъём штанги на бицепс', 'Бицепс'],
  ['Молотковые сгибания', 'Бицепс'],
  ['Французский жим', 'Трицепс'],
  ['Разгибания на блоке', 'Трицепс'],
  ['Отжимания на брусьях', 'Трицепс'],
  ['Скручивания', 'Пресс'],
  ['Подъём ног в висе', 'Пресс'],
  ['Планка', 'Пресс'],
];

export const DEFAULT_SETTINGS = { restSec: 90, autoRest: true, wakeLock: true };

// u — время последнего изменения (мс). По нему при синхронизации побеждает более свежая версия.
// gone — «надгробия»: что и когда удалили (ключ — дата тренировки или `x:<id упражнения>`),
// иначе удалённое на одном устройстве вернулось бы с другого.
export function freshState() {
  return {
    v: 1,
    exercises: DEFAULT_EXERCISES.map(([name, group], i) => ({ id: `d${i + 1}`, name, group, u: 0 })),
    workouts: {},
    gone: {},
    settings: { ...DEFAULT_SETTINGS },
    meta: { lastExport: null, settingsU: 0 },
  };
}

const num = (x) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= 9999 ? x : null);
const stampOf = (x) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : 0);

/** Проверяет и чистит данные (из хранилища или импортированного файла). Не годится → null. */
export function normalize(raw) {
  if (!raw || typeof raw !== 'object' || raw.v !== 1) return null;
  if (!Array.isArray(raw.exercises) || !raw.workouts || typeof raw.workouts !== 'object' || Array.isArray(raw.workouts)) return null;

  const exercises = [];
  const ids = new Set();
  for (const e of raw.exercises) {
    if (!e || typeof e.id !== 'string' || typeof e.name !== 'string' || ids.has(e.id)) continue;
    const name = e.name.trim().slice(0, 80);
    if (!name) continue;
    ids.add(e.id);
    exercises.push({ id: e.id, name, group: GROUPS.includes(e.group) ? e.group : 'Другое', u: stampOf(e.u) });
  }

  const workouts = {};
  for (const [date, w] of Object.entries(raw.workouts)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !w || !Array.isArray(w.items)) continue;
    const items = [];
    for (const it of w.items) {
      if (!it || !ids.has(it.exId)) continue;
      const sets = (Array.isArray(it.sets) ? it.sets : []).map((s) => ({ w: num(s?.w), r: num(s?.r), done: s?.done === true }));
      items.push({ id: typeof it.id === 'string' ? it.id : uid(), exId: it.exId, sets });
    }
    if (items.length) workouts[date] = { note: typeof w.note === 'string' ? w.note.slice(0, 2000) : '', items, u: stampOf(w.u) };
  }

  const gone = {};
  if (raw.gone && typeof raw.gone === 'object' && !Array.isArray(raw.gone)) {
    for (const [key, t] of Object.entries(raw.gone)) {
      if (/^(\d{4}-\d{2}-\d{2}|x:.{1,100})$/.test(key) && stampOf(t)) gone[key] = t;
    }
  }

  const s = raw.settings || {};
  const settings = {
    restSec: Number.isInteger(s.restSec) && s.restSec >= 10 && s.restSec <= 900 ? s.restSec : DEFAULT_SETTINGS.restSec,
    autoRest: typeof s.autoRest === 'boolean' ? s.autoRest : DEFAULT_SETTINGS.autoRest,
    wakeLock: typeof s.wakeLock === 'boolean' ? s.wakeLock : DEFAULT_SETTINGS.wakeLock,
  };
  const lastExport = typeof raw.meta?.lastExport === 'string' ? raw.meta.lastExport : null;
  return { v: 1, exercises, workouts, gone, settings, meta: { lastExport, settingsU: stampOf(raw.meta?.settingsU) } };
}

// ───────── слепок для поиска изменений ─────────
// Интерфейс правит объекты состояния напрямую (s.w = …) и зовёт save(). Чтобы не отмечать время
// изменения в каждом обработчике, при записи сравниваем текущие данные со слепком прошлой записи.
const wJson = (w) => JSON.stringify([w.note, w.items]);
const xJson = (e) => JSON.stringify([e.name, e.group]);
function takeSnap(st) {
  return {
    w: new Map(Object.entries(st.workouts).map(([d, w]) => [d, wJson(w)])),
    x: new Map(st.exercises.map((e) => [e.id, xJson(e)])),
    s: JSON.stringify(st.settings),
  };
}
const maxGone = (a = {}, b = {}) => {
  const out = { ...a };
  for (const [k, t] of Object.entries(b)) out[k] = Math.max(out[k] || 0, t);
  return out;
};

export function createStore(storage) {
  let state = load();
  let snap = takeSnap(state);
  let timer = null;
  let rev = 0;
  const api = { onError: () => {}, onChange: null };

  function load() {
    let raw = null;
    try {
      raw = storage.getItem(KEY);
      if (raw) {
        const n = normalize(JSON.parse(raw));
        if (n) return n;
      }
    } catch {
      /* ниже сохраним копию битых данных */
    }
    if (raw) {
      // Не затираем то, что не смогли прочитать: откладываем копию в отдельный ключ.
      try {
        storage.setItem(`${KEY}.corrupt`, raw);
      } catch {
        /* нет места — ничего не поделать */
      }
    }
    return freshState();
  }

  function persist() {
    try {
      storage.setItem(KEY, JSON.stringify(state));
    } catch (e) {
      api.onError(e);
    }
  }

  /** Отмечает время изменения у того, что поменялось с прошлой записи, и «надгробия» у удалённого. */
  function stamp() {
    const t = Date.now();
    const next = (prev) => Math.max(t, (prev || 0) + 1);
    state.gone ||= {};
    for (const [d, w] of Object.entries(state.workouts)) {
      const j = wJson(w);
      if (snap.w.get(d) !== j) {
        w.u = next(w.u);
        snap.w.set(d, j);
      }
    }
    for (const d of [...snap.w.keys()]) {
      if (!(d in state.workouts)) {
        state.gone[d] = next(state.gone[d]);
        snap.w.delete(d);
      }
    }
    for (const e of state.exercises) {
      const j = xJson(e);
      if (snap.x.get(e.id) !== j) {
        e.u = next(e.u);
        snap.x.set(e.id, j);
      }
    }
    const have = new Set(state.exercises.map((e) => e.id));
    for (const id of [...snap.x.keys()]) {
      if (!have.has(id)) {
        state.gone[`x:${id}`] = next(state.gone[`x:${id}`]);
        snap.x.delete(id);
      }
    }
    const sj = JSON.stringify(state.settings);
    if (sj !== snap.s) {
      state.meta.settingsU = next(state.meta.settingsU);
      snap.s = sj;
    }
  }

  function write() {
    timer = null;
    stamp();
    persist();
    rev++;
    api.onChange?.();
  }

  // Геттеры нельзя класть в Object.assign: он копирует значение на момент вызова, и api.state
  // навсегда остался бы старым объектом (после импорта или подстановки из облака интерфейс видел бы прежние данные).
  Object.defineProperties(api, {
    state: { get: () => state },
    /** Растёт при каждой записи пользовательских правок: по нему синхронизация замечает, что данные менялись. */
    rev: { get: () => rev },
    /** Есть правка, которая ещё не записана (ждёт 250 мс). */
    pending: { get: () => timer != null },
  });

  Object.assign(api, {
    /** Сколько места занимает копия на телефоне, в байтах. */
    bytes() {
      try {
        const s = storage.getItem(KEY) || '';
        return globalThis.TextEncoder ? new TextEncoder().encode(s).length : s.length;
      } catch {
        return 0;
      }
    },
    /** Подставляет данные, пришедшие из облака. Это не правка пользователя: ни меток, ни повторной отправки. */
    adopt(next) {
      clearTimeout(timer);
      timer = null;
      state = next;
      snap = takeSnap(state);
      persist();
    },
    /** Отложенная запись: при наборе текста не пишем на каждую букву. */
    save() {
      if (timer == null) timer = setTimeout(write, SAVE_DELAY_MS);
    },
    /** Записать немедленно (при сворачивании приложения). */
    flush() {
      if (timer != null) {
        clearTimeout(timer);
        write();
      }
    },
    /** Заменяет все данные (импорт). Прежнее состояние откладываем в запасной ключ — на случай ошибки. */
    replace(next, { keepPrev = true, restamp = false } = {}) {
      if (keepPrev) {
        try {
          storage.setItem(`${KEY}.prev`, JSON.stringify(state));
        } catch {
          /* нет места — не страшно */
        }
      }
      next.gone = maxGone(state.gone, next.gone);
      if (restamp) {
        // импорт копии: всё из файла считается свежим, чтобы при синхронизации победило оно
        const t = Date.now();
        for (const w of Object.values(next.workouts)) w.u = t;
        for (const e of next.exercises) e.u = t;
        next.meta.settingsU = t;
      }
      state = next;
      clearTimeout(timer);
      write(); // слепок ещё от старых данных: разницу (изменённое и удалённое) write() отметит сам
    },
    /** «Удалить все данные»: запасной копии не оставляем. */
    reset() {
      api.replace(freshState(), { keepPrev: false });
      try {
        storage.removeItem?.(`${KEY}.prev`);
        storage.removeItem?.(`${KEY}.corrupt`);
      } catch {
        /* ок */
      }
    },

    // ── упражнения ──
    exerciseById(id) {
      return state.exercises.find((e) => e.id === id);
    },
    findExerciseByName(name, exceptId = null) {
      const n = name.trim().toLowerCase();
      return state.exercises.find((e) => e.id !== exceptId && e.name.toLowerCase() === n);
    },
    addExercise(name, group) {
      const ex = { id: uid(), name: name.trim().slice(0, 80), group: GROUPS.includes(group) ? group : 'Другое' };
      state.exercises.push(ex);
      api.save();
      return ex;
    },
    updateExercise(id, { name, group }) {
      const ex = api.exerciseById(id);
      if (!ex) return;
      if (name != null) ex.name = name.trim().slice(0, 80);
      if (group != null && GROUPS.includes(group)) ex.group = group;
      api.save();
    },
    /** Удаляет упражнение вместе со всеми записями по нему. */
    removeExercise(id) {
      state.exercises = state.exercises.filter((e) => e.id !== id);
      for (const [date, wk] of Object.entries(state.workouts)) {
        wk.items = wk.items.filter((it) => it.exId !== id);
        if (!wk.items.length) delete state.workouts[date];
      }
      api.save();
    },
    countSets(exId) {
      let n = 0;
      for (const wk of Object.values(state.workouts)) for (const it of wk.items) if (it.exId === exId) n += it.sets.length;
      return n;
    },

    // ── тренировки ──
    /** Добавляет упражнение в тренировку дня. defaultSets — сколько пустых подходов создать. */
    addItem(date, exId, defaultSets = 3) {
      const wk = (state.workouts[date] ||= { note: '', items: [] });
      const n = Math.max(1, Math.min(8, defaultSets));
      const item = { id: uid(), exId, sets: Array.from({ length: n }, () => ({ w: null, r: null, done: false })) };
      wk.items.push(item);
      api.save();
      return item;
    },
    removeItem(date, itemId) {
      const wk = state.workouts[date];
      if (!wk) return;
      wk.items = wk.items.filter((it) => it.id !== itemId);
      if (!wk.items.length) delete state.workouts[date];
      api.save();
    },
    moveItem(date, itemId, dir) {
      const items = state.workouts[date]?.items;
      if (!items) return;
      const i = items.findIndex((it) => it.id === itemId);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= items.length) return;
      [items[i], items[j]] = [items[j], items[i]];
      api.save();
    },
    /** Копирует упражнения и значения подходов в другой день; галочки не переносятся. */
    copyWorkout(fromDate, toDate) {
      const src = state.workouts[fromDate];
      if (!src) return;
      state.workouts[toDate] = {
        note: '',
        items: src.items.map((it) => ({
          id: uid(),
          exId: it.exId,
          sets: it.sets.map((s) => ({ w: s.w, r: s.r, done: false })),
        })),
      };
      api.save();
    },
    deleteWorkout(date) {
      delete state.workouts[date];
      api.save();
    },
    markExported(iso) {
      state.meta.lastExport = iso;
      api.save();
    },
  });
  return api;
}

// ───────── экспорт ─────────
export function toJSON(state) {
  return JSON.stringify({ app: 'podhody', exportedAt: new Date().toISOString(), ...state }, null, 2);
}

const csvCell = (v) => {
  const s = String(v ?? '');
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
/** CSV для Excel (RU): разделитель «;», запятая в дробных числах, BOM для кириллицы. */
export function toCSV(state) {
  const ex = new Map(state.exercises.map((e) => [e.id, e]));
  const rows = [['Дата', 'Упражнение', 'Группа', 'Подход', 'Вес, кг', 'Повторы', 'Выполнен']];
  for (const date of Object.keys(state.workouts).sort()) {
    for (const it of state.workouts[date].items) {
      it.sets.forEach((s, i) => {
        rows.push([date, ex.get(it.exId)?.name, ex.get(it.exId)?.group, i + 1, s.w == null ? '' : String(s.w).replace('.', ','), s.r ?? '', s.done ? 1 : 0]);
      });
    }
  }
  return '\ufeff' + rows.map((r) => r.map(csvCell).join(';')).join('\r\n');
}
