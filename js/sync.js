// Синхронизация с облаком: файл data.json в твоём приватном репозитории на GitHub.
//
// Принцип «сначала локально»: любая правка сразу пишется на телефон, а в облако уходит
// следом, когда есть связь. В зале без интернета ничего не ломается — отправится потом.
// Токен хранится только в localStorage этого телефона (отдельный ключ) и в копию данных не попадает.

import { normalize } from './store.js';
import { mergeStates, serialize, sameState } from './merge.js';

const CFG_KEY = 'podhody.sync.v1';
const FILE = 'data.json';
const API = 'https://api.github.com';
const TIMEOUT_MS = 20000;
const ATTEMPTS = 6;

export class SyncError extends Error {
  constructor(kind, message) {
    super(message);
    this.kind = kind;
  }
}
// Эти ошибки сами не пройдут — повторять бессмысленно, пока человек что-то не поменяет.
const BLOCKING = new Set(['auth', 'perm', 'notfound', 'public', 'data']);

// ───────── мелочи ─────────
/** «логин/репозиторий» или ссылка на репозиторий → {owner, repo}; иначе null. */
export function parseRepo(text) {
  const s = String(text || '')
    .trim()
    .replace(/^https?:\/\/(www\.)?github\.com\//i, '')
    .replace(/\/+$/, '')
    .replace(/\.git$/i, '');
  const m = /^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})$/.exec(s);
  return m ? { owner: m[1], repo: m[2] } : null;
}

export function b64enc(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
export function b64dec(b64) {
  const bin = atob(String(b64).replace(/\s/g, ''));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

const clone = (x) => JSON.parse(JSON.stringify(x));

/**
 * @param {object} o
 * @param {object} o.store      хранилище из store.js
 * @param {object} o.storage    localStorage (или заглушка с getItem/setItem/removeItem)
 * @param {Function} [o.fetch]  для тестов
 * @param {Function} [o.busy]   true, если человек сейчас вводит данные: тогда чужие правки не подставляем
 * @param {Function} [o.onApplied] вызывается, когда из облака пришли новые данные
 * @param {Function} [o.onStatus]  вызывается при каждой смене статуса
 * @param {number} [o.debounceMs]  через сколько после правки отправлять в облако
 */
export function createSync({ store, storage, fetch: fetchImpl, busy = () => false, onApplied = () => {}, onStatus = () => {}, debounceMs = 3000 }) {
  const doFetch = fetchImpl ?? ((...a) => globalThis.fetch(...a));
  let cfg = loadCfg();
  let running = null;
  let again = false;
  let timer = null;
  let blocked = false;
  let deferred = false;
  let attached = false;
  let lastRunAt = 0;
  let status = { state: cfg ? 'pending' : 'off', message: '', kind: null };

  function loadCfg() {
    try {
      const c = JSON.parse(storage.getItem(CFG_KEY) || 'null');
      return c && c.owner && c.repo && c.token ? c : null;
    } catch {
      return null;
    }
  }
  function saveCfg() {
    try {
      if (cfg) storage.setItem(CFG_KEY, JSON.stringify(cfg));
      else storage.removeItem?.(CFG_KEY);
    } catch {
      /* нет места — настройки не сохранятся, придётся подключать заново */
    }
  }
  function set(state, message = '', kind = null) {
    status = { state, message, kind };
    onStatus(api.status);
  }
  function schedule(ms) {
    if (!cfg || blocked) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      api.syncNow();
    }, ms);
    timer.unref?.();
  }

  // ───────── GitHub API ─────────
  async function gh(method, path, { body, accept = 'application/vnd.github+json' } = {}) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      return await doFetch(`${API}${path}`, {
        method,
        headers: { Authorization: `Bearer ${cfg.token}`, Accept: accept, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
      });
    } catch {
      throw new SyncError('network', 'Нет связи с GitHub');
    } finally {
      clearTimeout(t);
    }
  }

  async function failure(res, what) {
    const j = await res.json().catch(() => ({}));
    const text = typeof j?.message === 'string' ? j.message : '';
    if (res.status === 401) return new SyncError('auth', 'GitHub не принял токен: он неверный или истёк. Создай новый и вставь ниже.');
    if (res.status === 403 || res.status === 429) {
      if (res.headers?.get?.('x-ratelimit-remaining') === '0' || /rate limit/i.test(text)) return new SyncError('rate', 'GitHub просит подождать (лимит запросов). Попробую позже.');
      return new SyncError('perm', 'У токена нет прав на запись. Нужно разрешение Contents: Read and write для репозитория с данными.');
    }
    if (res.status === 404) {
      return new SyncError(
        what === 'write' ? 'perm' : 'notfound',
        what === 'write'
          ? 'Не удалось записать в репозиторий. Проверь у токена право Contents: Read and write.'
          : 'Репозиторий не найден, либо токен не даёт к нему доступ. Проверь название и доступ токена.',
      );
    }
    if (res.status === 409 || res.status === 422) return new SyncError('conflict', 'Файл в облаке изменился');
    return new SyncError('http', `GitHub ответил ${res.status}${text ? `: ${text}` : ''}`);
  }

  const filePath = () => `/repos/${cfg.owner}/${cfg.repo}/contents/${FILE}`;

  /** Читает data.json. Нет файла → text: null. */
  async function getFile() {
    // ?t= — чтобы браузер не отдал устаревший ответ из своего кэша
    const res = await gh('GET', `${filePath()}?t=${Date.now()}`);
    if (res.status === 404) return { text: null, sha: null };
    if (!res.ok) throw await failure(res, 'read');
    const j = await res.json();
    if (Array.isArray(j) || j?.type === 'dir') throw new SyncError('data', 'В репозитории «data.json» — это папка. Удали её или выбери другой репозиторий.');
    let text;
    if (j.encoding === 'base64' && typeof j.content === 'string' && (j.content || !j.size)) {
      text = b64dec(j.content);
    } else {
      // файл больше 1 МБ — GitHub не кладёт его в ответ, берём «сырым»
      const raw = await gh('GET', `${filePath()}?t=${Date.now()}`, { accept: 'application/vnd.github.raw+json' });
      if (!raw.ok) throw await failure(raw, 'read');
      text = await raw.text();
    }
    return { text: text.trim() ? text : null, sha: j.sha };
  }

  async function putFile(text, sha) {
    const res = await gh('PUT', filePath(), {
      body: { message: `Синхронизация ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`, content: b64enc(text), ...(sha ? { sha } : {}) },
    });
    if (!res.ok) throw await failure(res, 'write');
  }

  // ───────── один проход синхронизации ─────────
  async function runOnce() {
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      store.flush();
      const rev0 = store.rev;
      const local = clone(store.state);

      const { text, sha } = await getFile();
      let remote = null;
      if (text != null) {
        let parsed = null;
        try {
          parsed = JSON.parse(text);
        } catch {
          /* ниже */
        }
        remote = normalize(parsed);
        if (!remote) throw new SyncError('data', 'Файл data.json в облаке повреждён или от другой версии приложения. Синхронизацию остановил, чтобы ничего не затереть.');
      }
      if (store.rev !== rev0 || store.pending) continue; // пока ждали ответ, данные поменялись — начинаем заново

      const merged = remote ? mergeStates(local, remote) : local;
      const toRemote = !remote || !sameState(merged, remote);
      const toLocal = !sameState(merged, local);

      if (toRemote) {
        try {
          await putFile(serialize(merged), sha);
        } catch (e) {
          if (e.kind === 'conflict') continue; // кто-то успел записать раньше (или файл только что появился)
          throw e;
        }
      }
      if (store.rev !== rev0 || store.pending) continue; // правили во время отправки: отправим и это

      if (toLocal) {
        if (busy()) {
          deferred = true; // человек сейчас вводит данные — подставим чуть позже
          return;
        }
        store.adopt(merged);
        onApplied();
      }
      deferred = false;
      return;
    }
    throw new SyncError('busy', 'Данные часто менялись во время синхронизации');
  }

  // ───────── публичное ─────────
  const api = {
    get connected() {
      return !!cfg;
    },
    get repo() {
      return cfg ? `${cfg.owner}/${cfg.repo}` : '';
    },
    get status() {
      return { ...status, connected: !!cfg, repo: api.repo, lastSyncAt: cfg?.lastSyncAt ?? null, hasDeferred: deferred };
    },

    /** Подключает облако. Бросает SyncError с понятным текстом, если не вышло. */
    async connect(repoText, token) {
      const parsed = parseRepo(repoText);
      if (!parsed) throw new SyncError('input', 'Репозиторий пишется как «логин/название», например ivan/podhody-data.');
      const tok = String(token || '').trim();
      if (!tok || /\s/.test(tok)) throw new SyncError('input', 'Вставь токен целиком, без пробелов.');
      const prev = cfg;
      cfg = { ...parsed, token: tok, lastSyncAt: null };
      try {
        const res = await gh('GET', `/repos/${cfg.owner}/${cfg.repo}?t=${Date.now()}`);
        if (!res.ok) throw await failure(res, 'read');
        const info = await res.json();
        if (info.private === false) {
          throw new SyncError('public', 'Этот репозиторий публичный — тренировки увидит любой. Сделай его приватным (Settings → Danger zone → Change visibility) и подключай снова.');
        }
        blocked = false;
        saveCfg();
        const r = await api.syncNow({ manual: true });
        if (r.state === 'error' || r.state === 'offline') throw new SyncError(r.kind || 'network', r.message);
      } catch (e) {
        cfg = prev;
        saveCfg();
        set(cfg ? 'pending' : 'off');
        throw e instanceof SyncError ? e : new SyncError('http', 'Не получилось подключиться');
      }
      return api.status;
    },

    /** Меняет токен у уже подключённого репозитория (старый истёк). */
    async setToken(token) {
      const tok = String(token || '').trim();
      if (!cfg) return api.status;
      if (!tok || /\s/.test(tok)) throw new SyncError('input', 'Вставь токен целиком, без пробелов.');
      cfg.token = tok;
      saveCfg();
      return api.syncNow({ manual: true });
    },

    /** Отключает облако. Данные на телефоне остаются, токен стирается. */
    disconnect() {
      clearTimeout(timer);
      cfg = null;
      blocked = false;
      deferred = false;
      saveCfg();
      set('off');
    },

    async syncNow({ manual = false } = {}) {
      if (!cfg) return api.status;
      if (manual) blocked = false;
      if (blocked) return api.status;
      if (running) {
        again = true;
        return running;
      }
      clearTimeout(timer);
      running = (async () => {
        set('syncing', 'Синхронизация…');
        try {
          await runOnce();
          lastRunAt = Date.now();
          cfg.lastSyncAt = lastRunAt;
          saveCfg();
          if (deferred) {
            set('pending', 'Ждёт, пока закончишь ввод');
            schedule(2500);
          } else if (store.pending || again) {
            set('pending', 'Изменения ждут отправки');
          } else {
            set('idle');
          }
        } catch (e) {
          const err = e instanceof SyncError ? e : new SyncError('http', 'Не получилось синхронизировать');
          if (err.kind === 'network') {
            set('offline', 'Нет связи — отправлю, когда появится');
            schedule(60000);
          } else if (err.kind === 'busy' || err.kind === 'conflict') {
            set('pending', 'Изменения ждут отправки');
            schedule(2000);
          } else if (err.kind === 'rate') {
            set('error', err.message, err.kind);
            schedule(120000);
          } else {
            if (BLOCKING.has(err.kind)) blocked = true;
            set('error', err.message, err.kind);
          }
        } finally {
          running = null;
          if (again) {
            again = false;
            schedule(300);
          }
        }
        return api.status;
      })();
      return running;
    },

    /** Запускает слежение: синхронизация при запуске, при возвращении в приложение, при появлении сети. */
    start() {
      if (typeof window === 'undefined' || attached) return;
      attached = true;
      window.addEventListener('online', () => schedule(500));
      document.addEventListener('visibilitychange', () => {
        if (!cfg) return;
        if (document.visibilityState === 'hidden') {
          store.flush();
          if (status.state === 'pending' || status.state === 'offline') api.syncNow(); // успеть отправить перед уходом из приложения
        } else if (Date.now() - lastRunAt > 20000) {
          schedule(300);
        }
      });
      schedule(200);
    },

    /** Вызывать, когда человек закончил ввод: если подстановка из облака ждала, пора. */
    poke() {
      if (deferred) schedule(300);
    },
  };

  // Любая запись правок на телефон → через пару секунд отправка в облако.
  const prevOnChange = store.onChange;
  store.onChange = () => {
    prevOnChange?.();
    if (!cfg) return;
    if (!running && status.state !== 'error') set('pending', 'Изменения ждут отправки');
    schedule(debounceMs);
  };

  return api;
}
