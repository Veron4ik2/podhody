import {
  MONTHS, MONTHS_SHORT, DOW, toKey, todayKey, fromKey, addDays, daysBetween, dayNumber, weekStart, monthGrid,
  firstDayOfMonth, lastDayOfMonth, fmtDay, fmtLong, fmtNum, parseNum, fmtSet, isDone, hasDone, workoutStats,
  lastSession, suggest, exerciseSeries, weeklyBuckets, rangeStats, personalRecords, workoutText,
} from './calc.js';
import { createStore, normalize, toJSON, toCSV, GROUPS } from './store.js';
import { barChart, lineChart } from './charts.js';
import { createSync } from './sync.js';
import { emptyWorkout, cloneWorkout, draftKey, newItem, repeatWorkout, filledNotDone, markFilledDone, forSave } from './draft.js';

// ───────── хранилище ─────────
let storage;
try {
  storage = window.localStorage;
  storage.getItem('podhody.probe');
} catch {
  storage = { _m: new Map(), getItem(k) { return this._m.get(k) ?? null; }, setItem(k, v) { this._m.set(k, String(v)); } };
  setTimeout(() => toast('Браузер не даёт сохранять данные — всё пропадёт после закрытия.'), 500);
}
const store = createStore(storage);
store.onError = () => toast('Не удалось сохранить. Освободи место на телефоне и сделай копию в «Ещё».');

// Облако. Чужие правки не подставляем, пока человек вводит цифры или текст: поля держат ссылки на старые объекты.
const editing = () => !!document.activeElement?.matches?.('.main input.num, .main textarea, .sheet input, .sheet textarea, .sheet select');
const sync = createSync({ store, storage, busy: editing, onApplied: () => render(), onStatus: () => updateSyncUi() });

// ───────── состояние интерфейса ─────────
const now = new Date();
const ui = {
  tab: 'cal',
  year: now.getFullYear(),
  month: now.getMonth(),
  day: history.state?.day ?? null,
  stats: { weekMetric: 'workouts', weekSel: null, exId: null, exMetric: null, exSel: null, prAll: false },
  draft: null, // {k, wk, base}: правки открытого дня, пока не нажато «Сохранить»
  scrollEnd: false,
};

// ───────── мелкие помощники ─────────
const root = document.getElementById('app');

function add(el, kids) {
  for (const c of kids) {
    if (c == null || c === false) continue;
    if (Array.isArray(c)) add(el, c);
    else el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
}
/** Создаёт элемент. Текст всегда попадает через textNode, поэтому названия упражнений безопасны. */
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'html') el.innerHTML = v; // только для собственных SVG-иконок и графиков
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k in el) el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  add(el, kids);
  return el;
}

const ICONS = {
  back: '<path d="M15 5l-7 7 7 7"/>',
  next: '<path d="M9 5l7 7-7 7"/>',
  dots: '<circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  cal: '<rect x="4" y="5" width="16" height="15" rx="3"/><path d="M4 10h16M9 3v4M15 3v4"/>',
  chart: '<path d="M5 20V11M12 20V4M19 20v-6"/>',
  more: '<path d="M4 8h9M17 8h3M4 16h3M11 16h9"/><circle cx="15" cy="8" r="2"/><circle cx="9" cy="16" r="2"/>',
  close: '<path d="M7 7l10 10M17 7L7 17"/>',
};
const icon = (name) => h('span', { class: 'ico', 'aria-hidden': 'true', html: `<svg class="i${name === 'dots' ? ' fill' : ''}" viewBox="0 0 24 24">${ICONS[name]}</svg>` });

const bigFmt = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 });
const fmtBig = (n) => bigFmt.format(n);
const fmtAxis = (v) => (v >= 10000 ? `${fmtBig(v / 1000)} тыс` : String(v));
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const shortDay = (k) => {
  const d = fromKey(k);
  return `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`;
};
const plural = (n, [one, few, many]) => {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  return a > 10 && a < 20 ? many : b > 1 && b < 5 ? few : b === 1 ? one : many;
};
const exMap = () => new Map(store.state.exercises.map((e) => [e.id, e]));

// ───────── уведомление и шторка ─────────
let toastEl;
let toastTimer;
function toast(msg) {
  if (!toastEl) {
    toastEl = h('div', { class: 'toast', role: 'status' });
    document.body.append(toastEl);
  }
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2600);
}

let sheetEl = null;
function closeSheet() {
  sheetEl?.remove();
  sheetEl = null;
}
function openSheet(title, body, { tall = false } = {}) {
  closeSheet();
  clearTimeout(toastTimer); // тост не должен лежать поверх шторки
  toastEl?.classList.remove('show');
  const sheet = h(
    'div',
    { class: `sheet${tall ? ' tall' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('div', { class: 'sheet-head' }, h('h2', null, title), h('button', { class: 'btn quiet', onClick: closeSheet }, 'Закрыть')),
    body,
  );
  sheetEl = h('div', { class: 'sheet-wrap', onClick: (e) => e.target === sheetEl && closeSheet() }, sheet);
  document.body.append(sheetEl);
  return sheet;
}

// ───────── черновик дня ─────────
// Правки тренировки идут в черновик и попадают в хранилище только по «Сохранить».
// Черновик дублируется на телефоне, чтобы пережить закрытие приложения посреди тренировки.
const DRAFT_KEY = 'podhody.draft.v1';
let draftTimer = null;
const isDirty = () => !!ui.draft && draftKey(ui.draft.wk) !== ui.draft.base;

function readKeptDraft() {
  try {
    const d = JSON.parse(storage.getItem(DRAFT_KEY));
    if (d && /^\d{4}-\d{2}-\d{2}$/.test(d.k) && typeof d.base === 'string') return { k: d.k, wk: cloneWorkout(d.wk), base: d.base };
  } catch {
    /* битый черновик не нужен */
  }
  return null;
}
/** Записывает черновик на телефон (если есть несохранённое) или убирает его (если всё сохранено). */
function keepDraft() {
  clearTimeout(draftTimer);
  draftTimer = null;
  if (!ui.draft) return;
  try {
    if (isDirty()) storage.setItem(DRAFT_KEY, JSON.stringify({ k: ui.draft.k, wk: ui.draft.wk, base: ui.draft.base }));
    else storage.removeItem?.(DRAFT_KEY);
  } catch {
    /* нет места — черновик останется только в памяти */
  }
}
function dropDraft() {
  ui.draft = null;
  clearTimeout(draftTimer);
  draftTimer = null;
  try {
    storage.removeItem?.(DRAFT_KEY);
  } catch {
    /* не страшно */
  }
}
/** Черновик дня k: восстановленный с телефона, а если его нет — копия сохранённой тренировки. */
function openDraft(k) {
  if (ui.draft?.k === k) return ui.draft;
  const kept = readKeptDraft();
  if (kept?.k === k) ui.draft = kept;
  else {
    const saved = store.state.workouts[k];
    const wk = saved ? cloneWorkout(saved) : emptyWorkout();
    ui.draft = { k, wk, base: draftKey(wk) };
  }
  return ui.draft;
}
/** Зовём после каждой правки черновика. */
function touch() {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(keepDraft, 250);
  updateDraftBar();
}

function draftBar() {
  return h(
    'div',
    { class: 'draft-bar', id: 'draft-bar' },
    h('p', { class: 'draft-state', id: 'draft-state', role: 'status' }),
    h(
      'div',
      { class: 'draft-btns' },
      h('button', { class: 'btn', id: 'draft-cancel', onClick: cancelDraft }, 'Отменить изменения'),
      h('button', { class: 'btn primary', id: 'draft-save', onClick: () => saveDraft() }, 'Сохранить'),
    ),
  );
}
function updateDraftBar() {
  const line = document.getElementById('draft-state');
  if (!line || !ui.draft) return;
  const dirty = isDirty();
  line.textContent = dirty ? 'Есть несохранённые изменения' : store.state.workouts[ui.draft.k] ? 'Сохранено' : 'Тренировка пока пустая';
  line.classList.toggle('dirty', dirty);
  document.getElementById('draft-cancel').disabled = !dirty;
  document.getElementById('draft-save').disabled = !dirty;
}

/** Шторка с вариантами. actions: [[подпись, действие, 'primary' | 'danger']]. */
function choose(title, text, actions) {
  openSheet(
    title,
    h('div', { class: 'form' }, text && h('p', { class: 'muted' }, text), actions.map(([label, fn, kind]) => h('button', { class: `btn block${kind ? ` ${kind}` : ''}`, onClick: () => { closeSheet(); fn(); } }, label))),
  );
}

/** «Сохранить»: записывает день в хранилище (и дальше в облако). then — что сделать после (например, выйти). */
function saveDraft({ then } = {}) {
  const d = ui.draft;
  if (!d || !isDirty()) {
    then?.();
    return;
  }
  const finish = () => {
    const out = forSave(d.wk, new Set(store.state.exercises.map((e) => e.id)));
    store.putWorkout(d.k, out);
    store.flush();
    d.wk = out ? cloneWorkout(out) : emptyWorkout();
    d.base = draftKey(d.wk);
    keepDraft(); // всё сохранено — копия на телефоне больше не нужна
    toast(out ? 'Сохранено' : 'Тренировка удалена');
    if (then) then();
    else render();
  };
  // Записываешь прошедший день задним числом и забыл про галочки: без них подходы не попадут в статистику
  const n = d.k < todayKey() ? filledNotDone(d.wk) : 0;
  if (n) {
    choose('Отметить выполненными?', `Подходов с повторами, но без галочки: ${n}. Без галочки они не попадут в статистику.`, [
      ['Да, отметить и сохранить', () => { markFilledDone(d.wk); finish(); }, 'primary'],
      ['Сохранить как есть', finish],
    ]);
  } else finish();
}

/** «Отменить изменения»: возвращает день к последнему сохранённому виду. */
function cancelDraft() {
  if (!isDirty()) return;
  if (!confirm('Отменить изменения? Всё, что внесено после последнего сохранения, пропадёт.')) return;
  const saved = store.state.workouts[ui.draft.k];
  const wk = saved ? cloneWorkout(saved) : emptyWorkout();
  ui.draft = { k: ui.draft.k, wk, base: draftKey(wk) };
  keepDraft();
  toast('Изменения отменены');
  render();
}

function deleteDay() {
  const k = ui.draft.k;
  if (!confirm(`Удалить тренировку: ${fmtLong(k)}? Это нельзя отменить.`)) return;
  store.deleteWorkout(k);
  store.flush();
  toast('Тренировка удалена');
  leaveNow();
}

function leaveNow() {
  dropDraft();
  if (history.state?.day) history.back();
  else {
    ui.day = null;
    render();
  }
}
function askLeave() {
  choose('Тренировка не сохранена', 'Если выйти без сохранения, внесённые изменения пропадут.', [
    ['Сохранить и выйти', () => saveDraft({ then: leaveNow }), 'primary'],
    ['Выйти без сохранения', leaveNow, 'danger'],
    ['Продолжить редактирование', () => {}],
  ]);
}
function closeDay() {
  if (isDirty()) askLeave();
  else leaveNow();
}

// ───────── не гасить экран на тренировке ─────────
let wake = null;
async function syncWake() {
  const want = !!ui.day && store.state.settings.wakeLock && document.visibilityState === 'visible';
  try {
    if (want && !wake && navigator.wakeLock) {
      wake = await navigator.wakeLock.request('screen');
      wake.addEventListener('release', () => (wake = null));
    } else if (!want && wake) {
      await wake.release();
      wake = null;
    }
  } catch {
    /* не поддерживается — не страшно */
  }
}

// ───────── навигация ─────────
function openDay(k) {
  ui.day = k;
  history.pushState({ day: k }, '');
  render();
}
window.addEventListener('popstate', (e) => {
  const target = e.state?.day ?? null;
  if (isDirty() && target !== ui.draft.k) {
    // свайп «назад» с несохранёнными правками: остаёмся на тренировке и спрашиваем
    history.pushState({ day: ui.draft.k }, '');
    askLeave();
    return;
  }
  closeSheet();
  if (target !== ui.draft?.k) dropDraft();
  ui.day = target;
  render();
});

let lastViewKey = null;
function render() {
  const prevMain = root.querySelector('.main');
  const key = ui.day ? `day:${ui.day}` : ui.tab;
  const scroll = prevMain && key === lastViewKey ? prevMain.scrollTop : 0;
  lastViewKey = key;

  const view = ui.day ? viewDay() : ui.tab === 'cal' ? viewCalendar() : ui.tab === 'stats' ? viewStats() : viewMore();
  const main = h('main', { class: 'main' }, view.body);
  root.replaceChildren(...[view.top, main, ui.day ? draftBar() : tabs()].filter(Boolean));
  main.scrollTop = ui.scrollEnd ? main.scrollHeight : scroll;
  ui.scrollEnd = false;
  if (ui.day) updateDraftBar();
  syncWake();
}

function tabs() {
  const t = (id, label, ico) =>
    h('button', { class: `tab${id === 'more' && sync.status.state === 'error' ? ' alert' : ''}`, 'data-tab': id, 'aria-current': ui.tab === id ? 'page' : null, onClick: () => { ui.tab = id; render(); } }, icon(ico), h('span', null, label));
  return h('nav', { class: 'tabs', 'aria-label': 'Разделы' }, t('cal', 'Календарь', 'cal'), t('stats', 'Статистика', 'chart'), t('more', 'Ещё', 'more'));
}

const topbar = (...kids) => h('header', { class: 'topbar' }, ...kids);

// ───────── календарь ─────────
function viewCalendar() {
  const st = store.state;
  const today = todayKey();
  const isCurrent = ui.year === now.getFullYear() && ui.month === now.getMonth();
  const shift = (d) => {
    const m = ui.month + d;
    ui.year += Math.floor(m / 12);
    ui.month = ((m % 12) + 12) % 12;
    render();
  };

  const cells = [];
  let hasSkip = false;
  for (const week of monthGrid(ui.year, ui.month)) {
    for (const c of week) {
      const wk = st.workouts[c.key];
      // без выполненных подходов: сегодня и дальше — «запланирована», в прошлом — просто «без выполненных»
      const state = wk ? (hasDone(wk) ? 'done' : c.key < today ? 'skip' : 'plan') : '';
      if (state === 'skip' && c.inMonth) hasSkip = true;
      const label = `${fmtLong(c.key)}${state === 'done' ? ', тренировка выполнена' : state === 'plan' ? ', тренировка запланирована' : state === 'skip' ? ', тренировка не выполнена' : ''}`;
      cells.push(
        h(
          'button',
          { class: ['day', c.inMonth ? '' : 'out', state, c.key === today ? 'today' : ''].filter(Boolean).join(' '), 'aria-label': label, onClick: () => openDay(c.key) },
          h('span', { class: 'disc' }, fromKey(c.key).getDate()),
        ),
      );
    }
  }
  const ms = rangeStats(st.workouts, firstDayOfMonth(ui.year, ui.month), lastDayOfMonth(ui.year, ui.month));
  const todayWk = st.workouts[today];

  const top = topbar(
    h('h1', null, `${MONTHS[ui.month]} ${ui.year}`),
    !isCurrent && h('button', { class: 'btn quiet', onClick: () => { ui.year = now.getFullYear(); ui.month = now.getMonth(); render(); } }, 'Сегодня'),
    h('button', { class: 'icon-btn', 'aria-label': 'Предыдущий месяц', onClick: () => shift(-1) }, icon('back')),
    h('button', { class: 'icon-btn', 'aria-label': 'Следующий месяц', onClick: () => shift(1) }, icon('next')),
  );
  const body = [
    h('section', { class: 'cal' }, h('div', { class: 'dow' }, DOW.map((d) => h('span', null, d))), h('div', { class: 'cal-grid' }, cells)),
    h(
      'p',
      { class: 'month-sum' },
      ms.workouts
        ? `${ms.workouts} ${plural(ms.workouts, ['тренировка', 'тренировки', 'тренировок'])} · ${ms.sets} ${plural(ms.sets, ['подход', 'подхода', 'подходов'])}`
        : 'В этом месяце тренировок пока нет',
    ),
    h('button', { class: 'btn primary block', onClick: () => openDay(today) }, todayWk ? 'Открыть тренировку на сегодня' : 'Начать тренировку'),
    h('p', { class: 'legend' }, h('span', { class: 'lg done' }), 'выполнена', h('span', { class: 'lg plan' }), 'запланирована', hasSkip && [h('span', { class: 'lg skip' }), 'не выполнена']),
  ];
  return { top, body };
}

// ───────── день ─────────
function recentWorkouts(workouts, exceptKey, n, exm) {
  return Object.keys(workouts)
    .filter((k) => k !== exceptKey && hasDone(workouts[k]))
    .sort()
    .reverse()
    .slice(0, n)
    .map((k) => {
      const names = workouts[k].items.map((it) => exm.get(it.exId)?.name).filter(Boolean);
      return { key: k, names: names.slice(0, 3).join(', ') + (names.length > 3 ? '…' : '') };
    });
}

function viewDay() {
  const k = ui.day;
  const d = openDraft(k);
  const wk = d.wk;
  const items = wk.items;
  const exm = exMap();

  const top = topbar(
    h('button', { class: 'btn quiet back', onClick: closeDay }, icon('back'), 'Назад'),
    h('div', { class: 'title-col' }, h('h1', null, cap(fmtLong(k))), k === todayKey() && h('span', { class: 'sub' }, 'Сегодня')),
  );

  const body = [];
  if (!items.length) {
    body.push(
      h('section', { class: 'empty' }, h('p', { class: 'lead' }, 'Пока пусто'), h('p', { class: 'muted' }, 'Добавь упражнение, внеси вес и повторы и отмечай подходы галочкой. Когда закончишь, нажми «Сохранить».'), h('button', { class: 'btn primary block plus', onClick: () => openPicker(k) }, 'Добавить упражнение')),
    );
    const recent = recentWorkouts(store.state.workouts, k, 3, exm);
    if (recent.length) {
      body.push(
        h(
          'section',
          { class: 'card' },
          h('h3', null, 'Повторить прошлую тренировку'),
          recent.map((r) => h('button', { class: 'row-btn', onClick: () => { d.wk = repeatWorkout(store.state.workouts[r.key]); touch(); render(); } }, h('span', { class: 'rb-title' }, cap(fmtDay(r.key))), h('span', { class: 'rb-sub' }, r.names))),
        ),
      );
    }
    return { top, body };
  }

  items.forEach((it) => body.push(exerciseCard(k, it, exm)));
  body.push(h('button', { class: 'btn block plus', onClick: () => openPicker(k) }, 'Добавить упражнение'));
  const { sets } = workoutStats(wk);
  if (sets) body.push(h('p', { class: 'month-sum' }, `Выполнено: ${sets} ${plural(sets, ['подход', 'подхода', 'подходов'])}`));
  body.push(
    h(
      'section',
      { class: 'card' },
      h('label', { class: 'lbl', for: 'note' }, 'Заметка'),
      h('textarea', { id: 'note', class: 'field', rows: 2, placeholder: 'Самочувствие, что запомнить', value: wk.note, onInput: (e) => { wk.note = e.target.value; touch(); } }),
    ),
    h('button', { class: 'btn block share', onClick: () => shareWorkout() }, 'Отправить тренеру'),
    store.state.workouts[k] && h('button', { class: 'btn danger block', onClick: deleteDay }, 'Удалить тренировку'),
  );
  return { top, body };
}

function exerciseCard(k, item, exm) {
  const ex = exm.get(item.exId) ?? { id: item.exId, name: 'Без названия', group: 'Другое' };
  const last = lastSession(store.state.workouts, item.exId, k);
  const lastSets = last?.sets;

  const toggleDone = (i) => {
    const s = item.sets[i];
    if (s.done) {
      s.done = false;
    } else {
      const sg = suggest(item.sets, i, lastSets);
      const r = s.r ?? sg.r;
      if (!(r > 0)) {
        toast('Укажи повторы');
        document.querySelector(`[data-set="${item.id}:${i}"] .r`)?.focus();
        return;
      }
      s.r = r;
      s.w = s.w ?? sg.w ?? null;
      s.done = true;
    }
    touch();
    render();
  };

  const row = (s, i) => {
    const sg = suggest(item.sets, i, lastSets);
    const wIn = h('input', {
      class: 'num w', type: 'text', inputMode: 'decimal', enterKeyHint: 'next', autocomplete: 'off',
      'aria-label': `Подход ${i + 1}: вес, кг`, placeholder: sg.w != null ? fmtNum(sg.w) : '',
      value: s.w != null ? fmtNum(s.w) : '',
      onInput: (e) => { s.w = parseNum(e.target.value); touch(); },
      onChange: (e) => { e.target.value = s.w != null ? fmtNum(s.w) : ''; },
      onFocus: (e) => { const t = e.target; setTimeout(() => t.select(), 0); },
      onKeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); rIn.focus(); } },
    });
    const rIn = h('input', {
      class: 'num r', type: 'text', inputMode: 'numeric', enterKeyHint: 'done', autocomplete: 'off',
      'aria-label': `Подход ${i + 1}: повторы`, placeholder: sg.r != null ? String(sg.r) : '',
      value: s.r != null ? String(s.r) : '',
      onInput: (e) => { const n = parseNum(e.target.value); s.r = n == null ? null : Math.floor(n); touch(); },
      onChange: (e) => { e.target.value = s.r != null ? String(s.r) : ''; },
      onFocus: (e) => { const t = e.target; setTimeout(() => t.select(), 0); },
      onKeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } },
    });
    return h(
      'div',
      { class: `set${s.done ? ' done' : ''}`, 'data-set': `${item.id}:${i}` },
      h('span', { class: 'set-n' }, i + 1),
      wIn,
      h('span', { class: 'x', 'aria-hidden': 'true' }, '×'),
      rIn,
      h('button', { class: 'check', 'aria-pressed': String(!!s.done), 'aria-label': s.done ? `Подход ${i + 1} выполнен, снять отметку` : `Отметить подход ${i + 1} выполненным`, onClick: () => toggleDone(i) }, icon('check')),
      h('button', { class: 'set-del', 'aria-label': `Удалить подход ${i + 1}`, onClick: () => { item.sets.splice(i, 1); touch(); render(); } }, icon('close')),
    );
  };

  return h(
    'section',
    { class: 'card ex' },
    h(
      'header',
      { class: 'ex-head' },
      h('div', { class: 'ex-title' }, h('h2', null, ex.name), h('span', { class: 'tag' }, ex.group)),
      h('button', { class: 'icon-btn', 'aria-label': `Действия: ${ex.name}`, onClick: () => openExerciseMenu(item, ex) }, icon('dots')),
    ),
    last && h('p', { class: 'hint' }, `Прошлый раз, ${fmtDay(last.date)}: `, h('b', null, last.sets.map(fmtSet).join(' · '))),
    item.sets.length > 0 && h('div', { class: 'set set-head', 'aria-hidden': 'true' }, h('span'), h('span', null, 'кг'), h('span'), h('span', null, 'повторы'), h('span'), h('span')),
    item.sets.map(row),
    h('button', { class: 'btn ghost plus add-set', onClick: () => { item.sets.push({ w: null, r: null, done: false }); touch(); render(); } }, 'Добавить подход'),
  );
}

function openExerciseMenu(item, ex) {
  const act = (fn) => () => { closeSheet(); fn(); };
  const btn = (label, fn, { danger } = {}) => h('button', { class: `row-btn${danger ? ' danger' : ''}`, onClick: act(fn) }, h('span', { class: 'rb-title' }, label));
  openSheet(
    ex.name,
    h(
      'div',
      { class: 'menu' },
      btn('Переименовать или сменить группу', () => openExerciseEditor(ex, () => render(), { allowRemove: false })),
      btn('Убрать из тренировки', () => {
        if (item.sets.some(isDone) && !confirm('В упражнении есть выполненные подходы. Убрать его из тренировки?')) return;
        ui.draft.wk.items = ui.draft.wk.items.filter((it) => it.id !== item.id);
        touch();
        render();
      }, { danger: true }),
    ),
  );
}

// ───────── выбор и редактор упражнения ─────────
function openPicker(k) {
  const usage = new Map();
  for (const wk of Object.values(store.state.workouts)) for (const it of wk.items) usage.set(it.exId, (usage.get(it.exId) || 0) + 1);
  let q = '';
  let group = 'Все';

  const chipsEl = h('div', { class: 'chips', role: 'group', 'aria-label': 'Группа мышц' });
  const listEl = h('div', { class: 'list' });
  const pick = (ex) => {
    const last = lastSession(store.state.workouts, ex.id, k);
    ui.draft.wk.items.push(newItem(ex.id, last ? last.sets.length : 3));
    touch();
    closeSheet();
    ui.scrollEnd = true;
    render();
  };
  const draw = () => {
    chipsEl.replaceChildren(...['Все', ...GROUPS].map((g) => h('button', { class: `chip${g === group ? ' on' : ''}`, 'aria-pressed': String(g === group), onClick: () => { group = g; draw(); } }, g)));
    const needle = q.trim().toLowerCase();
    const found = store.state.exercises
      .filter((e) => (group === 'Все' || e.group === group) && (!needle || e.name.toLowerCase().includes(needle)))
      .sort((a, b) => (usage.get(b.id) || 0) - (usage.get(a.id) || 0) || a.name.localeCompare(b.name, 'ru'));
    const rows = found.map((e) => h('button', { class: 'row-btn', onClick: () => pick(e) }, h('span', { class: 'rb-title' }, e.name), h('span', { class: 'rb-sub' }, e.group)));
    if (needle && !store.findExerciseByName(q)) {
      rows.unshift(h('button', { class: 'row-btn create', onClick: () => openExerciseEditor({ name: q.trim(), group: group === 'Все' ? 'Другое' : group }, (ex) => { ui.draft.wk.items.push(newItem(ex.id, 3)); touch(); ui.scrollEnd = true; render(); }) }, h('span', { class: 'rb-title' }, `Создать «${q.trim()}»`)));
    }
    if (!rows.length) rows.push(h('p', { class: 'muted pad' }, 'Ничего не нашлось. Введи название — и создай упражнение.'));
    listEl.replaceChildren(...rows);
  };
  const search = h('input', { class: 'field', type: 'search', placeholder: 'Найти или создать упражнение', autocomplete: 'off', 'aria-label': 'Поиск упражнения', onInput: (e) => { q = e.target.value; draw(); } });
  openSheet('Упражнение', h('div', { class: 'picker' }, search, chipsEl, listEl), { tall: true });
  draw();
}

/** Создание и правка упражнения. onSaved получает упражнение. */
function openExerciseEditor(ex, onSaved, { allowRemove = true } = {}) {
  const isNew = !ex.id;
  const name = h('input', { class: 'field', type: 'text', value: ex.name || '', placeholder: 'Название', maxLength: 80, autocomplete: 'off', 'aria-label': 'Название упражнения' });
  const group = h('select', { class: 'field', 'aria-label': 'Группа мышц' }, GROUPS.map((g) => h('option', { value: g, selected: g === ex.group }, g)));
  const err = h('p', { class: 'err', role: 'alert' });
  const save = () => {
    const n = name.value.trim();
    if (!n) { err.textContent = 'Введи название'; return; }
    if (store.findExerciseByName(n, ex.id || null)) { err.textContent = 'Упражнение с таким названием уже есть'; return; }
    let result = ex;
    if (isNew) result = store.addExercise(n, group.value);
    else store.updateExercise(ex.id, { name: n, group: group.value });
    closeSheet();
    onSaved?.(result);
    render();
  };
  const remove = () => {
    const sets = store.countSets(ex.id);
    const text = sets ? `Удалить «${ex.name}» и все записи по нему (подходов: ${sets})? Это нельзя отменить.` : `Удалить «${ex.name}»?`;
    if (!confirm(text)) return;
    store.removeExercise(ex.id);
    closeSheet();
    render();
  };
  openSheet(
    isNew ? 'Новое упражнение' : 'Упражнение',
    h('div', { class: 'form' }, name, group, err, h('button', { class: 'btn primary block', onClick: save }, 'Сохранить'), !isNew && allowRemove && h('button', { class: 'btn danger block', onClick: remove }, 'Удалить упражнение')),
  );
}

// ───────── статистика ─────────
const chipRow = (options, current, onPick, label) =>
  h('div', { class: 'chips wrap', role: 'group', 'aria-label': label }, options.map(([id, text]) => h('button', { class: `chip${id === current ? ' on' : ''}`, 'aria-pressed': String(id === current), onClick: () => onPick(id) }, text)));

const dataTable = (head, rows) =>
  h('details', { class: 'table-view' }, h('summary', null, 'Показать данные таблицей'), h('table', null, h('thead', null, h('tr', null, head.map((c) => h('th', { scope: 'col' }, c)))), h('tbody', null, rows.map((r) => h('tr', null, r.map((c) => h('td', null, c)))))));

function viewStats() {
  const st = store.state;
  const wk = st.workouts;
  const today = todayKey();
  const top = topbar(h('h1', null, 'Статистика'));
  const doneDays = Object.entries(wk).filter(([, w]) => hasDone(w)).map(([k]) => k).sort();
  if (!doneDays.length) {
    return { top, body: [h('section', { class: 'empty' }, h('p', { class: 'lead' }, 'Здесь появятся графики'), h('p', { class: 'muted' }, 'Отметь галочкой хотя бы один подход — и тут покажется прогресс, рекорды и нагрузка по неделям.'))] };
  }

  // сводка
  const cur = rangeStats(wk, addDays(today, -29), today);
  const weeksSinceFirst = Math.floor(daysBetween(weekStart(doneDays[0]), weekStart(today)) / 7) + 1;
  const nWeeks = Math.max(1, Math.min(8, weeksSinceFirst));
  const avg = weeklyBuckets(wk, today, nWeeks).reduce((a, b) => a + b.workouts, 0) / nWeeks;
  const tile = (label, value) => h('div', { class: 'tile' }, h('span', { class: 'tile-label' }, label), h('span', { class: 'tile-value' }, value));
  const body = [
    h('div', { class: 'tiles' }, tile('Тренировок за 30 дней', cur.workouts), tile('В неделю в среднем', fmtBig(avg))),
    weekCard(wk, today),
    progressCard(wk, st),
    recordsCard(wk, st),
    h('p', { class: 'note-small' }, '1ПМ — расчётный максимум на одно повторение по формуле Эпли; считается для подходов до 12 повторов.'),
  ];
  return { top, body };
}

function weekCard(wk, today) {
  const S = ui.stats;
  const buckets = weeklyBuckets(wk, today, 12);
  const metrics = {
    workouts: { label: 'Тренировки', val: (b) => b.workouts, tick: String, text: (v) => `${v} ${plural(v, ['тренировка', 'тренировки', 'тренировок'])}` },
    sets: { label: 'Подходы', val: (b) => b.sets, tick: String, text: (v) => `${v} ${plural(v, ['подход', 'подхода', 'подходов'])}` },
  };
  const m = metrics[S.weekMetric];
  const values = buckets.map(m.val);
  if (S.weekSel == null || S.weekSel >= values.length) S.weekSel = values.length - 1;
  const labels = buckets.map((b, i) => ((values.length - 1 - i) % 3 === 0 ? shortDay(b.start) : ''));

  const readout = h('div', { class: 'readout', 'aria-live': 'polite' });
  const box = h('div', { class: 'chart', onClick: (e) => { const r = e.target.closest('[data-i]'); if (r) { S.weekSel = +r.dataset.i; draw(); } } });
  const draw = () => {
    box.innerHTML = barChart({ values, labels, selected: S.weekSel, tickFmt: m.tick, aria: `Столбчатая диаграмма по неделям, показатель: ${m.label}` });
    readout.replaceChildren(h('span', { class: 'ro-label' }, `Неделя с ${fmtDay(buckets[S.weekSel].start)}`), h('span', { class: 'ro-value' }, m.text(values[S.weekSel])));
  };
  draw();
  return h(
    'section',
    { class: 'card' },
    h('h3', null, 'По неделям'),
    chipRow(Object.entries(metrics).map(([id, x]) => [id, x.label]), S.weekMetric, (id) => { S.weekMetric = id; S.weekSel = null; render(); }, 'Показатель'),
    readout,
    box,
    dataTable(['Неделя с', m.label], buckets.map((b, i) => [fmtDay(b.start), m.text(values[i])])),
  );
}

function progressCard(wk, st) {
  const S = ui.stats;
  const withData = personalRecords(wk, st.exercises);
  if (!S.exId || !withData.some((p) => p.ex.id === S.exId)) {
    S.exId = withData[0].ex.id;
    S.exMetric = null;
    S.exSel = null;
  }
  const series = exerciseSeries(wk, S.exId);
  const hasE1 = series.some((p) => p.e1rm != null);
  const metrics = {
    e1rm: { label: '1ПМ', key: 'e1rm', text: (p) => `≈ ${fmtBig(p.e1rm)} кг`, sub: (p) => `по подходу ${fmtSet(p.e1Set)}` },
    maxW: { label: 'Макс. вес', key: 'maxW', text: (p) => `${fmtBig(p.maxW)} кг`, sub: (p) => `подход ${fmtSet(p.bestSet)}` },
    maxR: { label: 'Повторы', key: 'maxR', text: (p) => `${p.maxR} повт.`, sub: () => 'лучший подход за тренировку' },
  };
  const mk = S.exMetric ?? (hasE1 ? 'e1rm' : 'maxR');
  const m = metrics[mk];
  const pts = series.filter((p) => p[m.key] != null && p[m.key] > 0).map((p) => ({ t: dayNumber(p.date), v: p[m.key], p }));
  if (S.exSel == null || S.exSel >= pts.length) S.exSel = pts.length - 1;

  const select = h(
    'select',
    { class: 'field', 'aria-label': 'Упражнение', onChange: (e) => { S.exId = e.target.value; S.exMetric = null; S.exSel = null; render(); } },
    withData.map((p) => h('option', { value: p.ex.id, selected: p.ex.id === S.exId }, p.ex.name)),
  );
  const card = h('section', { class: 'card' }, h('h3', null, 'Прогресс по упражнению'), select, chipRow(Object.entries(metrics).map(([id, x]) => [id, x.label]), mk, (id) => { S.exMetric = id; S.exSel = null; render(); }, 'Показатель'));

  if (!pts.length) {
    card.append(h('p', { class: 'muted pad' }, 'Для этого показателя пока нет данных. У упражнений со своим весом смотри «Повторы».'));
    return card;
  }
  const readout = h('div', { class: 'readout', 'aria-live': 'polite' });
  const box = h('div', { class: 'chart pan' });
  let line;
  const draw = () => {
    line = lineChart({ points: pts, selected: S.exSel, tickFmt: fmtAxis, xLabels: [shortDay(pts[0].p.date), shortDay(pts.at(-1).p.date)], aria: `График: ${m.label}` });
    box.innerHTML = line.html;
    const p = pts[S.exSel].p;
    readout.replaceChildren(h('span', { class: 'ro-label' }, `${cap(fmtDay(p.date))} · ${m.sub(p)}`), h('span', { class: 'ro-value' }, m.text(p)));
  };
  const choose = (e) => {
    const r = box.querySelector('svg').getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * line.width;
    let best = 0;
    line.xs.forEach((px, i) => { if (Math.abs(px - x) < Math.abs(line.xs[best] - x)) best = i; });
    if (best !== S.exSel) { S.exSel = best; draw(); }
  };
  box.addEventListener('pointerdown', (e) => { try { box.setPointerCapture(e.pointerId); } catch { /* ок */ } choose(e); });
  box.addEventListener('pointermove', choose);
  draw();
  card.append(readout, box);
  if (pts.length < 2) card.append(h('p', { class: 'muted pad' }, 'Линия появится после второй тренировки с этим упражнением.'));
  card.append(dataTable(['Дата', m.label], pts.map((x) => [fmtDay(x.p.date), m.text(x.p)])));
  return card;
}

function recordsCard(wk, st) {
  const S = ui.stats;
  const all = personalRecords(wk, st.exercises);
  const list = S.prAll ? all : all.slice(0, 6);
  const rows = list.map((r) => {
    const heavy = r.bestW.w > 0;
    return h(
      'div',
      { class: 'pr' },
      h('div', { class: 'pr-main' }, h('span', { class: 'pr-name' }, r.ex.name), h('span', { class: 'pr-sub' }, `${r.sessions} ${plural(r.sessions, ['тренировка', 'тренировки', 'тренировок'])} · ${fmtDay(heavy ? r.bestW.date : r.bestR.date)}`)),
      h('div', { class: 'pr-val' }, h('span', { class: 'pr-best' }, heavy ? `${fmtBig(r.bestW.w)} кг × ${r.bestW.r}` : `${r.bestR.r} повт.`), r.bestE && h('span', { class: 'pr-sub' }, `1ПМ ≈ ${fmtBig(r.bestE.value)}`)),
    );
  });
  return h('section', { class: 'card' }, h('h3', null, 'Рекорды'), rows, all.length > 6 && h('button', { class: 'btn ghost block', onClick: () => { S.prAll = !S.prAll; render(); } }, S.prAll ? 'Свернуть' : `Показать все (${all.length})`));
}

// ───────── «Ещё» ─────────
async function shareOrDownload(filename, text, mime) {
  const file = new File([text], filename, { type: mime });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return true;
    } catch (e) {
      if (e?.name === 'AbortError') return false;
    }
  }
  const url = URL.createObjectURL(file);
  const a = h('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return true;
}

async function shareWorkout() {
  const d = ui.draft;
  if (!d || !d.wk.items.length) return;
  const text = workoutText(d.k, d.wk, exMap());
  // navigator.share вызываем сразу из обработчика нажатия, иначе iOS его не разрешит
  if (navigator.share) {
    try {
      await navigator.share({ text });
      return;
    } catch (e) {
      if (e?.name === 'AbortError') return;
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    toast('Текст скопирован — вставь в чат');
    return;
  } catch {
    /* ниже покажем текст, чтобы скопировать руками */
  }
  const area = h('textarea', { class: 'field', rows: 12, readOnly: true, value: text });
  openSheet('Текст тренировки', h('div', { class: 'form' }, area, h('p', { class: 'muted' }, 'Выдели текст и скопируй.')));
  area.select();
}

// ───────── облако ─────────
const fmtBytes = (n) => (n < 1024 ? `${n} Б` : `${(n / 1024).toFixed(1).replace('.', ',')} КБ`);
const fmtSynced = (t) => {
  const d = new Date(t);
  const time = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  return toKey(d) === todayKey() ? time : `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}, ${time}`;
};
const syncShape = (st) => `${st.connected}:${st.state === 'error' && (st.kind === 'auth' || st.kind === 'perm')}`;

function fillSyncLine(el, st) {
  const text =
    st.state === 'idle' ? (st.lastSyncAt ? `Синхронизировано в ${fmtSynced(st.lastSyncAt)}` : 'Синхронизировано')
    : st.state === 'syncing' ? 'Синхронизация…'
    : st.message || 'Ждёт отправки';
  el.className = `sync-line ${st.state}`;
  el.textContent = text;
}

/** Обновляет статус облака на месте, не пересобирая экран (чтобы не сбить ввод токена). */
function updateSyncUi() {
  const st = sync.status;
  document.querySelector('.tab[data-tab="more"]')?.classList.toggle('alert', st.state === 'error');
  const line = document.getElementById('sync-line');
  if (line) fillSyncLine(line, st);
  if (ui.tab === 'more' && !ui.day && ui.syncShape !== syncShape(st) && !editing() && document.activeElement?.tagName !== 'INPUT') render();
}

function syncCard() {
  const st = sync.status;
  ui.syncShape = syncShape(st);
  const line = h('p', { id: 'sync-line' });
  fillSyncLine(line, st);

  if (!st.connected) {
    const repoIn = h('input', { class: 'field', type: 'text', placeholder: 'логин/podhody-data', autocomplete: 'off', 'aria-label': 'Репозиторий на GitHub' });
    const tokIn = h('input', { class: 'field', type: 'password', placeholder: 'github_pat_…', autocomplete: 'off', 'aria-label': 'Токен доступа' });
    repoIn.setAttribute('autocapitalize', 'none');
    repoIn.setAttribute('autocorrect', 'off');
    repoIn.setAttribute('spellcheck', 'false');
    const err = h('p', { class: 'err', role: 'alert' });
    const go = h('button', {
      class: 'btn primary block',
      onClick: async () => {
        err.textContent = '';
        go.disabled = true;
        go.textContent = 'Подключаю…';
        try {
          await sync.connect(repoIn.value, tokIn.value);
          toast('Облако подключено');
          render();
        } catch (e) {
          err.textContent = e.message;
          go.disabled = false;
          go.textContent = 'Подключить';
        }
      },
    }, 'Подключить');
    return h(
      'section',
      { class: 'card' },
      h('h3', null, 'Облако (GitHub)'),
      h('p', { class: 'muted' }, 'Записи сохраняются в твой приватный репозиторий и подтягиваются на любом устройстве. На телефоне остаётся только рабочая копия для зала без связи.'),
      h('label', { class: 'lbl' }, 'Репозиторий', repoIn),
      h('label', { class: 'lbl' }, 'Токен доступа', tokIn),
      err,
      go,
      h(
        'details',
        null,
        h('summary', null, 'Как получить токен'),
        h(
          'ol',
          { class: 'steps muted' },
          h('li', null, 'GitHub → фото профиля → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token.'),
          h('li', null, 'Repository access → Only select repositories → выбери репозиторий с данными.'),
          h('li', null, 'Permissions → Repository permissions → Contents: Read and write.'),
          h('li', null, 'Generate token и скопируй токен: GitHub покажет его один раз.'),
        ),
      ),
    );
  }

  const needToken = st.state === 'error' && (st.kind === 'auth' || st.kind === 'perm');
  let tokenForm = null;
  if (needToken) {
    const tokIn = h('input', { class: 'field', type: 'password', placeholder: 'новый токен github_pat_…', autocomplete: 'off', 'aria-label': 'Новый токен доступа' });
    tokenForm = h(
      'div',
      null,
      tokIn,
      h('button', {
        class: 'btn primary block',
        onClick: async () => {
          try {
            await sync.setToken(tokIn.value);
            render();
          } catch (e) {
            toast(e.message);
          }
        },
      }, 'Сохранить токен'),
    );
  }
  return h(
    'section',
    { class: 'card' },
    h('h3', null, 'Облако (GitHub)'),
    line,
    h('p', { class: 'sub-note' }, `Репозиторий: ${st.repo}`),
    tokenForm,
    h('button', { class: 'btn block', onClick: () => sync.syncNow({ manual: true }) }, 'Синхронизировать сейчас'),
    h('button', { class: 'btn danger block', onClick: () => { if (confirm('Отключить облако? Записи на телефоне останутся, токен будет стёрт с телефона. Данные в репозитории тоже останутся.')) { sync.disconnect(); toast('Облако отключено'); render(); } } }, 'Отключить облако'),
  );
}

function viewMore() {
  const st = store.state;
  const s = st.settings;
  const top = topbar(h('h1', null, 'Ещё'));
  const today = todayKey();

  const toggle = (label, hint, key) =>
    h('label', { class: 'toggle' }, h('span', { class: 'tg-text' }, h('span', null, label), hint && h('span', { class: 'sub-note' }, hint)), h('input', { class: 'switch', type: 'checkbox', checked: s[key], onChange: (e) => { s[key] = e.target.checked; store.save(); syncWake(); } }));


  const exList = [...st.exercises].sort((a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group) || a.name.localeCompare(b.name, 'ru'));
  const fileInput = h('input', {
    type: 'file', accept: 'application/json,.json', class: 'sr-only', tabIndex: -1,
    onChange: async (e) => {
      const f = e.target.files[0];
      e.target.value = '';
      if (!f) return;
      try {
        const data = normalize(JSON.parse(await f.text()));
        if (!data) throw new Error('bad');
        const n = Object.keys(data.workouts).length;
        if (!confirm(`В копии тренировок: ${n}. ${sync.connected ? 'Данные на телефоне и в облаке будут заменены' : 'Данные на этом телефоне будут заменены'}. Продолжить?`)) return;
        store.replace(data, { restamp: true });
        toast('Данные загружены');
        render();
      } catch {
        toast('Это не файл копии «Подходов»');
      }
    },
  });
  const exportAs = async (name, text, mime) => {
    if (await shareOrDownload(name, text, mime)) {
      store.markExported(new Date().toISOString());
      render();
    }
  };
  const last = st.meta.lastExport ? fmtDay(st.meta.lastExport.slice(0, 10)) : null;

  const body = [
    h('section', { class: 'card' }, h('h3', null, 'Экран'), toggle('Не гасить экран', 'Пока открыта тренировка (если телефон позволяет)', 'wakeLock')),
    h(
      'section',
      { class: 'card' },
      h('details', null, h('summary', null, `Упражнения (${st.exercises.length})`), h('div', { class: 'list' }, exList.map((e) => h('button', { class: 'row-btn', onClick: () => openExerciseEditor(e) }, h('span', { class: 'rb-title' }, e.name), h('span', { class: 'rb-sub' }, e.group))), h('button', { class: 'btn ghost block plus', onClick: () => openExerciseEditor({ name: '', group: 'Другое' }) }, 'Новое упражнение'))),
    ),
    syncCard(),
    h(
      'section',
      { class: 'card' },
      h('h3', null, 'Данные'),
      sync.connected
        ? h('p', { class: 'muted' }, 'Главная копия лежит в облаке. На телефоне — рабочая копия для зала без связи; если её потерять, записи вернутся из облака.')
        : h('p', { class: 'muted' }, 'Всё хранится только на этом телефоне. Если удалить приложение или очистить данные Safari, записи пропадут — подключи облако выше или время от времени сохраняй копию.'),
      h('p', { class: 'sub-note' }, `Копия на телефоне: ${fmtBytes(store.bytes())}`),
      h('p', { class: 'sub-note' }, last ? `Последний файл-экспорт: ${last}` : 'Файл-экспорт ещё не сохраняли'),
      h('button', { class: 'btn block', onClick: () => exportAs(`podhody-${today}.json`, toJSON(st), 'application/json') }, 'Сохранить копию (JSON)'),
      h('button', { class: 'btn block', onClick: () => fileInput.click() }, 'Загрузить из копии'),
      h('button', { class: 'btn block', onClick: () => exportAs(`podhody-${today}.csv`, toCSV(st), 'text/csv') }, 'Выгрузить таблицу для Excel (CSV)'),
      fileInput,
      h('button', { class: 'btn danger block', onClick: () => { if (confirm(sync.connected ? 'Удалить все тренировки и свои упражнения? Они исчезнут и из облака (в истории репозитория останутся). Это нельзя отменить.' : 'Удалить все тренировки и свои упражнения с этого телефона? Это нельзя отменить.')) { store.reset(); toast('Данные удалены'); render(); } } }, 'Удалить все данные'),
    ),
  ];
  return { top, body };
}

// ───────── запуск ─────────
window.addEventListener('pagehide', () => { store.flush(); keepDraft(); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    store.flush();
    keepDraft();
  } else syncWake();
});
// Приложение закрыли посреди тренировки, не сохранив: возвращаем черновик на тот же день
const kept = readKeptDraft();
if (kept) {
  ui.day = kept.k;
  if (history.state?.day !== kept.k) history.pushState({ day: kept.k }, '');
  setTimeout(() => toast('Вернул несохранённую тренировку'), 400);
}
render();
document.addEventListener('focusout', () => setTimeout(() => sync.poke(), 50));
sync.start();
navigator.storage?.persist?.().catch(() => {});
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.search.includes('sw'))) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
