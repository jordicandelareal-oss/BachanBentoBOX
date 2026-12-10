/**
 * Generador de Factura Oficial PDF A4 (BaChan POS & ERP)
 * Conforme a RD 1619/2012 (Reglamento de Facturación) y RD 1007/2023 (Veri*Factu).
 * Soporta Factura Completa (FC), Factura Simplificada (FS) y Factura Rectificativa (FR).
 */
import { jsPDF } from 'jspdf';
import {
  computeOrderTaxBreakdown,
  resolveIssuerInfo,
  buildFallbackQrUrl,
  generateQrDataUrl,
  resolveItemTaxRate,
} from '../lib/fiscalUtils';
import { resolvePaymentLabel, resolveOrderChannelLabel } from '../lib/thermalPrint';
import { supabase } from '../lib/supabaseClient';

const fmtEur = (n) => `${Number(n || 0).toFixed(2).replace('.', ',')} €`;

const fmtDateES = (iso) => {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });
};

const fmtDateTimeES = (iso) => {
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

export async function downloadInvoicePdf(
  order,
  { businessConfig = {}, isCopy = false, staffId = null, staffName = null } = {}
) {
  if (!order) return { success: false, error: 'Documento no disponible' };

  const issuer = resolveIssuerInfo(businessConfig);
  const docNum = order.ticket_number || order.order_ref || 'SIN-NUMERO';
  const isFull = order.invoice_type === 'full' || String(docNum).startsWith('FC-');
  const isRect = order.invoice_type === 'rectificative' || String(docNum).startsWith('FR-');
  const docTitle = isRect
    ? 'FACTURA RECTIFICATIVA'
    : isFull
      ? 'FACTURA'
      : 'FACTURA SIMPLIFICADA';

  const channel = order.channel || 'local';
  const items = Array.isArray(order.items) ? order.items : [];
  const discount = Number(order.discount_amount || 0);
  const deliveryCost = Number(order.delivery_cost || 0);
  const total = Number(order.total || 0);

  const taxBreakdown =
    Array.isArray(order.tax_breakdown) && order.tax_breakdown.length > 0
      ? order.tax_breakdown
      : computeOrderTaxBreakdown(
          items,
          channel,
          discount,
          deliveryCost,
          Number(businessConfig?.tpvTaxRatePct ?? 10)
        ).breakdown;

  const qrUrl = buildFallbackQrUrl(order, businessConfig);
  const qrDataUrl = await generateQrDataUrl(qrUrl, 220);

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = 210;
  const margin = 15;
  let y = 16;

  // ── 1. Cabecera Corporativa & Título Documento ─────────────────────────────
  doc.setFillColor(15, 23, 42); // #0f172a
  doc.roundedRect(margin, y, pageW - margin * 2, 26, 3, 3, 'F');

  doc.setTextColor(245, 230, 200); // crema
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.text(issuer.tradeName.toUpperCase(), margin + 6, y + 10);

  doc.setTextColor(203, 213, 225);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  if (issuer.legalName) {
    doc.text(issuer.legalName, margin + 6, y + 15.5);
  }
  const issuerLine2 = [
    issuer.nif ? `NIF/CIF: ${issuer.nif}` : 'NIF/CIF: (Configurar en Ajustes)',
    issuer.fullAddress || '',
  ]
    .filter(Boolean)
    .join('  ·  ');
  doc.text(issuerLine2, margin + 6, y + 21);

  // Badge derecho: Tipo de factura + Número
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(docTitle + (isCopy ? ' (COPIA)' : ''), pageW - margin - 6, y + 10, { align: 'right' });

  doc.setTextColor(245, 230, 200);
  doc.setFontSize(13);
  doc.text(String(docNum), pageW - margin - 6, y + 17.5, { align: 'right' });

  doc.setTextColor(148, 163, 184);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text(`Expedición: ${fmtDateES(order.sold_at || order.created_at)}`, pageW - margin - 6, y + 22.5, {
    align: 'right',
  });

  y += 33;

  // ── 2. Bloques de Datos de Operación y Receptor ────────────────────────────
  const colW = (pageW - margin * 2 - 6) / 2;

  // Izquierda: Datos fiscales del receptor
  doc.setDrawColor(226, 232, 240);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(margin, y, colW, 28, 2.5, 2.5, 'FD');

  doc.setTextColor(100, 116, 139);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.text('DATOS DEL RECEPTOR / CLIENTE', margin + 4, y + 6);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  const recipName = order.customer_fiscal_name || order.customer_name || 'Cliente Contado';
  doc.text(String(recipName).slice(0, 44), margin + 4, y + 12);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  if (order.customer_tax_id) {
    doc.text(`NIF / CIF: ${String(order.customer_tax_id).toUpperCase()}`, margin + 4, y + 17.5);
  } else {
    doc.text('Sin identificación fiscal (Factura Simplificada)', margin + 4, y + 17.5);
  }
  if (order.customer_fiscal_address) {
    const addrLines = doc.splitTextToSize(String(order.customer_fiscal_address), colW - 8);
    doc.text(addrLines.slice(0, 2), margin + 4, y + 22.5);
  }

  // Derecha: Detalles de la operación
  const rx = margin + colW + 6;
  doc.setDrawColor(226, 232, 240);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(rx, y, colW, 28, 2.5, 2.5, 'FD');

  doc.setTextColor(100, 116, 139);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.text('DETALLES DE LA OPERACIÓN', rx + 4, y + 6);

  doc.setTextColor(51, 65, 85);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`Fecha y hora: ${fmtDateTimeES(order.sold_at || order.created_at)}`, rx + 4, y + 12);
  doc.text(`Canal / Mesa: ${resolveOrderChannelLabel(order.table_id, order.channel)}`, rx + 4, y + 17);
  const paymentsList = Array.isArray(order.payments_summary) && order.payments_summary.length > 0
    ? order.payments_summary
    : null;
  const paymentSummaryText = paymentsList && paymentsList.length > 1
    ? paymentsList.map((p) => `${resolvePaymentLabel(p.method)} ${fmtEur(p.amount)}`).join(' + ')
    : resolvePaymentLabel(order.payment_method);
  doc.text(`Forma de pago: ${paymentSummaryText}`.slice(0, 48), rx + 4, y + 22);
  if (order.staff_name) {
    doc.text(`Atendido por: ${order.staff_name}`, rx + 4, y + 26.2);
  }

  y += 35;

  // ── 3. Tabla de Conceptos ──────────────────────────────────────────────────
  doc.setFillColor(241, 245, 249);
  doc.rect(margin, y, pageW - margin * 2, 8, 'F');
  doc.setTextColor(30, 41, 59);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('CONCEPTO', margin + 3, y + 5.3);
  doc.text('UD.', 128, y + 5.3, { align: 'right' });
  doc.text('IVA', 145, y + 5.3, { align: 'right' });
  doc.text('P. UNIT.', 168, y + 5.3, { align: 'right' });
  doc.text('IMPORTE', pageW - margin - 3, y + 5.3, { align: 'right' });
  y += 10;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);

  for (const it of items) {
    if (y > 225) {
      doc.addPage();
      y = 20;
    }
    const qty = Number(it.quantity || 1);
    const unitPrice = it.is_comp ? 0 : Number(it.price || 0);
    const lineTotal = it.is_comp ? 0 : qty * unitPrice;
    const rate =
      it.applied_tax_rate !== undefined && it.applied_tax_rate !== null
        ? Number(it.applied_tax_rate)
        : resolveItemTaxRate(it.tax_category, channel, Number(businessConfig?.tpvTaxRatePct ?? 10));

    doc.setTextColor(15, 23, 42);
    doc.text(`${String(it.name || 'Artículo')}${it.is_comp ? ' (Cortesía)' : ''}`.slice(0, 56), margin + 3, y + 4);
    doc.setTextColor(71, 85, 105);
    doc.text(String(qty), 128, y + 4, { align: 'right' });
    doc.text(`${rate}%`, 145, y + 4, { align: 'right' });
    doc.text(fmtEur(unitPrice), 168, y + 4, { align: 'right' });
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.text(fmtEur(lineTotal), pageW - margin - 3, y + 4, { align: 'right' });
    doc.setFont('helvetica', 'normal');

    doc.setDrawColor(241, 245, 249);
    doc.line(margin, y + 6.5, pageW - margin, y + 6.5);
    y += 7.5;
  }

  if (discount > 0) {
    doc.setTextColor(185, 28, 28);
    doc.text('Descuento aplicado', margin + 3, y + 4);
    doc.text(`-${fmtEur(discount)}`, pageW - margin - 3, y + 4, { align: 'right' });
    y += 7;
  }
  if (deliveryCost > 0) {
    doc.setTextColor(51, 65, 85);
    doc.text('Gastos de envío (Delivery)', margin + 3, y + 4);
    doc.text(fmtEur(deliveryCost), pageW - margin - 3, y + 4, { align: 'right' });
    y += 7;
  }

  y += 4;

  // ── 4. Desglose Multi-IVA + Total ──────────────────────────────────────────
  if (y > 220) {
    doc.addPage();
    y = 20;
  }

  const taxTableW = 112;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  const taxBoxH = 12 + Math.max(1, taxBreakdown.length) * 6.5;
  doc.roundedRect(margin, y, taxTableW, taxBoxH, 2.5, 2.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);
  doc.text('DESGLOSE IMPUESTOS (IVA)', margin + 3.5, y + 5.5);
  doc.text('BASE IMP.', margin + 52, y + 5.5, { align: 'right' });
  doc.text('CUOTA IVA', margin + 78, y + 5.5, { align: 'right' });
  doc.text('TOTAL', margin + taxTableW - 3.5, y + 5.5, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  let ty = y + 11.5;
  for (const row of taxBreakdown) {
    doc.text(`IVA ${Number(row.rate).toFixed(0)}%`, margin + 3.5, ty);
    doc.text(fmtEur(row.base), margin + 52, ty, { align: 'right' });
    doc.text(fmtEur(row.quota), margin + 78, ty, { align: 'right' });
    doc.text(fmtEur(row.gross), margin + taxTableW - 3.5, ty, { align: 'right' });
    ty += 6.5;
  }

  // Caja de Total a la derecha
  const totX = margin + taxTableW + 6;
  const totW = pageW - margin - totX;
  doc.setFillColor(15, 23, 42);
  doc.roundedRect(totX, y, totW, taxBoxH, 2.5, 2.5, 'F');
  doc.setTextColor(203, 213, 225);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.text('TOTAL FACTURA (IVA INCL.)', totX + totW / 2, y + 7, { align: 'center' });
  doc.setTextColor(245, 230, 200);
  doc.setFontSize(17);
  doc.text(fmtEur(total), totX + totW / 2, y + taxBoxH - 5.5, { align: 'center' });

  y += taxBoxH + 10;

  // ── 5. Pie Veri*Factu con QR Tributario y Huella SHA-256 ───────────────────
  if (y > 246) {
    doc.addPage();
    y = 20;
  }

  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(margin, y, pageW - margin * 2, 34, 2.5, 2.5, 'FD');

  if (qrDataUrl) {
    doc.addImage(qrDataUrl, 'PNG', margin + 3.5, y + 3, 28, 28);
  }

  const infoX = margin + (qrDataUrl ? 35 : 5);
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('VERIFICACIÓN TRIBUTARIA · VERI*FACTU (RD 1007/2023)', infoX, y + 8);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(51, 65, 85);
  const legendLines = doc.splitTextToSize(issuer.verifactuLegend, pageW - margin - infoX - 4);
  doc.text(legendLines.slice(0, 2), infoX, y + 13.5);

  if (order.verifactu_hash) {
    doc.setFont('courier', 'bold');
    doc.setFontSize(7.2);
    doc.text(`Huella SHA-256: ${String(order.verifactu_hash).slice(0, 32)}...`, infoX, y + 23);
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Sistema emisor: BaChan POS & ERP · Impuestos incluidos según normativa española vigente.`,
    infoX,
    y + 29
  );

  if (order.notes) {
    y += 40;
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text(`Observaciones: ${String(order.notes).slice(0, 140)}`, margin, y);
  }

  const safeFileName = `${isFull ? 'Factura' : isRect ? 'Rectificativa' : 'Ticket'}_${String(docNum).replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;
  doc.save(safeFileName);

  // Registrar reimpresión/descarga de copia en el log fiscal inmutable
  if (isCopy && order.id) {
    supabase
      .rpc('log_fiscal_event', {
        p_event_type: 'reprint_copy',
        p_details: { format: 'pdf_a4', invoice_number: docNum },
        p_order_id: order.id,
        p_fiscal_record_id: order.fiscal_record_id || null,
        p_staff_id: staffId,
        p_staff_name: staffName,
      })
      .catch(() => {});
  }

  return { success: true, fileName: safeFileName };
}
