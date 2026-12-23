/**
 * Plantilla determinista de lectura de facturas/tickets PDF para GO 99
 * (GRUPO ORIENTAL 99 S.L. · CIF B02633972).
 *
 * Los importes de línea en GO 99 vienen con IVA incluido; este parser convierte
 * automáticamente cada línea a base neta sin IVA y realiza validación cruzada
 * contra el pie fiscal del documento.
 */

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const round4 = (n) => Math.round((Number(n) + Number.EPSILON) * 10000) / 10000;

const parseNum = (raw) => {
  if (raw === null || raw === undefined) return null;
  const cleaned = String(raw)
    .replace(/[€%\s]/g, '')
    .replace(/\.(?=\d{3}(?:[,.]|$))/g, '')
    .replace(',', '.')
    .trim();
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
};

const EQUIPMENT_KEYWORDS = [
  'olla',
  'arrocera',
  'sarten',
  'cuchillo',
  'plato',
  'cuenco',
  'palillo',
  'tazon',
  'menaje',
  'maquina',
  'electro',
  'bateria',
  'termo',
  'jarra',
  'vaso',
  'copa',
  'pinza',
  'espatula',
  'tabla',
  'bandeja',
  'recipiente',
  'tupper',
  'cesto',
  'vaporera',
  'wok',
  'cocina',
  'equipamiento',
  'hervidor',
];

export function suggestLineClassification(description) {
  const norm = String(description || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  if (EQUIPMENT_KEYWORDS.some((kw) => norm.includes(kw))) {
    return 'general_expense';
  }
  return 'general_expense'; // Por defecto si no coincide con ningún insumo existente
}

export const go99Template = {
  key: 'go99',
  providerName: 'GO 99',
  badgeLabel: 'Plantilla detectada: GO 99 (Lectura exacta)',
  taxId: 'B02633972',
  legalName: 'GRUPO ORIENTAL 99 S.L.',
  defaultPaymentMethod: 'tarjeta',

  matches(text) {
    const t = String(text || '').toUpperCase();
    const compact = t.replace(/\s+/g, '');
    return (
      compact.includes('B02633972') ||
      compact.includes('GRUPOORIENTAL99') ||
      compact.includes('SUPERMERCADOORIENTAL') ||
      compact.includes('865820296') ||
      /\bGO\s*99\b/.test(t) ||
      compact.includes('GO99')
    );
  },

  parse(text) {
    const raw = String(text || '').replace(/\r\n/g, '\n');
    const lines = raw
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

    // 1. Número de factura
    const invMatch = raw.match(/Factura\s*(?:No\.?|Nº\.?|Num\.?)?:?\s*(\d+)/i);
    const invoice_number = invMatch?.[1] || '';

    // 2. Fecha DD-MM-YYYY o DD/MM/YYYY -> YYYY-MM-DD
    const dateMatch = raw.match(/Fecha:?\s*(\d{2})[-/](\d{2})[-/](\d{4})/i);
    const issue_date = dateMatch
      ? `${dateMatch[3]}-${dateMatch[2]}-${dateMatch[1]}`
      : '';

    // 3. Extraer bloque de líneas entre cabecera y pie fiscal
    const startIdx = lines.findIndex((l) =>
      /Descripci[oó]n/i.test(l) && /IVA/i.test(l)
    );
    const endIdx = lines.findIndex((l, idx) =>
      idx > Math.max(startIdx, 0) && /^IVA\s+Imponible/i.test(l)
    );

    const candidateLines =
      startIdx !== -1
        ? lines.slice(startIdx + 1, endIdx !== -1 ? endIdx : lines.length)
        : lines;

    const items = [];
    for (const line of candidateLines) {
      // Soportar tanto separador "|" como espacios múltiples:
      // Ej: "OLLA DE ARROCERA 5L 1 | 135.0 21"
      // Ej: "OLLA DE ARROCERA 5L 1 135.00 21"
      const mPipe = line.match(
        /^(.+?)\s+(\d+(?:[.,]\d+)?)\s*\|\s*(\d+(?:[.,]\d+)?)\s+(\d+(?:[.,]\d+)?)\s*%?$/
      );
      const mSpace = !mPipe
        ? line.match(
            /^(.+?)\s+(\d+(?:[.,]\d+)?)\s+(\d+(?:[.,]\d+)?)\s+(\d+(?:[.,]\d+)?)\s*%?$/
          )
        : null;
      const m = mPipe || mSpace;
      if (!m) continue;

      const description = m[1].trim();
      const quantity = parseNum(m[2]) ?? 1;
      const lineTotalGross = parseNum(m[3]);
      const vatRate = parseNum(m[4]);

      if (!description || lineTotalGross === null || vatRate === null) continue;
      if (/^(total|imponible|subtotal|iva|req)/i.test(description)) continue;

      const divisor = 1 + vatRate / 100;
      const lineTotalNet = round2(lineTotalGross / divisor);
      const unitPriceGross = quantity > 0 ? round4(lineTotalGross / quantity) : lineTotalGross;
      const unitPriceNet = quantity > 0 ? round4(lineTotalNet / quantity) : lineTotalNet;

      items.push({
        description,
        quantity,
        unit_price_gross: unitPriceGross,
        line_total_gross: round2(lineTotalGross),
        vat_rate: vatRate,
        unit_price_net: unitPriceNet,
        line_total_net: lineTotalNet,
        classification: suggestLineClassification(description),
        ingredient_id: null,
      });
    }

    // 4. Pie fiscal (Imponible, IVA%, IVA, REQ [|] SubTotal/Total)
    let base_amount = null;
    let vat_rate = null;
    let vat_amount = null;
    let total_amount = null;

    // Buscar fila de resumen fiscal típica con o sin separador "|":
    // Ej: "111.57 21.00 23.43 0.00 | 135.00"
    const summaryMatch = raw.match(
      /Imponible[\s\S]{0,160}?(\d+[.,]\d{2})\s+(\d+[.,]\d{1,2})\s+(\d+[.,]\d{2})\s+(\d+[.,]\d{2})(?:\s*\|\s*|\s+)(\d+[.,]\d{2})/i
    );
    if (summaryMatch) {
      base_amount = parseNum(summaryMatch[1]);
      vat_rate = parseNum(summaryMatch[2]);
      vat_amount = parseNum(summaryMatch[3]);
      total_amount = parseNum(summaryMatch[5]);
    } else {
      const impM = raw.match(/Imponible:?\s*(\d+[.,]\d{2})/i);
      const ivaM = raw.match(/\bIVA\b[^%\d]{0,10}(\d+[.,]\d{2})/i);
      const totM = raw.match(/\bTotal:?\s*(\d+[.,]\d{2})/i);
      if (impM) base_amount = parseNum(impM[1]);
      if (ivaM) vat_amount = parseNum(ivaM[1]);
      if (totM) total_amount = parseNum(totM[1]);
    }

    // Fallback calculado desde las líneas extraídas
    const sumItemsNet = round2(items.reduce((acc, it) => acc + it.line_total_net, 0));
    const sumItemsGross = round2(items.reduce((acc, it) => acc + it.line_total_gross, 0));
    const sumItemsVat = round2(sumItemsGross - sumItemsNet);

    if (base_amount === null) base_amount = sumItemsNet;
    if (vat_amount === null) vat_amount = sumItemsVat;
    if (total_amount === null) total_amount = sumItemsGross;
    if (vat_rate === null) {
      vat_rate = items.length > 0 ? items[0].vat_rate : 21;
    }

    const expectedTotal = round2((base_amount || 0) + (vat_amount || 0));
    const balanced =
      Math.abs(expectedTotal - (total_amount || 0)) <= 0.02 &&
      (items.length === 0 || Math.abs(sumItemsGross - (total_amount || 0)) <= 0.02);

    return {
      template_key: 'go99',
      badgeLabel: 'Plantilla detectada: GO 99 (Lectura exacta)',
      document_type: 'factura',
      provider_name: 'GO 99',
      provider_tax_id: 'B02633972',
      provider_legal_name: 'GRUPO ORIENTAL 99 S.L.',
      payment_method: 'tarjeta',
      invoice_number,
      issue_date,
      base_amount: round2(base_amount || 0),
      vat_rate: Number(vat_rate ?? 21),
      vat_amount: round2(vat_amount || 0),
      total_amount: round2(total_amount || 0),
      pdf_totals_balanced: balanced,
      items,
    };
  },
};
