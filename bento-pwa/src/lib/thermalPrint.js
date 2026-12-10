/**
 * Plantillas de Impresión Térmica 80 mm para Cocina, Ticket Cliente, Cierre Z y Apertura de Cajón.
 * Optimizado para Windows 10 Chrome (--kiosk-printing) e iPad Safari conectados a impresora 80 mm + cajón.
 * Usa evento `afterprint` (con respaldo 30 s) para evitar cortes/tickets en blanco por limpieza prematura.
 */
import { recordPrintJob } from './offlineStore';
import { ALLERGEN_MAP } from './allergens';
import {
  computeOrderTaxBreakdown,
  resolveIssuerInfo,
  buildFallbackQrUrl,
  generateQrDataUrl,
} from './fiscalUtils';
import { supabase } from './supabaseClient';

const escapeHtml = (str) =>
  String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const fmtEur = (n) => `${Number(n || 0).toFixed(2).replace('.', ',')} €`;

const fmtDateTime = (iso) => {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('es-ES', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

export function resolveOrderChannelLabel(tableId, channel = null) {
  const ch = String(channel || '').toLowerCase();
  const s = String(tableId || '').toLowerCase();
  if (ch === 'delivery' || s.includes('delivery') || s.includes('glovo') || s.includes('uber') || s.includes('just eat')) {
    return 'DELIVERY';
  }
  if (ch === 'takeaway' || s.includes('llevar') || s.includes('take') || s.includes('recogida')) {
    return 'TAKE-AWAY';
  }
  if (ch === 'bar' || s.includes('barra')) {
    return tableId ? String(tableId).toUpperCase() : 'BARRA';
  }
  return tableId ? `LOCAL · ${String(tableId).toUpperCase()}` : 'LOCAL';
}

export function resolvePaymentLabel(method) {
  switch (String(method || '').toLowerCase()) {
    case 'cash':
    case 'efectivo':
      return 'EFECTIVO';
    case 'bizum':
      return 'BIZUM';
    case 'card':
    case 'tarjeta':
      return 'TARJETA';
    case 'mixed':
      return 'MIXTO';
    default:
      return String(method || 'OTRO').toUpperCase();
  }
}

const BASE_THERMAL_CSS = `
  @page {
    size: 80mm auto;
    margin: 0;
  }
  * {
    box-sizing: border-box;
    margin: 0;
    padding: 0;
  }
  html, body {
    width: 80mm;
    background: #ffffff;
    color: #000000;
    font-family: 'Courier New', Courier, monospace;
    font-size: 12px;
    line-height: 1.35;
    padding: 3mm 4mm 8mm;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .center { text-align: center; }
  .right { text-align: right; }
  .bold { font-weight: 700; }
  .sep {
    border-top: 1px dashed #000;
    margin: 7px 0;
  }
  .sep-solid {
    border-top: 2px solid #000;
    margin: 7px 0;
  }
  .brand {
    font-size: 18px;
    font-weight: 900;
    letter-spacing: 1px;
  }
  .banner-invert {
    background: #000000;
    color: #ffffff;
    padding: 4px 8px;
    font-size: 13px;
    font-weight: 900;
    letter-spacing: 0.6px;
    margin: 4px 0 6px;
    text-align: center;
  }
  .ticket-giant {
    font-size: 30px;
    font-weight: 900;
    letter-spacing: 1px;
    margin: 3px 0;
  }
  .channel-box {
    display: inline-block;
    border: 2px solid #000;
    padding: 3px 10px;
    font-size: 14px;
    font-weight: 900;
    margin: 4px 0;
  }
  .kitchen-item {
    font-size: 16px;
    font-weight: 900;
    margin: 6px 0;
    display: flex;
    gap: 8px;
  }
  .kitchen-qty {
    min-width: 34px;
    font-size: 18px;
  }
  .kitchen-mod {
    font-size: 12px;
    font-weight: 700;
    margin-left: 42px;
    margin-top: -3px;
    margin-bottom: 5px;
  }
  .row {
    display: flex;
    justify-content: space-between;
    gap: 6px;
    margin: 2px 0;
  }
  .row.total {
    font-size: 16px;
    font-weight: 900;
    margin-top: 5px;
  }
  .note-box {
    border: 1px solid #000;
    padding: 5px;
    margin-top: 6px;
    font-size: 12px;
    font-weight: 700;
  }
  .foot {
    margin-top: 10px;
    font-size: 10px;
    text-align: center;
  }
`;

function dispatchThermalPrint(title, bodyHtml) {
  const html = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>${BASE_THERMAL_CSS}</style>
</head>
<body>${bodyHtml}</body>
</html>`;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '80mm';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.visibility = 'hidden';
  document.body.appendChild(iframe);

  const win = iframe.contentWindow;
  const doc = iframe.contentDocument || win?.document;
  if (!doc || !win) {
    if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
    return;
  }

  let cleaned = false;
  let safetyTimer = null;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (safetyTimer) clearTimeout(safetyTimer);
    try {
      win.removeEventListener('afterprint', cleanup);
    } catch {
      // ignore
    }
    if (iframe.parentNode) {
      iframe.parentNode.removeChild(iframe);
    }
  };

  doc.open();
  doc.write(html);
  doc.close();

  win.addEventListener('afterprint', cleanup, { once: true });
  safetyTimer = setTimeout(cleanup, 30_000);

  // Esperar un frame de renderizado antes de disparar print()
  setTimeout(() => {
    try {
      win.focus();
      win.print();
    } catch (err) {
      console.error('Error al imprimir ticket térmico 80mm:', err);
      cleanup();
    }
  }, 150);
}

const COURSE_ORDER = [
  { id: 'drinks', label: '--- BEBIDAS ---' },
  { id: 'starters', label: '--- ENTRANTES / OTSUMAMI ---' },
  { id: 'mains', label: '--- PRINCIPALES / TEISHOKU ---' },
  { id: 'desserts', label: '--- POSTRES ---' },
  { id: 'hold', label: '*** EN ESPERA (NO SACAR AÚN) ***', isHold: true },
];

function formatAllergenTags(list) {
  if (!Array.isArray(list) || list.length === 0) return [];
  return Array.from(
    new Set(
      list
        .map((code) => {
          const clean = String(code || '').trim();
          if (!clean) return '';
          return (ALLERGEN_MAP[clean.toLowerCase()]?.label || clean).toUpperCase();
        })
        .filter(Boolean)
    )
  );
}

/**
 * Imprime Comanda de Cocina (80 mm).
 * Soporta rondas incrementales, agrupación por tiempos de pase (Bebidas/Entrantes/Principales/Postres/En espera),
 * notas por plato, cortesías y alerta de alérgenos (UE 1169/2011).
 */
export function printKitchenTicket(
  order,
  {
    brandName = 'BaChan',
    roundNumber = null,
    itemsOverride = null,
    holdItemsOverride = null,
    customerAllergens = null,
    notesOverride = null,
    isCopy = false,
    skipHistory = false,
  } = {}
) {
  const refCode = order?.ticket_number
    ? `#${String(order.ticket_number).split('-').pop()}`
    : order?.order_ref
      ? `#${order.order_ref}`
      : '#MESA';
  const channel = resolveOrderChannelLabel(order?.table_id, order?.channel);
  const rawItems = Array.isArray(itemsOverride)
    ? itemsOverride
    : Array.isArray(order?.items)
      ? order.items
      : [];
  const extraHoldItems = Array.isArray(holdItemsOverride) ? holdItemsOverride : [];
  const allItems = [
    ...rawItems,
    ...extraHoldItems.map((it) => ({ ...it, course: 'hold' })),
  ];
  const diners = Number(order?.diners_count || 0);
  const notes = notesOverride !== null && notesOverride !== undefined ? notesOverride : order?.notes;
  const isAmendment = Number(roundNumber) > 1;

  const clientAllergens = formatAllergenTags(
    Array.isArray(customerAllergens) && customerAllergens.length > 0
      ? customerAllergens
      : order?.customer_allergens
  );

  const allergenBanner =
    clientAllergens.length > 0
      ? `<div class="banner-invert" style="margin:6px 0;padding:6px 8px;font-size:13px;border:2px solid #000;">⚠️ ALERGIA CLIENTE: ${escapeHtml(clientAllergens.join(', '))}</div>`
      : '';

  const roundBanner = isAmendment
    ? `<div class="banner-invert">*** AMPLIACIÓN ${escapeHtml(String(order?.table_id || channel).toUpperCase())} · RONDA ${Number(roundNumber)} ***</div>`
    : roundNumber === 1
      ? `<div class="bold" style="font-size:13px;">COMANDA DE COCINA · RONDA 1 · ${escapeHtml(brandName).toUpperCase()}</div>`
      : `<div class="bold" style="font-size:13px;">COMANDA DE COCINA · ${escapeHtml(brandName).toUpperCase()}</div>`;

  const copyBanner = isCopy ? `<div class="banner-invert">*** COPIA REIMPRESA ***</div>` : '';

  const renderItemBlock = (it) => {
    const qty = Number(it.quantity || 1);
    const compTag = it.is_comp ? ' [CORTESÍA]' : '';
    const mod = it.modifier ? `<div class="kitchen-mod">→ ${escapeHtml(it.modifier)}</div>` : '';
    const itemNote = it.item_note
      ? `<div class="kitchen-mod" style="text-decoration:underline;">📝 ${escapeHtml(it.item_note)}</div>`
      : '';
    const dishAllergens = formatAllergenTags(it.allergens);
    const dishAllergenHtml =
      dishAllergens.length > 0
        ? `<div class="kitchen-mod" style="font-size:11px;">[ALÉRG: ${escapeHtml(dishAllergens.join(', '))}]</div>`
        : '';
    return `<div class="kitchen-item"><span class="kitchen-qty">${qty}x</span><span>${escapeHtml(it.name || 'Plato')}${escapeHtml(compTag)}</span></div>${mod}${itemNote}${dishAllergenHtml}`;
  };

  // Agrupar por tiempos de pase solo si hay más de un tiempo o hay platos en espera
  const normalizedGroups = new Map();
  for (const it of allItems) {
    const rawCourse = String(it.course || 'mains').toLowerCase();
    const validCourse = COURSE_ORDER.some((c) => c.id === rawCourse) ? rawCourse : 'mains';
    if (!normalizedGroups.has(validCourse)) normalizedGroups.set(validCourse, []);
    normalizedGroups.get(validCourse).push(it);
  }

  const showGroupHeaders = normalizedGroups.size > 1 || normalizedGroups.has('hold');
  const itemsHtml = COURSE_ORDER.filter((c) => normalizedGroups.has(c.id))
    .map((c) => {
      const list = normalizedGroups.get(c.id) || [];
      const headerHtml = showGroupHeaders
        ? c.isHold
          ? `<div class="banner-invert" style="margin-top:8px;font-size:11px;">${escapeHtml(c.label)}</div>`
          : `<div class="bold center" style="margin-top:7px;font-size:12px;border-bottom:1px dashed #000;padding-bottom:2px;">${escapeHtml(c.label)}</div>`
        : '';
      return `${headerHtml}${list.map(renderItemBlock).join('')}`;
    })
    .join('');

  const notesHtml = notes
    ? `<div class="note-box">NOTAS COCINA: ${escapeHtml(notes)}</div>`
    : '';

  const bodyHtml = `
    <div class="center">
      ${copyBanner}
      ${roundBanner}
      <div class="ticket-giant">${escapeHtml(refCode)}</div>
      <div class="channel-box">${escapeHtml(channel)}${diners > 0 ? ` · ${diners} PAX` : ''}</div>
      ${allergenBanner}
      <div style="font-size:12px;margin-top:4px;">${escapeHtml(fmtDateTime(new Date().toISOString()))}</div>
      ${order?.customer_name ? `<div class="bold" style="font-size:13px;margin-top:2px;">CLIENTE: ${escapeHtml(order.customer_name)}</div>` : ''}
      ${order?.staff_name ? `<div style="font-size:11px;margin-top:1px;">Atiende: ${escapeHtml(order.staff_name)}</div>` : ''}
    </div>
    <div class="sep-solid"></div>
    ${itemsHtml || '<div class="center">Sin platos nuevos</div>'}
    ${notesHtml}
    <div class="sep"></div>
    <div class="foot">*** FIN COMANDA ${escapeHtml(refCode)}${roundNumber ? ` (R${roundNumber})` : ''} ***</div>
  `;

  if (!skipHistory) {
    recordPrintJob({
      kind: 'kitchen',
      label: `${isAmendment ? `Ampliación R${roundNumber}` : roundNumber ? `Comanda R${roundNumber}` : 'Comanda'} · ${order?.table_id || channel} (${refCode})`,
      order,
      round: {
        round_number: roundNumber,
        items_delta: rawItems,
        notes,
      },
      meta: { brandName, customerAllergens: clientAllergens },
    });
  }

  dispatchThermalPrint(`Comanda ${refCode}`, bodyHtml);
}

export async function printCustomerReceipt(
  order,
  {
    businessConfig = {},
    brandName = 'BaChan',
    taxRatePct = 10,
    isCopy = false,
    skipHistory = false,
    staffId = null,
    staffName = null,
  } = {}
) {
  const issuer = resolveIssuerInfo({
    ...businessConfig,
    brandName: businessConfig?.brandName || brandName,
  });
  const ticketNum = order?.ticket_number || order?.order_ref || '#----';
  const isFullInvoice = order?.invoice_type === 'full' || String(ticketNum).startsWith('FC-');
  const isRectificative = order?.invoice_type === 'rectificative' || String(ticketNum).startsWith('FR-');
  const docLabel = isRectificative
    ? 'FACTURA RECTIFICATIVA'
    : isFullInvoice
      ? 'FACTURA COMPLETA'
      : 'FACTURA SIMPLIFICADA';

  const channel = resolveOrderChannelLabel(order?.table_id, order?.channel);
  const payment = resolvePaymentLabel(order?.payment_method);
  const items = Array.isArray(order?.items) ? order.items : [];
  const total = Number(order?.total || 0);
  const discount = Number(order?.discount_amount || 0);
  const deliveryCost = Number(order?.delivery_cost || 0);
  const taxRate = Number(taxRatePct ?? businessConfig?.tpvTaxRatePct ?? 10);

  const taxBreakdown =
    Array.isArray(order?.tax_breakdown) && order.tax_breakdown.length > 0
      ? order.tax_breakdown
      : computeOrderTaxBreakdown(items, order?.channel || 'local', discount, deliveryCost, taxRate).breakdown;

  const qrUrl = buildFallbackQrUrl(order, businessConfig);
  const qrDataUrl = await generateQrDataUrl(qrUrl, 160);

  const itemsHtml = items
    .map((it) => {
      const qty = Number(it.quantity || 1);
      const lineTotal = it.is_comp ? 0 : Number(it.price || 0) * qty;
      const compSuffix = it.is_comp ? ' (CORTESÍA)' : '';
      return `<div class="row"><span>${qty}x ${escapeHtml(it.name || 'Artículo')}${compSuffix}</span><span class="bold">${escapeHtml(fmtEur(lineTotal))}</span></div>`;
    })
    .join('');

  const taxBreakdownHtml = taxBreakdown
    .map(
      (b) => `
      <div class="row" style="font-size:11px;">
        <span>IVA ${Number(b.rate).toFixed(0)}% (Base ${escapeHtml(fmtEur(b.base))})</span>
        <span>${escapeHtml(fmtEur(b.quota))}</span>
      </div>`
    )
    .join('');

  const paymentsList = Array.isArray(order?.payments_summary) && order.payments_summary.length > 0
    ? order.payments_summary
    : null;
  const paymentsHtml = paymentsList && (paymentsList.length > 1 || paymentsList.some((p) => Number(p.change_given || 0) > 0))
    ? `<div class="sep"></div>
       <div class="bold" style="font-size:11px;">DESGLOSE DE PAGO</div>
       ${paymentsList
         .map((p) => {
           const chg = Number(p.change_given || 0);
           const tend = Number(p.tendered_amount || 0);
           const extra = chg > 0 && tend > 0 ? `<div class="row" style="font-size:10px;"><span>  Entregado: ${escapeHtml(fmtEur(tend))}</span><span>Cambio: ${escapeHtml(fmtEur(chg))}</span></div>` : '';
           return `<div class="row"><span>${escapeHtml(resolvePaymentLabel(p.method))}</span><span class="bold">${escapeHtml(fmtEur(p.amount))}</span></div>${extra}`;
         })
         .join('')}`
    : '';

  const recipientHtml =
    isFullInvoice || order?.customer_tax_id
      ? `<div class="sep"></div>
         <div class="bold" style="font-size:11px;">DATOS FISCALES RECEPTOR</div>
         <div style="font-size:11px;">${escapeHtml(order?.customer_fiscal_name || order?.customer_name || '')}</div>
         ${order?.customer_tax_id ? `<div style="font-size:11px;">NIF/CIF: <strong>${escapeHtml(order.customer_tax_id)}</strong></div>` : ''}
         ${order?.customer_fiscal_address ? `<div style="font-size:10px;">${escapeHtml(order.customer_fiscal_address)}</div>` : ''}`
      : '';

  const verifactuQrHtml = qrDataUrl
    ? `<div class="sep"></div>
       <div class="center" style="margin-top:4px;">
         <div class="bold" style="font-size:10px;letter-spacing:0.4px;">QR TRIBUTARIO · VERI*FACTU</div>
         <img src="${qrDataUrl}" alt="QR VeriFactu" style="width:34mm;height:34mm;margin:4px auto;display:block;" />
         ${order?.verifactu_hash ? `<div style="font-size:9px;word-break:break-all;">Huella: ${escapeHtml(String(order.verifactu_hash).slice(0, 16))}</div>` : ''}
         <div style="font-size:9px;margin-top:2px;">${escapeHtml(issuer.verifactuLegend)}</div>
       </div>`
    : '';

  const bodyHtml = `
    <div class="center">
      ${isCopy ? '<div class="banner-invert">*** COPIA DOCUMENTO FISCAL ***</div>' : ''}
      <div class="brand">${escapeHtml(issuer.tradeName).toUpperCase()}</div>
      ${issuer.legalName ? `<div style="font-size:11px;font-weight:700;">${escapeHtml(issuer.legalName)}</div>` : ''}
      ${issuer.nif ? `<div style="font-size:11px;">NIF/CIF: <strong>${escapeHtml(issuer.nif)}</strong></div>` : ''}
      ${issuer.fullAddress ? `<div style="font-size:10px;">${escapeHtml(issuer.fullAddress)}</div>` : ''}
      <div class="sep"></div>
      <div class="bold" style="font-size:11px;margin-bottom:2px;">${escapeHtml(docLabel)}</div>
      <div class="row"><span>Doc: <strong>${escapeHtml(ticketNum)}</strong></span><span>${escapeHtml(fmtDateTime(order?.sold_at || order?.created_at))}</span></div>
      <div class="row"><span>Canal: ${escapeHtml(channel)}</span><span>Pago: <strong>${escapeHtml(payment)}</strong></span></div>
      ${!isFullInvoice && order?.customer_name ? `<div class="row"><span>Cliente: ${escapeHtml(order.customer_name)}</span><span></span></div>` : ''}
      ${order?.staff_name ? `<div class="row"><span>Atendido por:</span><span>${escapeHtml(order.staff_name)}</span></div>` : ''}
    </div>
    ${recipientHtml}
    <div class="sep-solid"></div>
    ${itemsHtml}
    <div class="sep"></div>
    ${discount > 0 ? `<div class="row"><span>Descuento</span><span>-${escapeHtml(fmtEur(discount))}</span></div>` : ''}
    ${deliveryCost > 0 ? `<div class="row"><span>Envío Delivery</span><span>+${escapeHtml(fmtEur(deliveryCost))}</span></div>` : ''}
    <div class="bold" style="font-size:11px;margin-bottom:2px;">DESGLOSE IVA</div>
    ${taxBreakdownHtml}
    <div class="row total"><span>TOTAL</span><span>${escapeHtml(fmtEur(total))}</span></div>
    ${paymentsHtml}
    ${verifactuQrHtml}
    <div class="sep"></div>
    <div class="foot">¡Gracias por su visita! · Arigatou gozaimasu</div>
  `;

  if (!skipHistory) {
    recordPrintJob({
      kind: 'receipt',
      label: `${isFullInvoice ? 'Factura' : 'Ticket'} ${ticketNum} · ${order?.table_id || channel} (${fmtEur(total)})`,
      order,
      meta: { brandName: issuer.tradeName, businessConfig, taxRatePct: taxRate },
    });
  }

  if (isCopy && order?.id) {
    supabase
      .rpc('log_fiscal_event', {
        p_event_type: 'reprint_copy',
        p_details: { format: 'thermal_80mm', invoice_number: ticketNum },
        p_order_id: order.id,
        p_fiscal_record_id: order.fiscal_record_id || null,
        p_staff_id: staffId,
        p_staff_name: staffName,
      })
      .catch(() => {});
  }

  dispatchThermalPrint(`${docLabel} ${ticketNum}`, bodyHtml);
}

export function printOpenDrawerPulse({ brandName = 'BaChan', staffName = '' } = {}) {
  const bodyHtml = `
    <div class="center">
      <div class="bold">${escapeHtml(brandName).toUpperCase()}</div>
      <div style="font-size:11px;margin-top:4px;">APERTURA DE CAJÓN</div>
      <div style="font-size:10px;margin-top:2px;">${escapeHtml(fmtDateTime(new Date().toISOString()))}</div>
      ${staffName ? `<div style="font-size:10px;">Operario: ${escapeHtml(staffName)}</div>` : ''}
    </div>
  `;
  dispatchThermalPrint('Apertura Cajón', bodyHtml);
}

export function printZClosureReport(session, { brandName = 'BaChan' } = {}) {
  const disc = Number(session?.discrepancy || 0);
  const discLabel =
    Math.abs(disc) < 0.01
      ? 'CUADRADA (0,00 €)'
      : disc > 0
        ? `SOBRANTE (+${fmtEur(disc)})`
        : `FALTANTE (${fmtEur(disc)})`;
  const movements = Array.isArray(session?.movements) ? session.movements : [];

  const movHtml =
    movements.length > 0
      ? movements
          .map((m) => {
            const sign = m.type === 'out' ? '-' : '+';
            return `<div class="row"><span>${escapeHtml(m.concept || (m.type === 'out' ? 'Retirada' : 'Entrada'))}</span><span>${sign}${escapeHtml(fmtEur(m.amount))}</span></div>`;
          })
          .join('')
      : '<div style="font-size:11px;">Sin movimientos manuales</div>';

  const bodyHtml = `
    <div class="center">
      <div class="brand">${escapeHtml(brandName).toUpperCase()}</div>
      <div class="bold" style="font-size:14px;margin-top:2px;">CIERRE DE CAJA (INFORME Z)</div>
    </div>
    <div class="sep-solid"></div>
    <div class="row"><span>Apertura:</span><span>${escapeHtml(fmtDateTime(session?.opened_at))}</span></div>
    <div class="row"><span>Cierre:</span><span>${escapeHtml(fmtDateTime(session?.closed_at || new Date().toISOString()))}</span></div>
    <div class="row"><span>Nº Tickets:</span><span class="bold">${Number(session?.tickets_count || 0)}</span></div>
    <div class="sep"></div>
    <div class="bold">DESGLOSE DE VENTAS</div>
    <div class="row"><span>Efectivo</span><span>${escapeHtml(fmtEur(session?.cash_sales))}</span></div>
    <div class="row"><span>Bizum</span><span>${escapeHtml(fmtEur(session?.bizum_sales))}</span></div>
    <div class="row"><span>Tarjeta (Datáfono)</span><span>${escapeHtml(fmtEur(session?.card_sales))}</span></div>
    <div class="row total"><span>TOTAL FACTURADO</span><span>${escapeHtml(fmtEur(session?.total_sales))}</span></div>
    <div class="sep"></div>
    <div class="bold">ARQUEO DE CAJÓN (EFECTIVO)</div>
    <div class="row"><span>Fondo Inicial</span><span>${escapeHtml(fmtEur(session?.opening_float))}</span></div>
    <div class="row"><span>+ Ventas Efectivo</span><span>${escapeHtml(fmtEur(session?.cash_sales))}</span></div>
    <div class="row"><span>+ Entradas Manuales</span><span>${escapeHtml(fmtEur(session?.cash_in))}</span></div>
    <div class="row"><span>- Salidas Manuales</span><span>-${escapeHtml(fmtEur(session?.cash_out))}</span></div>
    <div class="row bold"><span>EFECTIVO ESPERADO</span><span>${escapeHtml(fmtEur(session?.expected_cash))}</span></div>
    <div class="row bold"><span>EFECTIVO CONTADO</span><span>${escapeHtml(fmtEur(session?.counted_cash))}</span></div>
    <div class="row total"><span>DESCUADRE</span><span>${escapeHtml(discLabel)}</span></div>
    <div class="sep"></div>
    <div class="bold">MOVIMIENTOS DE CAJÓN</div>
    ${movHtml}
    ${session?.notes ? `<div class="note-box">OBS: ${escapeHtml(session.notes)}</div>` : ''}
    <div class="sep"></div>
    <div class="foot">*** CIERRE Z REGISTRADO ***</div>
  `;

  dispatchThermalPrint('Cierre Z de Caja', bodyHtml);
}

export function reprintFromHistory(job) {
  if (!job) return;
  if (job.kind === 'kitchen') {
    printKitchenTicket(job.order, {
      brandName: job.meta?.brandName || 'BaChan',
      roundNumber: job.round?.round_number || null,
      itemsOverride: job.round?.items_delta || null,
      notesOverride: job.round?.notes ?? null,
      isCopy: true,
      skipHistory: true,
    });
  } else if (job.kind === 'receipt') {
    printCustomerReceipt(job.order, {
      businessConfig: job.meta?.businessConfig || {},
      brandName: job.meta?.brandName || 'BaChan',
      taxRatePct: job.meta?.taxRatePct ?? 10,
      isCopy: true,
      skipHistory: true,
    });
  }
}
