import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, X, ExternalLink, FileText, Loader2 } from 'lucide-react';
import { supabase } from '../../lib/supabaseClient';
import './InvoiceCalendarView.css';

const fmtEur = (n) => `${Number(n || 0).toFixed(2).replace('.', ',')} €`;

const CHIP_PALETTE = [
  { bg: '#dbeafe', fg: '#1e40af' },
  { bg: '#dcfce7', fg: '#166534' },
  { bg: '#fef3c7', fg: '#92400e' },
  { bg: '#fce7f3', fg: '#9d174d' },
  { bg: '#ede9fe', fg: '#5b21b6' },
  { bg: '#ffedd5', fg: '#9a3412' },
];

const getChipColors = (name) => {
  const s = String(name || '');
  let hash = 0;
  for (let i = 0; i < s.length; i += 1) {
    hash = (hash * 31 + s.charCodeAt(i)) | 0;
  }
  return CHIP_PALETTE[Math.abs(hash) % CHIP_PALETTE.length];
};

const WEEKDAYS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

export default function InvoiceCalendarView({ invoices = [], providers = [] }) {
  const today = new Date();
  const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

  const [cursor, setCursor] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1));
  const [providerFilter, setProviderFilter] = useState('ALL');
  const [selectedDay, setSelectedDay] = useState(null); // ISO YYYY-MM-DD
  const [dayItemsMap, setDayItemsMap] = useState({});
  const [loadingItems, setLoadingItems] = useState(false);

  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const monthPrefix = `${year}-${String(month + 1).padStart(2, '0')}`;
  const monthTitle = cursor.toLocaleDateString('es-ES', { month: 'long', year: 'numeric' });

  const visibleInvoices = useMemo(() => {
    return invoices.filter((inv) => {
      if (inv.document_type === 'albaran' && inv.parent_invoice_id) return false;
      if (
        providerFilter !== 'ALL' &&
        inv.supplier_id !== providerFilter &&
        inv.supplier_name !== providerFilter
      ) {
        return false;
      }
      return true;
    });
  }, [invoices, providerFilter]);

  const monthSummary = useMemo(() => {
    let total = 0;
    let base = 0;
    let vat = 0;
    let count = 0;
    for (const inv of visibleInvoices) {
      if (String(inv.issue_date || '').startsWith(monthPrefix)) {
        total += Number(inv.total_amount || 0);
        base += Number(inv.base_amount || 0);
        vat += Number(inv.vat_amount || 0);
        count += 1;
      }
    }
    return { total, base, vat, count };
  }, [visibleInvoices, monthPrefix]);

  const byDate = useMemo(() => {
    const map = {};
    for (const inv of visibleInvoices) {
      const d = String(inv.issue_date || '').slice(0, 10);
      if (!d) continue;
      if (!map[d]) map[d] = [];
      map[d].push(inv);
    }
    return map;
  }, [visibleInvoices]);

  // Construir cuadrícula de 42 celdas (empezando en Lunes)
  const cells = useMemo(() => {
    const first = new Date(year, month, 1);
    const startOffset = (first.getDay() + 6) % 7; // 0 = Lunes
    const gridStart = new Date(year, month, 1 - startOffset);
    const out = [];
    for (let i = 0; i < 42; i += 1) {
      const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      out.push({
        iso,
        day: d.getDate(),
        inMonth: d.getMonth() === month,
        invoices: byDate[iso] || [],
      });
    }
    return out;
  }, [year, month, byDate]);

  const selectedDayInvoices = useMemo(
    () => (selectedDay ? byDate[selectedDay] || [] : []),
    [selectedDay, byDate]
  );

  // Cargar líneas de supplier_invoice_items para el día seleccionado
  useEffect(() => {
    if (!selectedDay || selectedDayInvoices.length === 0) return;
    const ids = selectedDayInvoices.map((i) => i.id);
    let cancelled = false;
    setLoadingItems(true);
    supabase
      .from('supplier_invoice_items')
      .select('*')
      .in('invoice_id', ids)
      .order('line_order', { ascending: true })
      .then(({ data }) => {
        if (cancelled) return;
        const grouped = {};
        for (const it of data || []) {
          if (!grouped[it.invoice_id]) grouped[it.invoice_id] = [];
          grouped[it.invoice_id].push(it);
        }
        setDayItemsMap(grouped);
        setLoadingItems(false);
      })
      .catch(() => {
        if (!cancelled) setLoadingItems(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedDay, selectedDayInvoices]);

  return (
    <div className="ical-root">
      {/* Resumen mensual */}
      <div className="ical-kpi-grid">
        <div className="ical-kpi-card">
          <div className="ical-kpi-label">Total gastado (mes)</div>
          <div className="ical-kpi-val">{fmtEur(monthSummary.total)}</div>
        </div>
        <div className="ical-kpi-card">
          <div className="ical-kpi-label">Base imponible</div>
          <div className="ical-kpi-val">{fmtEur(monthSummary.base)}</div>
        </div>
        <div className="ical-kpi-card">
          <div className="ical-kpi-label">IVA soportado</div>
          <div className="ical-kpi-val">{fmtEur(monthSummary.vat)}</div>
        </div>
        <div className="ical-kpi-card">
          <div className="ical-kpi-label">N.º facturas</div>
          <div className="ical-kpi-val">{monthSummary.count}</div>
        </div>
      </div>

      {/* Navegación de mes y filtro de proveedor */}
      <div className="ical-toolbar">
        <div className="ical-nav">
          <button
            type="button"
            className="ical-nav-btn"
            onClick={() => setCursor(new Date(year, month - 1, 1))}
            aria-label="Mes anterior"
          >
            <ChevronLeft size={16} />
          </button>
          <h3 className="ical-month-title">{monthTitle}</h3>
          <button
            type="button"
            className="ical-nav-btn"
            onClick={() => setCursor(new Date(year, month + 1, 1))}
            aria-label="Mes siguiente"
          >
            <ChevronRight size={16} />
          </button>
          <button
            type="button"
            className="ical-nav-btn"
            onClick={() => setCursor(new Date(today.getFullYear(), today.getMonth(), 1))}
          >
            Hoy
          </button>
        </div>

        <select
          value={providerFilter}
          onChange={(e) => setProviderFilter(e.target.value)}
          style={{
            padding: '7px 10px',
            borderRadius: '10px',
            border: '1px solid #cbd5e1',
            fontSize: '0.84rem',
          }}
        >
          <option value="ALL">Todos los proveedores</option>
          {providers.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </div>

      {/* Cuadrícula mensual */}
      <div className="ical-grid-wrap">
        <div className="ical-weekdays">
          {WEEKDAYS.map((wd) => (
            <div key={wd} className="ical-weekday">
              {wd}
            </div>
          ))}
        </div>

        <div className="ical-days">
          {cells.map((cell) => {
            const hasInv = cell.invoices.length > 0;
            const dayTotal = cell.invoices.reduce((s, i) => s + Number(i.total_amount || 0), 0);
            return (
              <div
                key={cell.iso}
                className={`ical-cell ${cell.inMonth ? '' : 'is-outside'} ${cell.iso === todayIso ? 'is-today' : ''} ${hasInv ? 'has-invoices' : ''}`}
                onClick={() => hasInv && setSelectedDay(cell.iso)}
              >
                <div className="ical-day-head">
                  <span className="ical-day-num">{cell.day}</span>
                  {hasInv && <span className="ical-day-total">{fmtEur(dayTotal)}</span>}
                </div>
                {hasInv && (
                  <div className="ical-chips">
                    {cell.invoices.slice(0, 3).map((inv) => {
                      const c = getChipColors(inv.supplier_name);
                      return (
                        <button
                          key={inv.id}
                          type="button"
                          className="ical-chip"
                          style={{ background: c.bg, color: c.fg }}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedDay(cell.iso);
                          }}
                          title={`${inv.supplier_name} · ${fmtEur(inv.total_amount)}`}
                        >
                          {inv.supplier_name}
                        </button>
                      );
                    })}
                    {cell.invoices.length > 3 && (
                      <span style={{ fontSize: '0.66rem', color: '#64748b', fontWeight: 700 }}>
                        +{cell.invoices.length - 3} más
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Drawer lateral de desglose del día */}
      {selectedDay &&
        createPortal(
          <div className="ical-drawer-backdrop" onClick={() => setSelectedDay(null)}>
            <aside className="ical-drawer" onClick={(e) => e.stopPropagation()}>
              <div className="ical-drawer-header">
                <div>
                  <div style={{ fontSize: '0.75rem', color: '#cbd5e1', fontWeight: 700 }}>
                    Desglose de compras
                  </div>
                  <div style={{ fontSize: '1.05rem', fontWeight: 800 }}>
                    {new Date(`${selectedDay}T00:00:00`).toLocaleDateString('es-ES', {
                      weekday: 'long',
                      day: 'numeric',
                      month: 'long',
                      year: 'numeric',
                    })}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedDay(null)}
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 9,
                    border: '1px solid rgba(255,255,255,0.2)',
                    background: 'rgba(255,255,255,0.08)',
                    color: '#fff',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <X size={18} />
                </button>
              </div>

              <div className="ical-drawer-body">
                {loadingItems && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#64748b', fontSize: '0.84rem' }}>
                    <Loader2 size={15} className="animate-spin" />
                    Cargando desglose de líneas...
                  </div>
                )}

                {selectedDayInvoices.map((inv) => {
                  const lines = dayItemsMap[inv.id] || [];
                  return (
                    <div key={inv.id} className="ical-inv-card">
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                        <div>
                          <div style={{ fontWeight: 800, color: '#0f172a', fontSize: '0.96rem' }}>
                            {inv.supplier_name}
                          </div>
                          <div style={{ fontSize: '0.78rem', color: '#475569' }}>
                            {inv.invoice_number} · {inv.payment_method || 'Sin método'} ·{' '}
                            <strong style={{ textTransform: 'capitalize' }}>{inv.status}</strong>
                          </div>
                        </div>
                        <div style={{ textAlign: 'right' }}>
                          <div style={{ fontWeight: 900, fontSize: '1.05rem', color: '#0f172a' }}>
                            {fmtEur(inv.total_amount)}
                          </div>
                          <div style={{ fontSize: '0.72rem', color: '#64748b' }}>
                            Base {fmtEur(inv.base_amount)} · IVA {fmtEur(inv.vat_amount)}
                          </div>
                        </div>
                      </div>

                      {lines.length > 0 && (
                        <div className="ical-inv-items">
                          {lines.map((ln) => (
                            <div key={ln.id} className="ical-inv-item-row">
                              <div>
                                <div style={{ fontWeight: 700, color: '#0f172a' }}>
                                  {ln.quantity}× {ln.description}
                                </div>
                                <span
                                  className={`ical-kind-badge ${
                                    ln.classification === 'general_expense'
                                      ? 'is-expense'
                                      : 'is-stock'
                                  }`}
                                >
                                  {ln.classification === 'general_expense'
                                    ? 'Gasto general / Equipamiento'
                                    : ln.classification === 'ingredient_new'
                                      ? 'Insumo nuevo'
                                      : 'Insumo de stock'}
                                </span>
                              </div>
                              <div style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                                <div style={{ fontWeight: 800 }}>{fmtEur(ln.line_total_net)}</div>
                                <div style={{ fontSize: '0.7rem', color: '#64748b' }}>
                                  neto · IVA {ln.vat_rate}%
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {(inv.storage_path || inv.attachment_url) && (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              if (inv.storage_path) {
                                const { data, error } = await supabase.storage
                                  .from('supplier-invoices')
                                  .createSignedUrl(inv.storage_path, 3600);
                                if (!error && data?.signedUrl) {
                                  window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
                                  return;
                                }
                              }
                              if (inv.attachment_url) {
                                window.open(inv.attachment_url, '_blank', 'noopener,noreferrer');
                              }
                            } catch (err) {
                              alert('No se pudo abrir el documento: ' + (err?.message || err));
                            }
                          }}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 7,
                            padding: '8px 12px',
                            borderRadius: 10,
                            border: '1px solid #cbd5e1',
                            background: '#ffffff',
                            color: '#0f172a',
                            fontWeight: 700,
                            fontSize: '0.82rem',
                            cursor: 'pointer',
                          }}
                        >
                          <FileText size={15} />
                          <span>Abrir / descargar PDF original</span>
                          <ExternalLink size={13} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </aside>
          </div>,
          document.body
        )}
    </div>
  );
}
