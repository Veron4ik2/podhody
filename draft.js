// Черновик тренировки дня. Правки живут здесь, пока человек не нажал «Сохранить»;
// в хранилище (store.js) день попадает целиком, через putWorkout.
import { uid } from './store.js';

export const emptyWorkout = () => ({ note: '', items: [] });

/** Глубокая копия без служебной метки времени (u). Годится и для тренировки из хранилища, и для восстановленной с телефона. */
export function cloneWorkout(wk) {
  return {
    note: typeof wk?.note === 'string' ? wk.note : '',
    items: (wk?.items ?? []).map((it) => ({
      id: it.id,
      exId: it.exId,
      sets: it.sets.map((s) => ({ w: s.w ?? null, r: s.r ?? null, done: !!s.done })),
    })),
  };
}

/** Слепок для сравнения: изменился ли черновик с момента открытия или последнего сохранения. */
export const draftKey = (wk) => JSON.stringify([wk.note || '', wk.items]);

/** Новое упражнение в тренировке. nSets — сколько пустых подходов создать (от 1 до 8). */
export function newItem(exId, nSets = 3) {
  const n = Math.max(1, Math.min(8, nSets));
  return { id: uid(), exId, sets: Array.from({ length: n }, () => ({ w: null, r: null, done: false })) };
}

/** «Повторить прошлую тренировку»: те же упражнения и значения, но без галочек и без заметки. */
export function repeatWorkout(src) {
  return {
    note: '',
    items: src.items.map((it) => ({ id: uid(), exId: it.exId, sets: it.sets.map((s) => ({ w: s.w ?? null, r: s.r ?? null, done: false })) })),
  };
}

/** Подходов, где повторы внесены, а галочки нет. */
export const filledNotDone = (wk) => wk.items.reduce((n, it) => n + it.sets.filter((s) => s.r > 0 && !s.done).length, 0);

/** Отмечает выполненными все подходы с внесёнными повторами. */
export function markFilledDone(wk) {
  for (const it of wk.items) for (const s of it.sets) if (s.r > 0) s.done = true;
}

/** Что пойдёт в хранилище: без упражнений, которых уже нет в списке. null — день пустой, сохранять нечего. */
export function forSave(wk, knownExIds) {
  const items = wk.items.filter((it) => knownExIds.has(it.exId));
  return items.length ? { note: wk.note || '', items } : null;
}
