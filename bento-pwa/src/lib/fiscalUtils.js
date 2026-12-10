/**
 * Utilidades Fiscales — BaChan POS & ERP
 * - Validación oficial de NIF / NIE / CIF español
 * - Motor Multi-IVA Hostelería (Sala 10% vs Take-Away/Delivery 10%/21%)
 * - Generación ligera de QR tributario Veri*Factu (cliente 100% offline)
 */
import QRCode from 'qrcode';

export const TAX_CATEGORIES = [
  {
    id: 'food_standard',
    label: 'Comida / Agua (10%)',
    shortLabel: '10%',
    localRate: 10,
    takeawayRate: 10,
    description: 'Platos, bentos, agua y refrescos sin azúcar añadido (10% en todos los canales).',
  },
  {
    id: 'drink_sugary',
    label: 'Bebida Azucarada (10% Sala / 21% Llevar)',
    shortLabel: '10/21%',
    localRate: 10,
    takeawayRate: 21,
    description: 'Refrescos azucarados, tés azucarados y zumos con azúcar: 10% en mesa/barra, 21% para llevar.',
  },
  {
    id: 'alcohol',
    label: 'Alcohol (10% Sala / 21% Llevar)',
    shortLabel: '10/21%',
    localRate: 10,
    takeawayRate: 21,
    description: 'Cerveza, sake, vino y bebidas alcohólicas: 10% servicio en local, 21% take-away/delivery.',
  },
  {
    id: 'general_21',
    label: 'General / Merchandising (21%)',
    shortLabel: '21%',
    localRate: 21,
    takeawayRate: 21,
    description: 'Artículos no alimentarios, merchandising o servicios al tipo general (21%).',
  },
];

export const TAX_CATEGORY_MAP = Object.fromEntries(
  TAX_CATEGORIES.map((c) => [c.id, c])
);

/**
 * Valida un NIF (DNI), NIE o CIF español.
 * Devuelve { valid, normalized, type, error }.
 */
export function validateSpanishTaxId(raw, { allowEmpty = false } = {}) {
  const normalized = String(raw || '')
    .toUpperCase()
    .replace(/[\s.-]/g, '')
    .trim();

  if (!normalized) {
    if (allowEmpty) return { valid: true, normalized: '', type: null, error: null };
    return { valid: false, normalized: '', type: null, error: 'Introduce un NIF, NIE o CIF.' };
  }

  const dniLetters = 'TRWAGMYFPDXBNJZSQVHLCKE';

  // 1. DNI / NIF (8 dígitos + letra)
  if (/^[0-9]{8}[A-Z]$/.test(normalized)) {
    const num = parseInt(normalized.slice(0, 8), 10);
    const expected = dniLetters[num % 23];
    if (normalized[8] === expected) {
      return { valid: true, normalized, type: 'NIF', error: null };
    }
    return {
      valid: false,
      normalized,
      type: 'NIF',
      error: `Letra de control del NIF incorrecta (esperada: ${expected}).`,
    };
  }

  // 2. NIE (X/Y/Z + 7 dígitos + letra)
  if (/^[XYZ][0-9]{7}[A-Z]$/.test(normalized)) {
    const prefixMap = { X: '0', Y: '1', Z: '2' };
    const num = parseInt(prefixMap[normalized[0]] + normalized.slice(1, 8), 10);
    const expected = dniLetters[num % 23];
    if (normalized[8] === expected) {
      return { valid: true, normalized, type: 'NIE', error: null };
    }
    return {
      valid: false,
      normalized,
      type: 'NIE',
      error: `Letra de control del NIE incorrecta (esperada: ${expected}).`,
    };
  }

  // 3. CIF (Letra entidad + 7 dígitos + dígito/letra control)
  if (/^[ABCDEFGHJKLMNPQRSUVW][0-9]{7}[0-9A-J]$/.test(normalized)) {
    const orgLetter = normalized[0];
    const digits = normalized.slice(1, 8);
    const control = normalized[8];

    let sumEven = 0;
    let sumOdd = 0;
    for (let i = 0; i < 7; i++) {
      const n = parseInt(digits[i], 10);
      if (i % 2 === 1) {
        sumEven += n;
      } else {
        const doubled = n * 2;
        sumOdd += Math.floor(doubled / 10) + (doubled % 10);
      }
    }
    const unit = (sumEven + sumOdd) % 10;
    const digitControl = unit === 0 ? 0 : 10 - unit;
    const letterControl = 'JABCDEFGHI'[digitControl];

    const mustBeLetter = ['K', 'P', 'Q', 'S', 'N', 'W'].includes(orgLetter);
    const mustBeDigit = ['A', 'B', 'E', 'H'].includes(orgLetter);

    const isValid = mustBeLetter
      ? control === letterControl
      : mustBeDigit
        ? control === String(digitControl)
        : control === String(digitControl) || control === letterControl;

    if (isValid) {
      return { valid: true, normalized, type: 'CIF', error: null };
    }
    return {
      valid: false,
      normalized,
      type: 'CIF',
      error: 'Dígito de control del CIF incorrecto.',
    };
  }

  // 4. NIF-IVA intracomunitario opcional (ej. ES + NIF/CIF)
  if (/^ES[A-Z0-9]{9}$/.test(normalized)) {
    return validateSpanishTaxId(normalized.slice(2), { allowEmpty });
  }

  return {
    valid: false,
    normalized,
    type: null,
    error: 'Formato no válido. Usa NIF (12345678Z), NIE (X1234567L) o CIF (B12345678).',
  };
}

/**
 * Resuelve el tipo de IVA aplicable según categoría fiscal y canal TPV.
 * Regla española:
 *  - local / bar -> food_standard, drink_sugary y alcohol al 10%; general_21 al 21%.
 *  - takeaway / delivery -> food_standard al 10%; drink_sugary, alcohol y general_21 al 21%.
 */
export function resolveItemTaxRate(taxCategory, channel = 'local', defaultRate = 10) {
  const cat = String(taxCategory || 'food_standard').toLowerCase().trim();
  const ch = String(channel || 'local').toLowerCase().trim();

  if (cat === 'general_21') return 21;
  if ((ch === 'takeaway' || ch === 'delivery') && (cat === 'drink_sugary' || cat === 'alcohol')) {
    return 21;
  }
  if (cat === 'food_standard' || cat === 'drink_sugary' || cat === 'alcohol') {
    return 10;
  }
  return Number(defaultRate) || 10;
}

/**
 * Calcula el desglose Multi-IVA de un pedido/carrito.
 * Devuelve { breakdown: [{ rate, base, quota, gross }], totalBase, totalQuota, totalGross }.
 */
export function computeOrderTaxBreakdown(
  items = [],
  channel = 'local',
  discountAmount = 0,
  deliveryCost = 0,
  defaultRate = 10
) {
  const safeItems = Array.isArray(items) ? items : [];
  const rawGrossSum = safeItems.reduce(
    (sum, it) => (it.is_comp ? sum : sum + Number(it.price || 0) * Math.max(0, Number(it.quantity || 0))),
    0
  );
  const disc = Math.max(0, Number(discountAmount || 0));
  const delivery = Math.max(0, Number(deliveryCost || 0));
  const ratio = rawGrossSum > 0 && disc > 0 ? Math.max(0, (rawGrossSum - Math.min(disc, rawGrossSum)) / rawGrossSum) : 1;

  const buckets = new Map();

  for (const it of safeItems) {
    if (it.is_comp) continue;
    const qty = Math.max(0, Number(it.quantity || 0));
    const price = Number(it.price || 0);
    const lineGross = qty * price * ratio;
    if (lineGross <= 0) continue;

    const rate =
      it.applied_tax_rate !== undefined && it.applied_tax_rate !== null && it.applied_tax_rate !== ''
        ? Number(it.applied_tax_rate)
        : resolveItemTaxRate(it.tax_category, channel, defaultRate);

    buckets.set(rate, (buckets.get(rate) || 0) + lineGross);
  }

  if (delivery > 0) {
    const delRate = Number(defaultRate) || 10;
    buckets.set(delRate, (buckets.get(delRate) || 0) + delivery);
  }

  const breakdown = Array.from(buckets.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([rate, grossRaw]) => {
      const gross = Math.round(grossRaw * 100) / 100;
      const base = rate > 0 ? Math.round((gross / (1 + rate / 100)) * 100) / 100 : gross;
      const quota = Math.round((gross - base) * 100) / 100;
      return { rate, base, quota, gross };
    })
    .filter((row) => row.gross > 0);

  const totalBase = Math.round(breakdown.reduce((s, r) => s + r.base, 0) * 100) / 100;
  const totalQuota = Math.round(breakdown.reduce((s, r) => s + r.quota, 0) * 100) / 100;
  const totalGross = Math.round(breakdown.reduce((s, r) => s + r.gross, 0) * 100) / 100;

  return { breakdown, totalBase, totalQuota, totalGross };
}

/**
 * Formatea los datos del emisor a partir de businessConfig (sin textos fijos de ejemplo).
 */
export function resolveIssuerInfo(businessConfig = {}) {
  const tradeName = String(businessConfig?.issuerTradeName || businessConfig?.brandName || 'BaChan').trim();
  const legalName = String(businessConfig?.issuerLegalName || '').trim();
  const nif = String(businessConfig?.issuerNif || '').trim().toUpperCase();
  const address = String(businessConfig?.issuerFiscalAddress || '').trim();
  const postalCode = String(businessConfig?.issuerPostalCode || '').trim();
  const city = String(businessConfig?.issuerCity || '').trim();
  const province = String(businessConfig?.issuerProvince || '').trim();
  const locationParts = [postalCode, city, province && province !== city ? `(${province})` : ''].filter(Boolean);
  const fullLocation = locationParts.join(' ');
  const fullAddress = [address, fullLocation].filter(Boolean).join(' · ');

  return {
    tradeName,
    legalName,
    nif,
    address,
    postalCode,
    city,
    province,
    fullLocation,
    fullAddress,
    verifactuLegend:
      String(businessConfig?.verifactuLegend || '').trim() ||
      'Factura verificable en la sede electrónica de la AEAT (VERI*FACTU · RD 1007/2023)',
    verifactuMode: String(businessConfig?.verifactuMode || 'prepared'),
  };
}

/**
 * Construye URL QR Veri*Factu fallback si un ticket aún no trae verifactu_qr_url.
 */
export function buildFallbackQrUrl(order, businessConfig = {}) {
  if (order?.verifactu_qr_url) return order.verifactu_qr_url;
  const issuer = resolveIssuerInfo(businessConfig);
  const num = order?.ticket_number || order?.order_ref || 'SIN-NUM';
  const d = new Date(order?.sold_at || order?.created_at || Date.now());
  const fecha = `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`;
  const importe = Number(order?.total || 0).toFixed(2);
  const base =
    issuer.verifactuMode === 'live_aeat'
      ? 'https://www2.agenciatributaria.gob.es/wlpl/TIKE-CONT/ValidarQR'
      : 'https://prewww2.aeat.es/wlpl/TIKE-CONT/ValidarQR';
  const huella = order?.verifactu_hash ? `&huella=${String(order.verifactu_hash).slice(0, 16)}` : '';
  return `${base}?nif=${encodeURIComponent(issuer.nif || 'PENDIENTE-NIF')}&numserie=${encodeURIComponent(num)}&fecha=${fecha}&importe=${importe}${huella}`;
}

/**
 * Genera un Data URL PNG nítido para un código QR tributario.
 */
export async function generateQrDataUrl(payload, width = 180) {
  try {
    if (!payload) return null;
    return await QRCode.toDataURL(String(payload), {
      width,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#000000',
        light: '#ffffff',
      },
    });
  } catch (err) {
    console.warn('No se pudo generar código QR tributario:', err);
    return null;
  }
}
