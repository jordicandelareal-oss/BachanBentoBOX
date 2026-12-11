/**
 * Ordenación multi-criterio para Insumos en Almacén (Catálogo y Precios + Control de Stock).
 * - Soporta nombre (es), precio compra, coste neto unitario, stock actual, categoría, proveedor y recientes.
 * - Coloca valores nulos/vacíos (y 0 en precio ascendente) al final con desempate secundario por nombre A→Z.
 * - Respeta permisos `canViewPrices` y persiste la selección en `sessionStorage`.
 */

const PRICE_SORT_KEYS = new Set([
  'purchase_price_asc',
  'purchase_price_desc',
  'net_cost_asc',
  'net_cost_desc',
]);

export const INGREDIENT_SORT_OPTIONS = [
  { key: 'name_asc', label: 'Nombre: A → Z', column: 'name', dir: 'asc', requiresPrice: false },
  { key: 'name_desc', label: 'Nombre: Z → A', column: 'name', dir: 'desc', requiresPrice: false },
  {
    key: 'purchase_price_asc',
    label: 'Precio compra: Menor a Mayor (€ ↑)',
    column: 'purchase_price',
    dir: 'asc',
    requiresPrice: true,
  },
  {
    key: 'purchase_price_desc',
    label: 'Precio compra: Mayor a Menor (€ ↓)',
    column: 'purchase_price',
    dir: 'desc',
    requiresPrice: true,
  },
  {
    key: 'net_cost_asc',
    label: 'Coste neto unitario: Menor a Mayor (€/kg-ud ↑)',
    column: 'net_cost',
    dir: 'asc',
    requiresPrice: true,
  },
  {
    key: 'net_cost_desc',
    label: 'Coste neto unitario: Mayor a Menor (€/kg-ud ↓)',
    column: 'net_cost',
    dir: 'desc',
    requiresPrice: true,
  },
  { key: 'stock_asc', label: 'Stock actual: Menor a Mayor', column: 'stock', dir: 'asc', requiresPrice: false },
  { key: 'stock_desc', label: 'Stock actual: Mayor a Menor', column: 'stock', dir: 'desc', requiresPrice: false },
  { key: 'category_asc', label: 'Categoría (A → Z)', column: 'category', dir: 'asc', requiresPrice: false },
  { key: 'category_desc', label: 'Categoría (Z → A)', column: 'category', dir: 'desc', requiresPrice: false, hiddenInSelect: true },
  { key: 'provider_asc', label: 'Proveedor (A → Z)', column: 'provider', dir: 'asc', requiresPrice: false },
  { key: 'provider_desc', label: 'Proveedor (Z → A)', column: 'provider', dir: 'desc', requiresPrice: false, hiddenInSelect: true },
  { key: 'no_photo_first', label: 'Sin foto primero', column: 'photo', dir: 'asc', requiresPrice: false },
  { key: 'recent_desc', label: 'Modificados recientemente', column: 'recent', dir: 'desc', requiresPrice: false },
];

export const SORTABLE_COLUMNS = [
  { id: 'name', label: 'Insumo', requiresPrice: false, defaultDir: 'asc' },
  { id: 'category', label: 'Categoría', requiresPrice: false, defaultDir: 'asc' },
  { id: 'provider', label: 'Proveedor', requiresPrice: false, defaultDir: 'asc' },
  { id: 'purchase_price', label: 'Precio Compra', requiresPrice: true, defaultDir: 'asc' },
  { id: 'net_cost', label: 'Coste Unitario', requiresPrice: true, defaultDir: 'asc' },
  { id: 'stock', label: 'Stock', requiresPrice: false, defaultDir: 'asc' },
];

const VALID_KEYS = new Set(INGREDIENT_SORT_OPTIONS.map((o) => o.key));

export function isPriceSortKey(key) {
  return PRICE_SORT_KEYS.has(key);
}

export function sanitizeSortKey(key, canViewPrices = true) {
  if (!key || !VALID_KEYS.has(key)) return 'name_asc';
  if (!canViewPrices && isPriceSortKey(key)) return 'name_asc';
  return key;
}

export function getVisibleSortOptions(canViewPrices = true, activeKey = 'name_asc') {
  return INGREDIENT_SORT_OPTIONS.filter((opt) => {
    if (opt.requiresPrice && !canViewPrices) return false;
    if (opt.hiddenInSelect && opt.key !== activeKey) return false;
    return true;
  });
}

export function getSortMeta(sortKey) {
  return INGREDIENT_SORT_OPTIONS.find((o) => o.key === sortKey) || INGREDIENT_SORT_OPTIONS[0];
}

export function toggleSortColumn(currentSortKey, columnId) {
  const current = getSortMeta(currentSortKey);
  if (current.column === columnId) {
    const nextDir = current.dir === 'asc' ? 'desc' : 'asc';
    const nextKey = `${columnId}_${nextDir}`;
    if (VALID_KEYS.has(nextKey)) return nextKey;
  }
  const colMeta = SORTABLE_COLUMNS.find((c) => c.id === columnId);
  const defaultDir = colMeta?.defaultDir || 'asc';
  const targetKey = `${columnId}_${defaultDir}`;
  return VALID_KEYS.has(targetKey) ? targetKey : 'name_asc';
}

export function loadSavedSort(storageKey, canViewPrices = true) {
  try {
    const saved = sessionStorage.getItem(storageKey);
    return sanitizeSortKey(saved, canViewPrices);
  } catch {
    return 'name_asc';
  }
}

export function saveSort(storageKey, sortKey) {
  try {
    sessionStorage.setItem(storageKey, sortKey);
  } catch {
    // ignore storage errors
  }
}

const compareNamesEs = (a, b) =>
  (a?.name || '').localeCompare(b?.name || '', 'es', { sensitivity: 'base' });

const getProviderLabel = (ing) => {
  const prov = Array.isArray(ing?.providers) ? ing.providers[0] : ing?.providers;
  const raw = ing?.provider_name || prov?.name || ing?.provider || '';
  return raw && raw !== 'null' ? raw.trim() : '';
};

const getCategoryLabel = (ing) => {
  const raw = ing?.category_name || ing?.categories?.name || '';
  return raw ? raw.trim() : '';
};

const getModifiedTimestamp = (ing) => {
  const candidates = [ing?.price_changed_at, ing?.updated_at, ing?.last_updated, ing?.created_at];
  let maxMs = 0;
  for (const c of candidates) {
    if (!c) continue;
    const ms = new Date(c).getTime();
    if (Number.isFinite(ms) && ms > maxMs) maxMs = ms;
  }
  return maxMs;
};

/**
 * Devuelve una nueva copia ordenada del listado de insumos filtrado.
 */
export function sortIngredientsList(list = [], rawSortKey = 'name_asc', canViewPrices = true) {
  const sortKey = sanitizeSortKey(rawSortKey, canViewPrices);
  const copy = [...(list || [])];

  copy.sort((a, b) => {
    switch (sortKey) {
      case 'name_asc':
        return compareNamesEs(a, b);

      case 'name_desc':
        return compareNamesEs(b, a);

      case 'purchase_price_asc':
      case 'purchase_price_desc': {
        const isAsc = sortKey === 'purchase_price_asc';
        const rawA = a?.purchase_price;
        const rawB = b?.purchase_price;
        const valA = rawA === null || rawA === undefined || rawA === '' ? null : Number(rawA);
        const valB = rawB === null || rawB === undefined || rawB === '' ? null : Number(rawB);
        // En ascendente, nulos/0 al final para no enterrar insumos con precio real
        const missingA = valA === null || !Number.isFinite(valA) || (isAsc && valA <= 0);
        const missingB = valB === null || !Number.isFinite(valB) || (isAsc && valB <= 0);
        if (missingA && missingB) return compareNamesEs(a, b);
        if (missingA) return 1;
        if (missingB) return -1;
        const diff = isAsc ? valA - valB : valB - valA;
        return Math.abs(diff) > 0.00001 ? diff : compareNamesEs(a, b);
      }

      case 'net_cost_asc':
      case 'net_cost_desc': {
        const isAsc = sortKey === 'net_cost_asc';
        const rawA = a?.net_cost_per_unit ?? a?.cost_per_unit;
        const rawB = b?.net_cost_per_unit ?? b?.cost_per_unit;
        const valA = rawA === null || rawA === undefined || rawA === '' ? null : Number(rawA);
        const valB = rawB === null || rawB === undefined || rawB === '' ? null : Number(rawB);
        const missingA = valA === null || !Number.isFinite(valA) || (isAsc && valA <= 0);
        const missingB = valB === null || !Number.isFinite(valB) || (isAsc && valB <= 0);
        if (missingA && missingB) return compareNamesEs(a, b);
        if (missingA) return 1;
        if (missingB) return -1;
        const diff = isAsc ? valA - valB : valB - valA;
        return Math.abs(diff) > 0.00001 ? diff : compareNamesEs(a, b);
      }

      case 'stock_asc':
      case 'stock_desc': {
        const isAsc = sortKey === 'stock_asc';
        const rawA = a?.stock;
        const rawB = b?.stock;
        const valA = rawA === null || rawA === undefined || rawA === '' ? null : Number(rawA);
        const valB = rawB === null || rawB === undefined || rawB === '' ? null : Number(rawB);
        const missingA = valA === null || !Number.isFinite(valA);
        const missingB = valB === null || !Number.isFinite(valB);
        if (missingA && missingB) return compareNamesEs(a, b);
        if (missingA) return 1;
        if (missingB) return -1;
        const diff = isAsc ? valA - valB : valB - valA;
        return Math.abs(diff) > 0.00001 ? diff : compareNamesEs(a, b);
      }

      case 'category_asc':
      case 'category_desc': {
        const isAsc = sortKey === 'category_asc';
        const catA = getCategoryLabel(a);
        const catB = getCategoryLabel(b);
        if (!catA && !catB) return compareNamesEs(a, b);
        if (!catA) return 1;
        if (!catB) return -1;
        const cmp = catA.localeCompare(catB, 'es', { sensitivity: 'base' });
        if (cmp !== 0) return isAsc ? cmp : -cmp;
        return compareNamesEs(a, b);
      }

      case 'provider_asc':
      case 'provider_desc': {
        const isAsc = sortKey === 'provider_asc';
        const provA = getProviderLabel(a);
        const provB = getProviderLabel(b);
        if (!provA && !provB) return compareNamesEs(a, b);
        if (!provA) return 1;
        if (!provB) return -1;
        const cmp = provA.localeCompare(provB, 'es', { sensitivity: 'base' });
        if (cmp !== 0) return isAsc ? cmp : -cmp;
        return compareNamesEs(a, b);
      }

      case 'no_photo_first': {
        const hasA = Boolean(typeof a?.image_url === 'string' && a.image_url.trim());
        const hasB = Boolean(typeof b?.image_url === 'string' && b.image_url.trim());
        if (hasA !== hasB) return hasA ? 1 : -1;
        return compareNamesEs(a, b);
      }

      case 'recent_desc': {
        const tsA = getModifiedTimestamp(a);
        const tsB = getModifiedTimestamp(b);
        if (tsA !== tsB) return tsB - tsA;
        return compareNamesEs(a, b);
      }

      default:
        return compareNamesEs(a, b);
    }
  });

  return copy;
}
