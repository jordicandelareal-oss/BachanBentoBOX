/**
 * Parser inteligente de formatos, detección de duplicados y conversión de unidades
 * para la importación masiva desde catálogos externos (Comminport y Tokio Ya).
 */

export const WEIGHT_UNIT_ID = 'c39f0ea5-5325-4876-8395-940b4995ce4a';
export const PIECE_UNIT_ID = '6b013d2c-2079-41fc-a210-2f8e1cb11e41';

export const normalizeText = (s) =>
  (s || '')
    .toString()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const parseNum = (str) => {
  if (typeof str === 'number') return Number.isFinite(str) ? str : null;
  if (!str) return null;
  const n = Number(String(str).replace(',', '.').trim());
  return Number.isFinite(n) ? n : null;
};

export function normalizeCatalogUnit(raw) {
  const u = normalizeText(raw);
  if (!u) return null;
  if (['kg', 'kilo', 'kilos', 'kilogramo', 'kilogramos', 'g', 'gr', 'grs', 'gramo', 'gramos'].includes(u)) {
    return 'KG';
  }
  if (['l', 'lt', 'litro', 'litros', 'ml', 'cl', 'dl'].includes(u)) {
    return 'L';
  }
  if (['ud', 'uds', 'u', 'unidad', 'unidades', 'pz', 'pza', 'pieza', 'piezas', 'hoja', 'hojas', 'bolsa', 'pack'].includes(u)) {
    return 'UD';
  }
  return null;
}

/**
 * Deduce Unidad ('KG' | 'L' | 'UD') y Cantidad (en esa unidad) a partir de las columnas
 * del catálogo y del texto libre de Formato.
 * Ejemplos:
 *  - "1,65 L." -> { unit: 'L', qty: 1.65 }
 *  - "300 gr." -> { unit: 'KG', qty: 0.3 }
 *  - "200 hojas" -> { unit: 'UD', qty: 200 }
 *  - "130 gr. x 5" -> { unit: 'KG', qty: 0.65 }
 *  - "1L / 6 uds." -> { unit: 'L', qty: 1 } (o 6 si el precio sugiere caja completa)
 */
export function parseExternalFormat({ unitRaw, qtyPerFormat, formatRaw, purchasePrice }) {
  const explicitUnit = normalizeCatalogUnit(unitRaw);
  const explicitQty = Number(qtyPerFormat);
  if (explicitUnit && Number.isFinite(explicitQty) && explicitQty > 0) {
    // Si la hoja puso gramos en Unidad="g"/"gr", convertir a KG
    const rawNorm = normalizeText(unitRaw);
    if (['g', 'gr', 'grs', 'gramo', 'gramos'].includes(rawNorm) && explicitQty >= 10) {
      return { unit: 'KG', qty: Math.round((explicitQty / 1000) * 10000) / 10000, inferred: false };
    }
    if (rawNorm === 'ml' && explicitQty >= 10) {
      return { unit: 'L', qty: Math.round((explicitQty / 1000) * 10000) / 10000, inferred: false };
    }
    return { unit: explicitUnit, qty: explicitQty, inferred: false };
  }

  const fmt = String(formatRaw || '').trim();
  if (!fmt) {
    return { unit: explicitUnit || 'UD', qty: 1, inferred: true };
  }

  // 1. Multiplicador tipo "130 gr. x 5" o "5 x 200 ml"
  const multRight = fmt.match(/(\d+(?:[.,]\d+)?)\s*(kg|kilos?|gr?s?\.?|ml\.?|cl\.?|l\.?|lt\.?|litros?)\s*[x×*]\s*(\d+)/i);
  if (multRight) {
    const baseVal = parseNum(multRight[1]) || 0;
    const rawU = multRight[2].toLowerCase().replace(/\./g, '');
    const mult = parseInt(multRight[3], 10) || 1;
    const total = baseVal * mult;
    if (rawU.startsWith('kg') || rawU.startsWith('kilo')) return { unit: 'KG', qty: round4(total), inferred: true };
    if (rawU === 'g' || rawU.startsWith('gr')) return { unit: 'KG', qty: round4(total / 1000), inferred: true };
    if (rawU === 'ml') return { unit: 'L', qty: round4(total / 1000), inferred: true };
    if (rawU === 'cl') return { unit: 'L', qty: round4(total / 100), inferred: true };
    if (rawU.startsWith('l')) return { unit: 'L', qty: round4(total), inferred: true };
  }

  // 2. Formato con barra de caja tipo "1L / 6 uds." o "1Kg / 12 uds." o "454g / 20 uds."
  const slashMatch = fmt.match(/(\d+(?:[.,]\d+)?)\s*(kg|kilos?|gr?s?\.?|ml\.?|cl\.?|l\.?|lt\.?)\s*\/\s*(\d+)\s*(?:uds?|u\.?|pcs?|pzs?)/i);
  if (slashMatch) {
    const baseVal = parseNum(slashMatch[1]) || 0;
    const rawU = slashMatch[2].toLowerCase().replace(/\./g, '');
    const boxCount = parseInt(slashMatch[3], 10) || 1;
    let singleUnit = 'KG';
    let singleQty = baseVal;
    if (rawU.startsWith('kg') || rawU.startsWith('kilo')) {
      singleUnit = 'KG';
      singleQty = baseVal;
    } else if (rawU === 'g' || rawU.startsWith('gr')) {
      singleUnit = 'KG';
      singleQty = baseVal / 1000;
    } else if (rawU === 'ml') {
      singleUnit = 'L';
      singleQty = baseVal / 1000;
    } else if (rawU === 'cl') {
      singleUnit = 'L';
      singleQty = baseVal / 100;
    } else {
      singleUnit = 'L';
      singleQty = baseVal;
    }
    // Si el precio parece de caja completa (> 45€ y >= 4 uds), sugerimos caja; si no, botella/unidad individual
    const price = Number(purchasePrice || 0);
    const useBox = price >= 45 && boxCount >= 4 && singleQty <= 2;
    return {
      unit: explicitUnit || singleUnit,
      qty: round4(useBox ? singleQty * boxCount : singleQty),
      inferred: true,
    };
  }

  // 3. Peso / Volumen simple: "1,65 L.", "300 gr.", "2 kg.", "250 ml."
  const weightVol = fmt.match(/(\d+(?:[.,]\d+)?)\s*(kg|kilos?|gr?s?\.?|ml\.?|cl\.?|dl\.?|l\.?|lt\.?|litros?)(?![a-z])/i);
  if (weightVol) {
    const val = parseNum(weightVol[1]) || 0;
    const rawU = weightVol[2].toLowerCase().replace(/\./g, '');
    if (val > 0) {
      if (rawU.startsWith('kg') || rawU.startsWith('kilo')) return { unit: 'KG', qty: round4(val), inferred: true };
      if (rawU === 'g' || rawU.startsWith('gr')) return { unit: 'KG', qty: round4(val / 1000), inferred: true };
      if (rawU === 'ml') return { unit: 'L', qty: round4(val / 1000), inferred: true };
      if (rawU === 'cl') return { unit: 'L', qty: round4(val / 100), inferred: true };
      if (rawU === 'dl') return { unit: 'L', qty: round4(val / 10), inferred: true };
      if (rawU.startsWith('l')) return { unit: 'L', qty: round4(val), inferred: true };
    }
  }

  // 4. Unidades / hojas / piezas: "200 hojas", "50 uds", "40 pcs", "100 pzs"
  const pieces = fmt.match(/(\d+(?:[.,]\d+)?)\s*(hojas?|uds?\.?|unidades?|pcs?\.?|pzs?\.?|piezas?|bolsas?|sobres?|palillos?)/i);
  if (pieces) {
    const val = parseNum(pieces[1]) || 1;
    return { unit: 'UD', qty: round4(val), inferred: true };
  }

  return { unit: explicitUnit || 'UD', qty: 1, inferred: true };
}

function round4(n) {
  return Math.round(Number(n || 0) * 10000) / 10000;
}

/**
 * Calcula coste neto unitario (€/KG, €/L o €/UD) en tiempo real para la tabla previa.
 */
export function computeCatalogPreviewNetCost(purchasePrice, qty, wastePct = 0) {
  const price = Number(purchasePrice || 0);
  const q = Number(qty || 0);
  const w = Number(wastePct || 0);
  if (price <= 0 || q <= 0) return 0;
  const gross = price / q;
  const divisor = w < 0 ? 1 + Math.abs(w) / 100 : Math.max(1 - w / 100, 0.01);
  return gross / divisor;
}

/**
 * Convierte Unidad ('KG' | 'L' | 'UD') + Cantidad al formato real de `public.ingredients`:
 * - KG / L -> calculation_type: 'peso', unit_id: WEIGHT_UNIT_ID, purchase_format en gramos/ml (qty * 1000)
 * - UD     -> calculation_type: 'unidad', unit_id: PIECE_UNIT_ID, purchase_format en unidades (qty)
 */
export function toDbIngredientUnits(unit, qty) {
  const cleanQty = Math.max(0.001, Number(qty || 1));
  if (unit === 'UD') {
    return {
      calculation_type: 'unidad',
      unit_id: PIECE_UNIT_ID,
      purchase_format: Math.round(cleanQty * 1000) / 1000,
    };
  }
  return {
    calculation_type: 'peso',
    unit_id: WEIGHT_UNIT_ID,
    purchase_format: Math.round(cleanQty * 1000 * 1000) / 1000,
  };
}

/**
 * Cruza un artículo del catálogo externo con el almacén actual:
 * 1. Coincidencia exacta por supplier_sku (o provider_product_code) + proveedor
 * 2. Coincidencia normalizada por Nombre Español
 */
export function matchExistingIngredient(catalogRow, existingIngredients = [], providerId = null) {
  const rowSku = (catalogRow.supplierSku || '').trim().toLowerCase();
  const rowNameNorm = normalizeText(catalogRow.nameEs);

  if (rowSku) {
    const bySku = existingIngredients.find((ing) => {
      const ingSku = (ing.supplier_sku || ing.provider_product_code || '').trim().toLowerCase();
      if (!ingSku || ingSku !== rowSku) return false;
      if (providerId && ing.provider_id) return ing.provider_id === providerId;
      return true;
    });
    if (bySku) return { match: bySku, matchType: 'sku' };
  }

  if (rowNameNorm) {
    const byName = existingIngredients.find((ing) => normalizeText(ing.name) === rowNameNorm);
    if (byName) return { match: byName, matchType: 'name' };
  }

  return { match: null, matchType: null };
}

/**
 * Mapea heurísticamente la Sección del catálogo externo a una category_id existente.
 */
export function guessCategoryId(section, categories = []) {
  if (!section || !categories.length) return '';
  const sec = normalizeText(section);

  // 1. Coincidencia directa por nombre contenido
  const direct = categories.find((c) => {
    const cn = normalizeText(c.name);
    return cn && (sec.includes(cn) || cn.includes(sec));
  });
  if (direct) return direct.id;

  // 2. Sinónimos habituales de hostelería japonesa
  const synonymGroups = [
    { keys: ['carne', 'pollo', 'cerdo', 'pescado', 'marisco', 'proteina', 'gyoza', 'surimi', 'tofu'], targets: ['proteina', 'carne', 'pescado', 'fresco'] },
    { keys: ['verdura', 'alga', 'seta', 'jengibre', 'encurtido', 'natto'], targets: ['verdura', 'fresco', 'vegetal'] },
    { keys: ['salsa', 'soja', 'condimento', 'especia', 'miso', 'aceite', 'vinagre', 'mirin', 'fideo', 'pasta', 'arroz', 'harina'], targets: ['despensa', 'salsa', 'seco', 'condimento'] },
    { keys: ['sake', 'licor', 'bebida', 'cerveza', 'barril', 'alh', 'agua', 'zumo', 'batido', 'te', 'refresco', 'vino', 'tonica'], targets: ['bebida', 'licor', 'barra'] },
    { keys: ['material', 'envase', 'packaging', 'palillo', 'caja'], targets: ['packaging', 'envase', 'desechable', 'material'] },
  ];

  for (const grp of synonymGroups) {
    if (grp.keys.some((k) => sec.includes(k))) {
      const found = categories.find((c) => {
        const cn = normalizeText(c.name);
        return grp.targets.some((t) => cn.includes(t));
      });
      if (found) return found.id;
    }
  }

  return '';
}

/**
 * Extrae y normaliza una URL de imagen desde texto plano, fórmula =IMAGE(...) / =HYPERLINK(...) o enlace de Google Drive.
 */
export function extractExternalPhotoUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;

  let candidate = s;
  const formulaMatch = s.match(/^=\s*(?:IMAGE|HYPERLINK)\s*\(\s*["']([^"']+)["']/i);
  if (formulaMatch?.[1]) {
    candidate = formulaMatch[1].trim();
  } else {
    const anyUrl = s.match(/https?:\/\/[^\s"';)]+/i);
    if (anyUrl?.[0]) candidate = anyUrl[0].trim();
  }

  if (!/^https?:\/\//i.test(candidate)) return null;

  if (/drive\.google\.com/i.test(candidate)) {
    const fileMatch = candidate.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
    const idParamMatch = candidate.match(/[?&]id=([a-zA-Z0-9_-]+)/);
    const driveId = fileMatch?.[1] || idParamMatch?.[1] || '';
    if (driveId) {
      return `https://lh3.googleusercontent.com/d/${driveId}`;
    }
  }

  return candidate;
}

/**
 * Parser CSV RFC-4180 para fallback manual en caso de importar CSV descargado.
 */
export function parseExternalCatalogCsv(csvText) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i += 1) {
    const ch = csvText[i];
    const next = csvText[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  const items = [];
  for (let i = 1; i < rows.length; i += 1) {
    const r = rows[i] || [];
    const nameEs = (r[3] || '').trim();
    const supplierSku = (r[2] || '').trim();
    if (!nameEs && !supplierSku) continue;
    items.push({
      rowNumber: i + 1,
      section: (r[0] || '').trim(),
      subgroup: (r[1] || '').trim(),
      supplierSku,
      nameEs,
      nameJp: (r[4] || '').trim(),
      formatRaw: (r[5] || '').trim(),
      photoRaw: (r[6] || '').trim(),
      photo_url: extractExternalPhotoUrl(r[6]),
      pdfPage: (r[7] || '').trim(),
      purchasePrice: parseNum(String(r[8] || '').replace(/[€$\s]/g, '')),
      unitRaw: (r[9] || '').trim(),
      qtyPerFormat: parseNum(r[10]),
      wastePct: parseNum(String(r[11] || '').replace(/[%\s]/g, '')),
      netCost: parseNum(String(r[12] || '').replace(/[€$\s]/g, '')),
    });
  }
  return items;
}
