// Чистые функции без доступа к DOM и хранилищу — их проще тестировать.
// Даты везде — строки 'YYYY-MM-DD' в ЛОКАЛЬНОМ времени (toISOString не используем:
// он переводит в UTC, и около полуночи день «съезжает»).

export const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
export const MONTHS_SHORT = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
export const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
export const DOW = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];
const WEEKDAYS_LONG = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];

// ───────── даты ─────────
const pad = (n) => String(n).padStart(2, '0');
export const toKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const fromKey = (k) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};
export const todayKey = () => toKey(new Date());
export const addDays = (k, n) => {
  const d = fromKey(k);
  d.setDate(d.getDate() + n);
  return toKey(d);
};
/** Разница в днях (b − a). Округляем: из-за перехода на летнее время сутки бывают 23/25 часов. */
export const daysBetween = (a, b) => Math.round((fromKey(b) - fromKey(a)) / 86400000);
/** Номер дня от эпохи — удобная числовая ось для графиков. */
export const dayNumber = (k) => Math.round(Date.UTC(...k.split('-').map((v, i) => (i === 1 ? v - 1 : +v))) / 86400000);
/** Понедельник недели, в которую попадает дата. */
export const weekStart = (k) => {
  const d = fromKey(k);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return toKey(d);
};
export const lastDayOfMonth = (year, month) => toKey(new Date(year, month + 1, 0));
export const firstDayOfMonth = (year, month) => toKey(new Date(year, month, 1));

/** Сетка месяца, неделя с понедельника: массив недель по 7 ячеек {key, inMonth}. */
export function monthGrid(year, month) {
  const last = lastDayOfMonth(year, month);
  let k = weekStart(firstDayOfMonth(year, month));
  const weeks = [];
  for (;;) {
    const week = [];
    for (let i = 0; i < 7; i++) {
      week.push({ key: k, inMonth: fromKey(k).getMonth() === month });
      k = addDays(k, 1);
    }
    weeks.push(week);
    if (week[6].key >= last) break;
  }
  return weeks;
}

export function fmtDay(k, now = new Date()) {
  const d = fromKey(k);
  const y = d.getFullYear() !== now.getFullYear() ? ` ${d.getFullYear()}` : '';
  return `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}${y}`;
}
export function fmtLong(k) {
  const d = fromKey(k);
  return `${WEEKDAYS_LONG[d.getDay()]}, ${d.getDate()} ${MONTHS_GEN[d.getMonth()]}`;
}

// ───────── числа ─────────
/** Разбор введённого числа: принимает запятую и точку. Пусто или мусор → null. */
export function parseNum(str) {
  const t = String(str ?? '').trim().replace(',', '.');
  if (t === '' || !/^\d*\.?\d*$/.test(t)) return null;
  const n = parseFloat(t);
  return Number.isFinite(n) && n <= 9999 ? n : null;
}
/** Число для поля ввода: без разделителей тысяч, запятая как десятичный знак. */
export const fmtNum = (n) => (n == null ? '' : String(Math.round(n * 100) / 100).replace('.', ','));

// ───────── подходы ─────────
/** Подход считается выполненным, если отмечен галочкой и в нём есть повторы. */
export const isDone = (s) => !!s && s.done === true && s.r > 0;
export const setVolume = (s) => (s.w || 0) * s.r;
export const fmtSet = (s) => (s.w > 0 ? `${fmtNum(s.w)}×${s.r}` : `${s.r} повт.`);

/** Расчётный максимум на 1 повторение по формуле Эпли. Для 13+ повторов оценка ненадёжна — null. */
export function e1rm(w, r) {
  if (!(w > 0) || !(r >= 1) || r > 12) return null;
  return r === 1 ? w : w * (1 + r / 30);
}

export function workoutStats(wk) {
  let sets = 0;
  let volume = 0;
  for (const it of wk.items) {
    for (const s of it.sets) {
      if (isDone(s)) {
        sets++;
        volume += setVolume(s);
      }
    }
  }
  return { sets, volume };
}
export const hasDone = (wk) => wk.items.some((it) => it.sets.some(isDone));

/** Последняя тренировка до даты beforeKey, где было это упражнение (только выполненные подходы). */
export function lastSession(workouts, exId, beforeKey) {
  const keys = Object.keys(workouts).filter((k) => k < beforeKey).sort().reverse();
  for (const k of keys) {
    const sets = [];
    for (const it of workouts[k].items) {
      if (it.exId === exId) sets.push(...it.sets.filter(isDone));
    }
    if (sets.length) return { date: k, sets };
  }
  return null;
}

/**
 * Что подставить в пустые поля подхода idx (серым плейсхолдером; по галочке попадает в запись).
 * Приоритет: введённое → предыдущий выполненный подход этого упражнения →
 * тот же по счёту подход прошлой тренировки → предыдущая подсказка.
 */
export function suggest(sets, idx, lastSets) {
  const s = sets[idx];
  const prev = idx > 0 ? sets[idx - 1] : null;
  let src = null;
  if (prev && isDone(prev)) src = prev;
  else if (lastSets && lastSets.length) src = lastSets[Math.min(idx, lastSets.length - 1)];
  else if (idx > 0) src = suggest(sets, idx - 1, lastSets);
  return { w: s.w ?? src?.w ?? null, r: s.r ?? src?.r ?? null };
}

// ───────── аналитика ─────────
/** По дням: лучшие значения упражнения за тренировку. Только выполненные подходы. */
export function exerciseSeries(workouts, exId) {
  const out = [];
  for (const date of Object.keys(workouts).sort()) {
    let any = false;
    let volume = 0;
    let maxR = 0;
    let bestSet = null;
    let e1 = null;
    let e1Set = null;
    for (const it of workouts[date].items) {
      if (it.exId !== exId) continue;
      for (const s of it.sets) {
        if (!isDone(s)) continue;
        any = true;
        const w = s.w || 0;
        volume += w * s.r;
        if (s.r > maxR) maxR = s.r;
        if (!bestSet || w > bestSet.w || (w === bestSet.w && s.r > bestSet.r)) bestSet = { w, r: s.r };
        const e = e1rm(w, s.r);
        if (e != null && (e1 == null || e > e1)) {
          e1 = e;
          e1Set = { w, r: s.r };
        }
      }
    }
    if (any) out.push({ date, maxW: bestSet.w, maxR, volume, e1rm: e1, bestSet, e1Set });
  }
  return out;
}

/** n недель (с понедельника), последняя — неделя даты endKey. Старые → новые. */
export function weeklyBuckets(workouts, endKey, n) {
  const endStart = weekStart(endKey);
  const buckets = [];
  for (let i = n - 1; i >= 0; i--) buckets.push({ start: addDays(endStart, -7 * i), workouts: 0, sets: 0, volume: 0 });
  const index = new Map(buckets.map((b, i) => [b.start, i]));
  for (const [k, wk] of Object.entries(workouts)) {
    const b = buckets[index.get(weekStart(k))];
    if (!b) continue;
    const st = workoutStats(wk);
    if (st.sets > 0) {
      b.workouts++;
      b.sets += st.sets;
      b.volume += st.volume;
    }
  }
  return buckets;
}

/** Сводка за период [fromKey, toKey] включительно. */
export function rangeStats(workouts, fromKey, toKey) {
  const r = { workouts: 0, sets: 0, volume: 0 };
  for (const [k, wk] of Object.entries(workouts)) {
    if (k < fromKey || k > toKey) continue;
    const st = workoutStats(wk);
    if (st.sets > 0) {
      r.workouts++;
      r.sets += st.sets;
      r.volume += st.volume;
    }
  }
  return r;
}

/** Выполненные подходы по группам мышц за период. Map: группа → число подходов. */
export function groupSets(workouts, exById, fromKey, toKey) {
  const m = new Map();
  for (const [k, wk] of Object.entries(workouts)) {
    if (k < fromKey || k > toKey) continue;
    for (const it of wk.items) {
      const g = exById.get(it.exId)?.group ?? 'Другое';
      const n = it.sets.filter(isDone).length;
      if (n) m.set(g, (m.get(g) || 0) + n);
    }
  }
  return m;
}

/** Рекорды по упражнениям: самый тяжёлый подход и лучший расчётный 1ПМ. Свежие сверху. */
export function personalRecords(workouts, exercises) {
  const out = [];
  for (const ex of exercises) {
    const series = exerciseSeries(workouts, ex.id);
    if (!series.length) continue;
    let bestW = null;
    let bestE = null;
    let bestR = null;
    for (const p of series) {
      if (!bestW || p.bestSet.w > bestW.w || (p.bestSet.w === bestW.w && p.bestSet.r > bestW.r)) bestW = { ...p.bestSet, date: p.date };
      if (p.e1rm != null && (!bestE || p.e1rm > bestE.value)) bestE = { value: p.e1rm, ...p.e1Set, date: p.date };
      if (!bestR || p.maxR > bestR.r) bestR = { r: p.maxR, date: p.date };
    }
    out.push({ ex, sessions: series.length, last: series[series.length - 1].date, bestW, bestE, bestR });
  }
  return out.sort((a, b) => (a.last < b.last ? 1 : a.last > b.last ? -1 : 0));
}

// ───────── оси графиков ─────────
function niceStep(raw) {
  const mag = 10 ** Math.floor(Math.log10(raw));
  const n = raw / mag;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
}
/** «Круглая» шкала: метки через красивый шаг, охватывающие [lo, hi]. */
export function niceScale(lo, hi, count = 4, nonNegative = true) {
  if (hi === lo) {
    const pad2 = Math.abs(hi) * 0.1 || 1;
    lo -= pad2;
    hi += pad2;
  }
  const step = niceStep((hi - lo) / count);
  let a = Math.floor(lo / step + 1e-9);
  const b = Math.ceil(hi / step - 1e-9);
  if (nonNegative && a < 0) a = 0;
  const ticks = [];
  for (let i = a; i <= b; i++) ticks.push(Math.round(i * step * 1e6) / 1e6);
  return { ticks, min: ticks[0], max: ticks[ticks.length - 1], step };
}

// ───────── текст для тренера ─────────
const ruInt = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 });
/**
 * Тренировка дня как обычный текст — чтобы отправить тренеру в мессенджер.
 * Берём только выполненные подходы; если ни один не отмечен, это «план» и показываем всё записанное.
 * @param {string} k дата 'YYYY-MM-DD'
 * @param {{note: string, items: Array}} wk тренировка
 * @param {Map<string, {name: string}>} exById упражнения по id
 */
export function workoutText(k, wk, exById) {
  const plan = !hasDone(wk);
  const lines = [`${plan ? 'План тренировки' : 'Тренировка'}: ${fmtLong(k)} ${fromKey(k).getFullYear()}`, ''];
  let n = 0;
  for (const it of wk.items) {
    const sets = it.sets.filter((s) => (plan ? s.r > 0 : isDone(s)));
    if (!sets.length && !plan) continue;
    n++;
    const name = exById.get(it.exId)?.name ?? 'Без названия';
    lines.push(sets.length ? `${n}. ${name} — ${sets.map(fmtSet).join(', ')}` : `${n}. ${name}`);
  }
  if (!plan) {
    const { sets, volume } = workoutStats(wk);
    lines.push('', `Подходов: ${sets} · Тоннаж: ${ruInt.format(volume)} кг`);
  }
  const note = (wk.note || '').trim();
  if (note) lines.push('', `Заметка: ${note}`);
  return lines.join('\n');
}
