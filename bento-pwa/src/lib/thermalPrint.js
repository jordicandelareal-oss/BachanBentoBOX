/**
 * Plantillas de Impresión Térmica 80 mm para Cocina, Ticket Cliente y Cierre Z de Caja.
 * Optimizado para TPV en iPad conectado a impresora térmica 80 mm + cajón portamonedas.
 */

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

export function resolveOrderChannelLabel(tableId) {
  const s = String(tableId || '').toLowerCase();
  if (s.includes('delivery') || s.includes('glovo') || s.includes('uber') || s.includes('just eat')) {
    return 'DELIVERY';
  }
  if (s.includes('llevar') || s.includes('take') || s.includes('recogida')) {
    return 'TAKE-AWAY';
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
  .ticket-giant {
    font-size: 32px;
    font-weight: 900;
    letter-spacing: 1px;
    margin: 4px 0;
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

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!doc) {
    document.body.removeChild(iframe);
    return;
  }

  doc.open();
  doc.write(html);
  doc.close();

  setTimeout(() => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } catch (err) {
      console.error('Error al imprimir ticket térmico 80mm:', err);
    } finally {
      setTimeout(() => {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      }, 1500);
    }
  }, 120);
}

export function printKitchenTicket(order, { brandName = 'BaChan' } = {}) {
  const ticketShort = order?.ticket_number ? `#${String(order.ticket_number).split('-').pop()}` : '#----';
  const channel = resolveOrderChannelLabel(order?.table_id);
  const items = Array.isArray(order?.items) ? order.items : [];

  const itemsHtml = items
    .map(it => {
      const qty = Number(it.quantity || 1);
      const mod = it.modifier ? `<div class="kitchen-mod">→ ${escapeHtml(it.modifier)}</div>` : '';
      return `<div class="kitchen-item"><span class="kitchen-qty">${qty}x</span><span>${escapeHtml(it.name || 'Plato')}</span></div>${mod}`;
    })
    .join('');

  const notesHtml = order?.notes
    ? `<div class="note-box">NOTAS COCINA: ${escapeHtml(order.notes)}</div>`
    : '';

  const bodyHtml = `
    <div class="center">
      <div class="bold" style="font-size:13px;">COMANDA DE COCINA · ${escapeHtml(brandName).toUpperCase()}</div>
      <div class="ticket-giant">${escapeHtml(ticketShort)}</div>
      <div class="channel-box">${escapeHtml(channel)}</div>
      <div style="font-size:12px;margin-top:4px;">${escapeHtml(fmtDateTime(order?.sold_at || order?.created_at))}</div>
      <div class="bold" style="font-size:14px;margin-top:2px;">CLIENTE: ${escapeHtml(order?.customer_name || 'Mostrador')}</div>
    </div>
    <div class="sep-solid"></div>
    ${itemsHtml || '<div class="center">Sin platos</div>'}
    ${notesHtml}
    <div class="sep"></div>
    <div class="foot">*** FIN COMANDA ${escapeHtml(ticketShort)} ***</div>
  `;

  dispatchThermalPrint(`Comanda ${ticketShort}`, bodyHtml);
}

export function printCustomerReceipt(order, { brandName = 'BaChan', taxRatePct = 10 } = {}) {
  const ticketNum = order?.ticket_number || '#----';
  const ticketShort = `#${String(ticketNum).split('-').pop()}`;
  const channel = resolveOrderChannelLabel(order?.table_id);
  const payment = resolvePaymentLabel(order?.payment_method);
  const items = Array.isArray(order?.items) ? order.items : [];
  const total = Number(order?.total || 0);
  const discount = Number(order?.discount_amount || 0);
  const taxRate = Number(taxRatePct ?? 10);
  const taxDivisor = 1 + taxRate / 100;
  const baseImp = taxRate > 0 ? total / taxDivisor : total;
  const taxVal = total - baseImp;

  const itemsHtml = items
    .map(it => {
      const qty = Number(it.quantity || 1);
      const lineTotal = Number(it.price || 0) * qty;
      return `<div class="row"><span>${qty}x ${escapeHtml(it.name || 'Artículo')}</span><span class="bold">${escapeHtml(fmtEur(lineTotal))}</span></div>`;
    })
    .join('');

  const bodyHtml = `
    <div class="center">
      <div class="brand">${escapeHtml(brandName).toUpperCase()}</div>
      <div style="font-size:11px;">Bento Box · Local c/ De Perú</div>
      <div class="sep"></div>
      <div class="row"><span>Ticket: <strong>${escapeHtml(ticketShort)}</strong></span><span>${escapeHtml(fmtDateTime(order?.sold_at || order?.created_at))}</span></div>
      <div class="row"><span>Canal: ${escapeHtml(channel)}</span><span>Pago: <strong>${escapeHtml(payment)}</strong></span></div>
      ${order?.customer_name ? `<div class="row"><span>Cliente: ${escapeHtml(order.customer_name)}</span><span></span></div>` : ''}
    </div>
    <div class="sep-solid"></div>
    ${itemsHtml}
    <div class="sep"></div>
    ${discount > 0 ? `<div class="row"><span>Descuento</span><span>-${escapeHtml(fmtEur(discount))}</span></div>` : ''}
    <div class="row"><span>Base Imponible</span><span>${escapeHtml(fmtEur(baseImp))}</span></div>
    <div class="row"><span>IVA (${taxRate}%)</span><span>${escapeHtml(fmtEur(taxVal))}</span></div>
    <div class="row total"><span>TOTAL</span><span>${escapeHtml(fmtEur(total))}</span></div>
    <div class="sep"></div>
    <div class="foot">¡Gracias por su visita! · Arigatou gozaimasu</div>
  `;

  dispatchThermalPrint(`Ticket ${ticketShort}`, bodyHtml);
}

export function printZClosureReport(session, { brandName = 'BaChan' } = {}) {
  const disc = Number(session?.discrepancy || 0);
  const discLabel = Math.abs(disc) < 0.01 ? 'CUADRADA (0,00 €)' : disc > 0 ? `SOBRANTE (+${fmtEur(disc)})` : `FALTANTE (${fmtEur(disc)})`;
  const movements = Array.isArray(session?.movements) ? session.movements : [];

  const movHtml = movements.length > 0
    ? movements
        .map(m => {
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
