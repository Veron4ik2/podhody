// Графики — SVG-строки без библиотек (работают офлайн). Цвета берутся из CSS-переменных,
// поэтому светлая и тёмная темы переключаются сами. Данные в SVG попадают только числами
// и подписями, которые формирует приложение, — пользовательский текст сюда не передаётся.

import { niceScale } from './calc.js';

const W = 340;
const f = (n) => Math.round(n * 100) / 100;

/**
 * Столбцы: значения по неделям.
 * values — числа, labels — подписи под столбцами, selected — индекс выделенного,
 * tickFmt — формат подписей оси Y. Каждому столбцу соответствует прозрачная зона с data-i.
 */
export function barChart({ values, labels, selected, tickFmt, aria, height = 190 }) {
  const top = 10;
  const bottom = 22;
  const right = 6;
  const maxV = Math.max(1, ...values);
  const sc = niceScale(0, maxV, 4, true, true); // столбики — это счётчики, деления только целые
  const tl = sc.ticks.map(tickFmt);
  const left = Math.max(...tl.map((s) => s.length)) * 6.4 + 12;
  const pw = W - left - right;
  const ph = height - top - bottom;
  const y = (v) => top + ph - (v / sc.max) * ph;
  const n = values.length;
  const slot = pw / n;
  const bw = Math.min(24, slot * 0.62);

  let s = `<svg class="chart-svg" viewBox="0 0 ${W} ${height}" role="img" aria-label="${aria}">`;
  sc.ticks.forEach((t, i) => {
    const yy = f(y(t));
    s += `<line class="${t === 0 ? 'c-base' : 'c-grid'}" x1="${f(left)}" x2="${W - right}" y1="${yy}" y2="${yy}"/>`;
    s += `<text class="c-ax" x="${f(left - 6)}" y="${yy + 4}" text-anchor="end">${tl[i]}</text>`;
  });
  values.forEach((v, i) => {
    const cx = left + slot * i + slot / 2;
    const x = cx - bw / 2;
    const hh = (v / sc.max) * ph;
    if (hh > 0) {
      const yy = top + ph - hh;
      const r = Math.min(4, bw / 2, hh);
      // скругление только у «верхнего» края, у оси — прямой угол
      s += `<path class="c-bar${i === selected ? ' sel' : ''}" d="M${f(x)},${f(yy + hh)}V${f(yy + r)}Q${f(x)},${f(yy)} ${f(x + r)},${f(yy)}H${f(x + bw - r)}Q${f(x + bw)},${f(yy)} ${f(x + bw)},${f(yy + r)}V${f(yy + hh)}Z"/>`;
    }
    if (labels[i]) s += `<text class="c-ax" x="${f(cx)}" y="${height - 6}" text-anchor="middle">${labels[i]}</text>`;
    s += `<rect class="c-hit" data-i="${i}" x="${f(left + slot * i)}" y="${top}" width="${f(slot)}" height="${ph + bottom}"/>`;
  });
  return s + '</svg>';
}

/**
 * Линия: points — [{t, v}], отсортированные по t (t — число, например номер дня).
 * Возвращает {html, xs}: xs — x-координаты точек в единицах viewBox (для выбора точки касанием),
 * ширина viewBox — W.
 */
export function lineChart({ points, selected, tickFmt, xLabels, aria, height = 190 }) {
  const top = 14;
  const bottom = 24;
  const right = 6;
  const vals = points.map((p) => p.v);
  const sc = niceScale(Math.min(...vals), Math.max(...vals), 4);
  const tl = sc.ticks.map(tickFmt);
  const left = Math.max(...tl.map((s) => s.length)) * 6.4 + 12;
  const inset = 8;
  const x0 = left + inset;
  const x1 = W - right - inset;
  const ph = height - top - bottom;
  const y = (v) => top + ph - ((v - sc.min) / (sc.max - sc.min)) * ph;
  const t0 = points[0].t;
  const t1 = points[points.length - 1].t;
  const xs = points.map((p) => (t1 === t0 ? (x0 + x1) / 2 : x0 + ((p.t - t0) / (t1 - t0)) * (x1 - x0)));

  let s = `<svg class="chart-svg" viewBox="0 0 ${W} ${height}" role="img" aria-label="${aria}">`;
  sc.ticks.forEach((t, i) => {
    const yy = f(y(t));
    s += `<line class="${t === sc.min && sc.min === 0 ? 'c-base' : 'c-grid'}" x1="${f(left)}" x2="${W - right}" y1="${yy}" y2="${yy}"/>`;
    s += `<text class="c-ax" x="${f(left - 6)}" y="${yy + 4}" text-anchor="end">${tl[i]}</text>`;
  });
  if (points.length > 1) {
    const d = points.map((p, i) => `${i ? 'L' : 'M'}${f(xs[i])},${f(y(p.v))}`).join('');
    s += `<path class="c-line" d="${d}"/>`;
  }
  const showAll = points.length <= 40;
  points.forEach((p, i) => {
    const sel = i === selected;
    if (!showAll && !sel && i !== points.length - 1) return;
    if (sel) s += `<circle class="c-halo" cx="${f(xs[i])}" cy="${f(y(p.v))}" r="11"/>`;
    s += `<circle class="c-dot" cx="${f(xs[i])}" cy="${f(y(p.v))}" r="${sel ? 6 : 5}"/>`;
  });
  if (xLabels?.length) {
    const [a, b] = xLabels;
    if (a) s += `<text class="c-ax" x="${f(Math.max(left, xs[0] - 14))}" y="${height - 6}" text-anchor="start">${a}</text>`;
    if (b && points.length > 1) s += `<text class="c-ax" x="${W - right}" y="${height - 6}" text-anchor="end">${b}</text>`;
  }
  s += `<rect class="c-hit" x="${f(left)}" y="${top - 6}" width="${f(W - left - right)}" height="${ph + bottom + 6}"/>`;
  return { html: s + '</svg>', xs, width: W };
}
