/**
 * Metadatos culinarios para fichas técnicas de Elaboraciones y Bento&Teishoku
 */

export const COOKING_TYPES = [
  { value: 'Fuego',        label: 'Fuego',        emoji: '🔥', bg: '#fff7ed', color: '#c2410c', border: '#fdba74' },
  { value: 'Plancha',      label: 'Plancha',      emoji: '🍳', bg: '#fef3c7', color: '#b45309', border: '#fcd34d' },
  { value: 'Sous-vide',    label: 'Sous-vide',    emoji: '🌡️', bg: '#e0f2fe', color: '#0369a1', border: '#7dd3fc' },
  { value: 'Horno',        label: 'Horno',        emoji: '♨️', bg: '#fee2e2', color: '#b91c1c', border: '#fca5a5' },
  { value: 'Freidora',     label: 'Freidora',     emoji: '🍤', bg: '#fef9c3', color: '#a16207', border: '#fde047' },
  { value: 'Crudo',        label: 'Crudo',        emoji: '🍣', bg: '#ecfeff', color: '#0e7490', border: '#67e8f9' },
  { value: 'Marinado',     label: 'Marinado',     emoji: '🥣', bg: '#f3e8ff', color: '#6b21a8', border: '#d8b4fe' },
  { value: 'Fermentación', label: 'Fermentación', emoji: '🫙', bg: '#ecfccb', color: '#4d7c0f', border: '#bef264' },
];

export const COOKING_TYPE_MAP = Object.fromEntries(COOKING_TYPES.map((c) => [c.value, c]));
export const COOKING_TYPE_ORDER = Object.fromEntries(COOKING_TYPES.map((c, idx) => [c.value, idx]));

export function normalizeCookingTypes(val) {
  const rawList = Array.isArray(val)
    ? val
    : typeof val === 'string' && val.trim()
    ? val.split(',')
    : [];
  const valid = new Set();
  for (const item of rawList) {
    const clean = typeof item === 'string' ? item.trim() : '';
    if (clean && COOKING_TYPE_MAP[clean]) {
      valid.add(clean);
    }
  }
  return Array.from(valid).sort((a, b) => COOKING_TYPE_ORDER[a] - COOKING_TYPE_ORDER[b]);
}

export const SUGGESTED_UTENSILS = [
  'Wok',
  'Sartén',
  'Olla',
  'Arrocera',
  'Horno',
  'Freidora',
  'Roner / Sous-vide',
  'Plancha',
  'Cuchillo Yanagiba',
  'Tabla de corte',
  'Bol',
  'Colador',
  'Varillas',
  'Termómetro',
  'Esterilla Makisu',
  'Pinzas',
  'Batidora',
];

export const BENTO_FAMILY_CATEGORY_NAMES = ['bentos', 'e-bentos', 'teishoku'];

export function isBentoFamilyCategory(cat) {
  const name = (cat?.Name || cat?.name || '').trim().toLowerCase();
  return BENTO_FAMILY_CATEGORY_NAMES.includes(name);
}

export function formatPrepTime(minutes) {
  if (minutes === null || minutes === undefined || minutes === '') return '';
  const mins = Math.round(Number(minutes));
  if (!Number.isFinite(mins) || mins <= 0) return '';
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}h ${m}min` : `${h}h`;
}

export function normalizeUtensilsList(arr) {
  if (!Array.isArray(arr)) return [];
  const seen = new Set();
  const out = [];
  for (const item of arr) {
    const clean = typeof item === 'string' ? item.trim() : '';
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
  }
  return out;
}

/**
 * Fuente única de verdad en Frontend para el coste unitario de venta en carta/TPV.
 * Mantiene cost_per_portion en €/kg para sub-recetas (yield_scenario = 'weight')
 * y calcula el coste real de 1 ración vendida según serving_weight_g (fallback: net_yield).
 */
export function computeRecipeSaleCost({
  yield_scenario,
  cost_per_portion,
  serving_weight_g,
  net_yield,
} = {}) {
  const baseCost = Number(cost_per_portion) || 0;
  if (yield_scenario === 'weight') {
    const servingW = Number(serving_weight_g) || 0;
    if (servingW > 0) {
      return (baseCost / 1000) * servingW;
    }
    const netY = Number(net_yield) || 0;
    if (netY > 0) {
      return (baseCost / 1000) * netY;
    }
  }
  return baseCost;
}

export function computePlatosPerBatch(netYieldG, servingWeightG) {
  const ny = Number(netYieldG) || 0;
  const sw = Number(servingWeightG) || 0;
  if (ny <= 0 || sw <= 0) return 0;
  return Math.round((ny / sw) * 10) / 10;
}
