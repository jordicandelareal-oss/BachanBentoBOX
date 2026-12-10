/**
 * Cálculo y Exportación de Registro Horario Mensual (RD-ley 8/2019 — España)
 * Genera:
 *  - Resumen diario/mensual por operario (Entrada, Pausas, Salida, Horas Efectivas)
 *  - Exportación CSV (UTF-8 BOM compatible Excel)
 *  - Exportación PDF A4 oficial listo para firma y archivo legal (4 años)
 */
import { jsPDF } from 'jspdf';
import { resolveIssuerInfo } from '../lib/fiscalUtils';

export const TIME_EVENT_LABELS = {
  clock_in: 'Entrada',
  break_start: 'Inicio Pausa',
  break_end: 'Fin Pausa',
  clock_out: 'Salida',
};

export function formatMinutesHM(totalMin) {
  const m = Math.max(0, Math.round(Number(totalMin || 0)));
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return `${h}h ${String(rem).padStart(2, '0')}m`;
}

const fmtTime = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
};

const getLocalDayKey = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '0000-00-00';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * Agrupa logs cronológicamente por operario y día natural, calculando horas efectivas y pausas.
 */
export function buildTimeClockReport(logs = []) {
  const sorted = [...(logs || [])].sort(
    (a, b) => new Date(a.recorded_at).getTime() - new Date(b.recorded_at).getTime()
  );

  // Agrupar por staff_id + día
  const byKey = new Map();
  for (const log of sorted) {
    const dayKey = getLocalDayKey(log.recorded_at);
    const key = `${log.staff_id}__${dayKey}`;
    if (!byKey.has(key)) {
      byKey.set(key, {
        staff_id: log.staff_id,
        staff_name: log.staff_name || 'Operario',
        dayKey,
        events: [],
      });
    }
    byKey.get(key).events.push(log);
  }

  const dailyRows = [];
  const totalsByStaff = new Map();

  for (const entry of byKey.values()) {
    let firstIn = null;
    let lastOut = null;
    let activeStart = null;
    let breakStart = null;
    let workedMs = 0;
    let breakMs = 0;
    let isOpenShift = false;
    const notesList = [];

    for (const ev of entry.events) {
      const ts = new Date(ev.recorded_at).getTime();
      if (ev.notes) notesList.push(ev.notes);

      if (ev.event_type === 'clock_in') {
        if (!firstIn) firstIn = ev.recorded_at;
        activeStart = ts;
        breakStart = null;
        isOpenShift = true;
      } else if (ev.event_type === 'break_start') {
        if (activeStart !== null) {
          workedMs += Math.max(0, ts - activeStart);
          activeStart = null;
        }
        breakStart = ts;
      } else if (ev.event_type === 'break_end') {
        if (breakStart !== null) {
          breakMs += Math.max(0, ts - breakStart);
          breakStart = null;
        }
        activeStart = ts;
      } else if (ev.event_type === 'clock_out') {
        lastOut = ev.recorded_at;
        if (activeStart !== null) {
          workedMs += Math.max(0, ts - activeStart);
          activeStart = null;
        }
        if (breakStart !== null) {
          breakMs += Math.max(0, ts - breakStart);
          breakStart = null;
        }
        isOpenShift = false;
      }
    }

    const workedMinutes = Math.round(workedMs / 60000);
    const breakMinutes = Math.round(breakMs / 60000);

    const row = {
      staff_id: entry.staff_id,
      staff_name: entry.staff_name,
      dayKey: entry.dayKey,
      firstIn,
      lastOut,
      workedMinutes,
      breakMinutes,
      isOpenShift,
      eventsCount: entry.events.length,
      notes: notesList.join(' · '),
      events: entry.events,
    };
    dailyRows.push(row);

    const prev = totalsByStaff.get(entry.staff_id) || {
      staff_id: entry.staff_id,
      staff_name: entry.staff_name,
      daysCount: 0,
      workedMinutes: 0,
      breakMinutes: 0,
    };
    prev.daysCount += 1;
    prev.workedMinutes += workedMinutes;
    prev.breakMinutes += breakMinutes;
    totalsByStaff.set(entry.staff_id, prev);
  }

  dailyRows.sort((a, b) => {
    if (a.dayKey !== b.dayKey) return b.dayKey.localeCompare(a.dayKey);
    return a.staff_name.localeCompare(b.staff_name, 'es');
  });

  const staffTotals = Array.from(totalsByStaff.values()).sort((a, b) =>
    a.staff_name.localeCompare(b.staff_name, 'es')
  );

  return {
    dailyRows,
    staffTotals,
    totalWorkedMinutes: staffTotals.reduce((s, t) => s + t.workedMinutes, 0),
    totalBreakMinutes: staffTotals.reduce((s, t) => s + t.breakMinutes, 0),
  };
}

export function exportTimeReportCsv(report, { monthLabel = 'mes', staffFilterLabel = 'Todos' } = {}) {
  const headers = [
    'Fecha',
    'Trabajador',
    'Primera Entrada',
    'Última Salida',
    'Pausas (min)',
    'Horas Efectivas',
    'Minutos Efectivos',
    'Estado',
    'Observaciones',
  ];

  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [headers.map(esc).join(';')];

  for (const r of report.dailyRows || []) {
    lines.push(
      [
        r.dayKey,
        r.staff_name,
        fmtTime(r.firstIn),
        r.lastOut ? fmtTime(r.lastOut) : r.isOpenShift ? 'En curso' : 'Sin salida',
        r.breakMinutes,
        formatMinutesHM(r.workedMinutes),
        r.workedMinutes,
        r.isOpenShift ? 'Abierta' : 'Cerrada',
        r.notes || '',
      ]
        .map(esc)
        .join(';')
    );
  }

  const csvContent = '\uFEFF' + lines.join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Registro_Horario_${monthLabel}_${staffFilterLabel.replace(/[^a-zA-Z0-9_-]/g, '_')}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportTimeReportPdf(
  report,
  { monthLabel = '', staffFilterLabel = 'Toda la plantilla', businessConfig = {} } = {}
) {
  const issuer = resolveIssuerInfo(businessConfig);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = 210;
  const margin = 14;
  let y = 14;

  // Cabecera legal RD-ley 8/2019
  doc.setFillColor(15, 23, 42);
  doc.roundedRect(margin, y, pageW - margin * 2, 24, 3, 3, 'F');

  doc.setTextColor(245, 230, 200);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('REGISTRO DIARIO DE JORNADA (RD-LEY 8/2019)', margin + 5, y + 9);

  doc.setTextColor(203, 213, 225);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(
    `Empresa: ${issuer.legalName || issuer.tradeName}  ·  NIF/CIF: ${issuer.nif || 'Pendiente'}`,
    margin + 5,
    y + 15
  );
  doc.text(
    `Período: ${monthLabel}  ·  Trabajador(es): ${staffFilterLabel}  ·  Emitido: ${new Date().toLocaleDateString('es-ES')}`,
    margin + 5,
    y + 20.5
  );
  y += 30;

  // Resumen por trabajador
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text('RESUMEN MENSUAL POR TRABAJADOR', margin, y);
  y += 4;

  doc.setFillColor(241, 245, 249);
  doc.rect(margin, y, pageW - margin * 2, 7, 'F');
  doc.setFontSize(8);
  doc.text('TRABAJADOR', margin + 3, y + 4.8);
  doc.text('DÍAS', 112, y + 4.8, { align: 'right' });
  doc.text('PAUSAS', 142, y + 4.8, { align: 'right' });
  doc.text('HORAS EFECTIVAS', pageW - margin - 3, y + 4.8, { align: 'right' });
  y += 9;

  doc.setFont('helvetica', 'normal');
  for (const t of report.staffTotals || []) {
    doc.text(String(t.staff_name), margin + 3, y + 3);
    doc.text(String(t.daysCount), 112, y + 3, { align: 'right' });
    doc.text(formatMinutesHM(t.breakMinutes), 142, y + 3, { align: 'right' });
    doc.setFont('helvetica', 'bold');
    doc.text(formatMinutesHM(t.workedMinutes), pageW - margin - 3, y + 3, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    y += 6;
  }

  y += 5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text('DETALLE DIARIO DE FICHAJES', margin, y);
  y += 4;

  const drawHeader = () => {
    doc.setFillColor(241, 245, 249);
    doc.rect(margin, y, pageW - margin * 2, 7, 'F');
    doc.setTextColor(30, 41, 59);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.text('FECHA', margin + 2.5, y + 4.8);
    doc.text('TRABAJADOR', margin + 26, y + 4.8);
    doc.text('ENTRADA', 105, y + 4.8, { align: 'right' });
    doc.text('SALIDA', 128, y + 4.8, { align: 'right' });
    doc.text('PAUSAS', 152, y + 4.8, { align: 'right' });
    doc.text('EFECTIVO', pageW - margin - 2.5, y + 4.8, { align: 'right' });
    y += 9;
  };

  drawHeader();
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);

  const ascRows = [...(report.dailyRows || [])].sort((a, b) => a.dayKey.localeCompare(b.dayKey));
  for (const r of ascRows) {
    if (y > 258) {
      doc.addPage();
      y = 18;
      drawHeader();
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
    }
    doc.setTextColor(15, 23, 42);
    doc.text(r.dayKey, margin + 2.5, y + 3);
    doc.text(String(r.staff_name).slice(0, 26), margin + 26, y + 3);
    doc.text(fmtTime(r.firstIn), 105, y + 3, { align: 'right' });
    doc.text(r.lastOut ? fmtTime(r.lastOut) : r.isOpenShift ? 'Abierta' : '—', 128, y + 3, { align: 'right' });
    doc.text(`${r.breakMinutes}m`, 152, y + 3, { align: 'right' });
    doc.setFont('helvetica', 'bold');
    doc.text(formatMinutesHM(r.workedMinutes), pageW - margin - 2.5, y + 3, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    doc.setDrawColor(241, 245, 249);
    doc.line(margin, y + 5, pageW - margin, y + 5);
    y += 6.2;
  }

  // Bloque de firmas legales (Empresa + Trabajador)
  if (y > 244) {
    doc.addPage();
    y = 24;
  } else {
    y += 12;
  }

  doc.setDrawColor(148, 163, 184);
  doc.rect(margin, y, 82, 24);
  doc.rect(pageW - margin - 82, y, 82, 24);
  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);
  doc.text('Firma y sello de la Empresa', margin + 4, y + 6);
  doc.text('Firma del Trabajador / Recibí copia', pageW - margin - 78, y + 6);
  doc.setFontSize(6.8);
  doc.text(
    'Documento emitido conforme al art. 34.9 del Estatuto de los Trabajadores (RD-ley 8/2019). Conservar 4 años.',
    margin,
    y + 30
  );

  doc.save(`Registro_Horario_${monthLabel}_${staffFilterLabel.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`);
}
