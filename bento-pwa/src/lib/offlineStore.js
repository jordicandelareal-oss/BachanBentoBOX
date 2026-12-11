/**
 * offlineStore.js — Resiliencia Offline en 3 Niveles (IndexedDB + Cola Outbox Idempotente)
 *
 * Nivel 1: Caché de catálogo (menu_items, categorías, restaurant_tables, customers, staff y verificadores PIN)
 * Nivel 2: Persistencia viva de mesas abiertas, carrito/borrador activo y sesión de caja
 * Nivel 3: Cola Outbox idempotente (client_tx_id UUID) con drenaje automático al recuperar red
 */

const DB_NAME = 'bachan_pos_offline_v1';
const DB_VERSION = 1;
const STORE_NAME = 'kv';

export const OFFLINE_KEYS = {
  MENU_ITEMS: 'menu_items',
  MENU_CATEGORIES: 'menu_categories',
  RESTAURANT_TABLES: 'restaurant_tables',
  CUSTOMERS: 'customers',
  STAFF_DIRECTORY: 'staff_directory',
  STAFF_ROLES: 'staff_roles',
  STAFF_PIN_VERIFIERS: 'staff_pin_verifiers',
  OPEN_ORDERS: 'open_orders',
  ACTIVE_POS_DRAFT: 'active_pos_draft',
  CASH_OPEN_SESSION: 'cash_open_session',
  CASH_CLOSED_SESSIONS: 'cash_closed_sessions',
  OFFLINE_OUTBOX: 'offline_outbox',
  RESERVATIONS_CACHE: 'reservations_cache',
  STAFF_SHIFT_STATUSES: 'staff_shift_statuses',
};

const PRINT_HISTORY_LS_KEY = 'bachan_print_history_v1';

let dbPromise = null;

function openDB() {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

export async function idbGet(key, fallback = null) {
  const db = await openDB();
  if (db) {
    try {
      const val = await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      if (val !== undefined) return val;
    } catch {
      // Fallback a localStorage
    }
  }
  try {
    const raw = localStorage.getItem(`bachan_idb_${key}`);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

export async function idbSet(key, value) {
  const db = await openDB();
  if (db) {
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(value, key);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      });
      return true;
    } catch {
      // Fallback a localStorage
    }
  }
  try {
    localStorage.setItem(`bachan_idb_${key}`, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export async function idbDelete(key) {
  const db = await openDB();
  if (db) {
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(key);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // ignore
    }
  }
  try {
    localStorage.removeItem(`bachan_idb_${key}`);
  } catch {
    // ignore
  }
}

export function generateUUID() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function isNetworkError(err) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed') ||
    msg.includes('fetch') && msg.includes('abort') ||
    msg.includes('timeout')
  );
}

// ─── SHA-256 (Web Crypto + Fallback puro JS para entornos HTTP LAN) ──────────
function sha256FallbackHex(ascii) {
  const rightRotate = (value, amount) => (value >>> amount) | (value << (32 - amount));
  const mathPow = Math.pow;
  const maxWord = mathPow(2, 32);
  let result = '';
  const words = [];
  const asciiBitLength = ascii.length * 8;
  const hash = [];
  const k = [];
  let primeCounter = 0;
  const isComposite = {};
  for (let candidate = 2; primeCounter < 64; candidate++) {
    if (!isComposite[candidate]) {
      for (let i = 0; i < 313; i += candidate) isComposite[i] = candidate;
      hash[primeCounter] = (mathPow(candidate, 0.5) * maxWord) | 0;
      k[primeCounter++] = (mathPow(candidate, 1 / 3) * maxWord) | 0;
    }
  }
  ascii += '\x80';
  while ((ascii.length % 64) - 56) ascii += '\x00';
  for (let i = 0; i < ascii.length; i++) {
    const j = ascii.charCodeAt(i);
    words[i >> 2] |= j << (((3 - i) % 4) * 8);
  }
  words[words.length] = (asciiBitLength / maxWord) | 0;
  words[words.length] = asciiBitLength;

  for (let j = 0; j < words.length; ) {
    const w = words.slice(j, (j += 16));
    const oldHash = hash.slice(0);
    for (let i = 0; i < 64; i++) {
      const w15 = w[i - 15];
      const w2 = w[i - 2];
      const a = hash[0];
      const e = hash[4];
      const temp1 =
        hash[7] +
        (rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25)) +
        ((e & hash[5]) ^ (~e & hash[6])) +
        k[i] +
        (w[i] =
          i < 16
            ? w[i]
            : (w[i - 16] +
                (rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3)) +
                w[i - 7] +
                (rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10))) |
              0);
      const temp2 =
        (rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22)) +
        ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
      hash[7] = hash[6];
      hash[6] = hash[5];
      hash[5] = hash[4];
      hash[4] = (hash[3] + temp1) | 0;
      hash[3] = hash[2];
      hash[2] = hash[1];
      hash[1] = hash[0];
      hash[0] = (temp1 + temp2) | 0;
    }
    for (let i = 0; i < 8; i++) hash[i] = (hash[i] + oldHash[i]) | 0;
  }
  for (let i = 0; i < 8; i++) {
    for (let j = 3; j + 1; j--) {
      const b = (hash[i] >> (j * 8)) & 255;
      result += (b < 16 ? '0' : '') + b.toString(16);
    }
  }
  return result;
}

export async function sha256Hex(text) {
  const input = String(text ?? '');
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
      const bytes = new TextEncoder().encode(input);
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // Fallback abajo
  }
  return sha256FallbackHex(input);
}

/**
 * Verifica el PIN de 4 dígitos offline contra el verificador salteado SHA-256
 * guardado en IndexedDB para el dispositivo previamente autorizado.
 */
export async function verifyStaffPinOffline(staffId, pin) {
  const cleanPin = String(pin || '').trim();
  if (!/^[0-9]{4}$/.test(cleanPin)) {
    return { ok: false, error: 'El PIN debe tener 4 dígitos numéricos.' };
  }

  const verifiers = await idbGet(OFFLINE_KEYS.STAFF_PIN_VERIFIERS, {});
  const entry = verifiers?.[staffId];
  if (!entry?.salt || !entry?.verifier) {
    return {
      ok: false,
      error: 'Este operario aún no tiene credencial offline en caché. Inicia sesión una vez con red.',
    };
  }

  const candidate = await sha256Hex(`${entry.salt}:${staffId}:${cleanPin}`);
  if (candidate !== entry.verifier) {
    return { ok: false, error: 'PIN incorrecto (modo offline).' };
  }

  const [directory, roles] = await Promise.all([
    idbGet(OFFLINE_KEYS.STAFF_DIRECTORY, []),
    idbGet(OFFLINE_KEYS.STAFF_ROLES, []),
  ]);

  const member = (directory || []).find((m) => m.id === staffId && m.is_active !== false);
  if (!member) {
    return { ok: false, error: 'Operario no encontrado en caché local.' };
  }

  const role = (roles || []).find((r) => r.id === member.role_id);
  return {
    ok: true,
    offlineVerified: true,
    staff: {
      id: member.id,
      name: member.name,
      avatar_emoji: member.avatar_emoji,
      avatar_color: member.avatar_color,
      avatar_url: member.avatar_url || null,
      role_id: member.role_id,
      role_label: role?.label || member.role_label || member.role_id,
      default_landing_route: role?.default_landing_route || member.default_landing_route || '/',
      preferred_language: member.preferred_language === 'ja' ? 'ja' : 'es',
      permissions: role?.permissions || {},
    },
  };
}

// ─── Nivel 3: Cola Offline Idempotente (Outbox) ──────────────────────────────
export async function getOfflineOutbox() {
  const list = await idbGet(OFFLINE_KEYS.OFFLINE_OUTBOX, []);
  return Array.isArray(list) ? list : [];
}

export async function enqueueOfflineOp(op) {
  const list = await getOfflineOutbox();
  const entry = {
    id: op.id || generateUUID(),
    type: op.type, // 'MARCH_ROUND' | 'CLOSE_ORDER'
    clientTxId: op.clientTxId || generateUUID(),
    payload: op.payload,
    summary: op.summary || '',
    createdAt: op.createdAt || new Date().toISOString(),
    attempts: 0,
    lastError: null,
  };
  const next = [...list, entry];
  await idbSet(OFFLINE_KEYS.OFFLINE_OUTBOX, next);
  return { entry, queue: next };
}

export async function drainOfflineOutbox(supabase) {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    const current = await getOfflineOutbox();
    return { synced: 0, remaining: current.length, queue: current };
  }

  const queue = await getOfflineOutbox();
  if (queue.length === 0) {
    return { synced: 0, remaining: 0, queue: [] };
  }

  const remaining = [];
  let synced = 0;
  let stopForNetwork = false;

  for (let i = 0; i < queue.length; i++) {
    const op = queue[i];
    if (stopForNetwork) {
      remaining.push(op);
      continue;
    }

    try {
      if (op.type === 'MARCH_ROUND') {
        const p = { ...op.payload };
        // En drenaje offline omitimos expected_version estricto si el pedido se abrió offline
        if (p._offlineLocalOnly) {
          p.p_order_id = null;
          p.p_expected_version = null;
          delete p._offlineLocalOnly;
        }
        const { data, error } = await supabase.rpc('march_order_round', p);
        if (error) throw error;
        if (data && data.ok === false && !data.conflict) {
          throw new Error(data.error || 'Error sincronizando ronda');
        }
        synced += 1;
      } else if (op.type === 'CLOSE_ORDER') {
        const p = { ...op.payload };
        if (p._offlineLocalOnly) {
          p.p_order_id = null;
          p.p_expected_version = null;
          delete p._offlineLocalOnly;
        }
        const { data, error } = await supabase.rpc('close_pos_order', p);
        if (error) throw error;
        if (data && data.ok === false && !data.conflict) {
          throw new Error(data.error || 'Error sincronizando cobro');
        }
        synced += 1;
      } else if (op.type === 'TIME_LOG') {
        const p = { ...op.payload };
        const { data, error } = await supabase.rpc('record_staff_time_event', p);
        if (error) throw error;
        if (data && data.ok === false && !data.idempotent_replay) {
          throw new Error(data.error || 'Error sincronizando fichaje horario');
        }
        synced += 1;
      } else {
        synced += 1;
      }
    } catch (err) {
      if (isNetworkError(err)) {
        stopForNetwork = true;
      }
      remaining.push({
        ...op,
        attempts: (op.attempts || 0) + 1,
        lastError: err?.message || String(err),
      });
    }
  }

  await idbSet(OFFLINE_KEYS.OFFLINE_OUTBOX, remaining);
  return { synced, remaining: remaining.length, queue: remaining };
}

// ─── Historial Local de Impresiones (Últimas 5 para Reimpresión en 1 Toque) ──
export function getPrintHistory() {
  try {
    const raw = localStorage.getItem(PRINT_HISTORY_LS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function recordPrintJob(job) {
  try {
    const prev = getPrintHistory();
    const entry = {
      id: generateUUID(),
      kind: job.kind, // 'kitchen' | 'receipt' | 'z_report'
      label: job.label || 'Documento 80mm',
      order: job.order || null,
      round: job.round || null,
      meta: job.meta || {},
      printedAt: new Date().toISOString(),
    };
    const next = [entry, ...prev].slice(0, 5);
    localStorage.setItem(PRINT_HISTORY_LS_KEY, JSON.stringify(next));
    return next;
  } catch {
    return [];
  }
}

export function getLastPrintByKind(kind) {
  const hist = getPrintHistory();
  return hist.find((j) => j.kind === kind) || null;
}
