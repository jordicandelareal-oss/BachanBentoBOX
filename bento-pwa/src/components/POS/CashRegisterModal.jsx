import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  LockOpen,
  Lock,
  Banknote,
  ArrowDownCircle,
  ArrowUpCircle,
  Calculator,
  Printer,
  History,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Plus,
  Minus,
} from 'lucide-react';
import { supabase } from '../../lib/supabaseClient';
import { computeLiveSessionMetrics } from '../../hooks/useCashRegister';
import { printZClosureReport } from '../../lib/thermalPrint';
import { useAppSettings } from '../../hooks/useAppSettings';
import { useStaffSession } from '../../hooks/useStaffSession';
import './CashRegisterModal.css';

const DENOMINATIONS = [
  { value: 50, label: '50 €', kind: 'bill' },
  { value: 20, label: '20 €', kind: 'bill' },
  { value: 10, label: '10 €', kind: 'bill' },
  { value: 5, label: '5 €', kind: 'bill' },
  { value: 2, label: '2 €', kind: 'coin' },
  { value: 1, label: '1 €', kind: 'coin' },
  { value: 0.5, label: '0,50 €', kind: 'coin' },
  { value: 0.2, label: '0,20 €', kind: 'coin' },
  { value: 0.1, label: '0,10 €', kind: 'coin' },
  { value: 0.05, label: '0,05 €', kind: 'coin' },
];

const fmtEur = (n) => `${Number(n || 0).toFixed(2).replace('.', ',')} €`;
const fmtDt = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleString('es-ES', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
};

export default function CashRegisterModal({
  isOpen,
  initialTab = 'close', // 'open' | 'movement' | 'close' | 'history'
  onClose,
  openSession,
  closedSessions = [],
  saving = false,
  onOpenSession,
  onRegisterMovement,
  onCloseSession,
  orders: externalOrders = null,
}) {
  const { businessConfig } = useAppSettings();
  const { activeStaff } = useStaffSession();
  const brandName = businessConfig?.brandName || 'BaChan';

  const [activeTab, setActiveTab] = useState(initialTab);
  const [shiftOrders, setShiftOrders] = useState([]);
  const [loadingOrders, setLoadingOrders] = useState(false);

  // Apertura
  const [openingFloat, setOpeningFloat] = useState('100');
  const [openNotes, setOpenNotes] = useState('');

  // Movimientos
  const [movType, setMovType] = useState('out');
  const [movAmount, setMovAmount] = useState('');
  const [movConcept, setMovConcept] = useState('');

  // Arqueo / Cierre Z
  const [countedCash, setCountedCash] = useState('');
  const [closeNotes, setCloseNotes] = useState('');
  const [showDenomCalc, setShowDenomCalc] = useState(false);
  const [denomCounts, setDenomCounts] = useState({});
  const [feedback, setFeedback] = useState(null);

  useEffect(() => {
    if (!isOpen) return;
    setFeedback(null);
    if (!openSession && initialTab !== 'history') {
      setActiveTab('open');
    } else {
      setActiveTab(initialTab);
    }
  }, [isOpen, initialTab, openSession]);

  // Cargar pedidos del turno actual si no vienen inyectados
  useEffect(() => {
    if (!isOpen || !openSession) return;
    if (Array.isArray(externalOrders)) {
      setShiftOrders(externalOrders);
      return;
    }
    let cancelled = false;
    (async () => {
      setLoadingOrders(true);
      // Filtrar por fecha/hora REAL de cobro (sold_at) e incluir payments_summary para pagos mixtos
      const { data } = await supabase
        .from('orders')
        .select('id, status, total, payment_method, payments_summary, cash_session_id, sold_at, created_at')
        .in('status', ['completed', 'paid', 'delivered', 'finalizado'])
        .or(`sold_at.gte.${openSession.opened_at},and(sold_at.is.null,created_at.gte.${openSession.opened_at})`);
      if (!cancelled) {
        setShiftOrders(data || []);
        setLoadingOrders(false);
      }
    })();
    return () => { cancelled = true; };
  }, [isOpen, openSession, externalOrders]);

  const liveMetrics = useMemo(
    () => computeLiveSessionMetrics(openSession, shiftOrders),
    [openSession, shiftOrders]
  );

  useEffect(() => {
    if (activeTab === 'close' && openSession && countedCash === '') {
      setCountedCash(liveMetrics.expected_cash.toFixed(2));
    }
  }, [activeTab, openSession, liveMetrics.expected_cash]);

  const updateDenom = (val, nextCount) => {
    const clean = Math.max(0, Math.round(Number(nextCount) || 0));
    setDenomCounts(prev => {
      const next = { ...prev, [val]: clean };
      const sum = DENOMINATIONS.reduce((acc, d) => acc + d.value * (next[d.value] || 0), 0);
      setCountedCash(sum.toFixed(2));
      return next;
    });
  };

  if (!isOpen) return null;

  const countedNum = Number(countedCash);
  const discrepancy = Number.isFinite(countedNum)
    ? Math.round((countedNum - liveMetrics.expected_cash) * 100) / 100
    : 0;

  const handleOpenSubmit = async (e) => {
    e.preventDefault();
    setFeedback(null);
    const res = await onOpenSession({
      openingFloat: parseFloat(openingFloat) || 0,
      notes: openNotes,
      staff: activeStaff,
    });
    if (res.success) {
      setOpenNotes('');
      setFeedback({ type: 'success', text: 'Caja abierta correctamente.' });
      setTimeout(() => onClose(), 800);
    } else {
      setFeedback({ type: 'error', text: res.error || 'Error al abrir caja' });
    }
  };

  const handleMovSubmit = async (e) => {
    e.preventDefault();
    setFeedback(null);
    const res = await onRegisterMovement(openSession, {
      type: movType,
      amount: parseFloat(movAmount) || 0,
      concept: movConcept,
      staff: activeStaff,
    });
    if (res.success) {
      setMovAmount('');
      setMovConcept('');
      setFeedback({ type: 'success', text: 'Movimiento registrado en cajón.' });
    } else {
      setFeedback({ type: 'error', text: res.error || 'Error registrando movimiento' });
    }
  };

  const handleCloseSubmit = async (shouldPrint = false) => {
    setFeedback(null);
    const res = await onCloseSession(openSession, shiftOrders, {
      countedCash: parseFloat(countedCash) || 0,
      notes: closeNotes,
      staff: activeStaff,
    });
    if (res.success) {
      if (shouldPrint && res.data) {
        printZClosureReport(res.data, { brandName });
      }
      setCountedCash('');
      setCloseNotes('');
      setDenomCounts({});
      setFeedback({
        type: 'success',
        text: 'Cierre Z guardado y encolado hacia Google Sheets (Arqueos_Caja).',
      });
      setActiveTab('history');
    } else {
      setFeedback({ type: 'error', text: res.error || 'Error al cerrar caja' });
    }
  };

  return createPortal(
    <div className="cash-modal-overlay" onClick={onClose} role="dialog" aria-modal="true">
      <div className="cash-modal-card" onClick={e => e.stopPropagation()}>
        <header className="cash-modal-header">
          <div className="cash-modal-title-group">
            <div className={`cash-status-dot ${openSession ? 'is-open' : 'is-closed'}`} />
            <div>
              <h2>Control de Caja y Arqueo (Cierre Z)</h2>
              <p>
                {openSession
                  ? `Caja abierta desde ${fmtDt(openSession.opened_at)} · Fondo inicial ${fmtEur(openSession.opening_float)}`
                  : 'Caja cerrada actualmente'}
              </p>
            </div>
          </div>
          <button type="button" className="cash-modal-close" onClick={onClose} aria-label="Cerrar">
            <X size={20} />
          </button>
        </header>

        <nav className="cash-modal-tabs">
          {!openSession && (
            <button
              type="button"
              className={`cash-tab ${activeTab === 'open' ? 'active' : ''}`}
              onClick={() => setActiveTab('open')}
            >
              <LockOpen size={15} /> Abrir Caja
            </button>
          )}
          {openSession && (
            <>
              <button
                type="button"
                className={`cash-tab ${activeTab === 'close' ? 'active' : ''}`}
                onClick={() => setActiveTab('close')}
              >
                <Lock size={15} /> Arqueo / Cierre Z
              </button>
              <button
                type="button"
                className={`cash-tab ${activeTab === 'movement' ? 'active' : ''}`}
                onClick={() => setActiveTab('movement')}
              >
                <Banknote size={15} /> Entradas / Salidas
              </button>
            </>
          )}
          <button
            type="button"
            className={`cash-tab ${activeTab === 'history' ? 'active' : ''}`}
            onClick={() => setActiveTab('history')}
          >
            <History size={15} /> Arqueos ({closedSessions.length})
          </button>
        </nav>

        <div className="cash-modal-body custom-scrollbar">
          {feedback && (
            <div className={`cash-feedback ${feedback.type === 'error' ? 'is-error' : 'is-success'}`}>
              {feedback.type === 'error' ? <AlertTriangle size={17} /> : <CheckCircle2 size={17} />}
              <span>{feedback.text}</span>
            </div>
          )}

          {/* TAB 1: APERTURA DE CAJA */}
          {activeTab === 'open' && !openSession && (
            <form className="cash-section" onSubmit={handleOpenSubmit}>
              <div className="cash-field">
                <label>Fondo de Caja Inicial (Efectivo en cajón €)</label>
                <input
                  type="number"
                  step="0.50"
                  min="0"
                  className="cash-input-big"
                  value={openingFloat}
                  onChange={e => setOpeningFloat(e.target.value)}
                  autoFocus
                  required
                />
                <div className="cash-preset-row">
                  {[50, 100, 150, 200, 300].map(val => (
                    <button
                      key={val}
                      type="button"
                      className={`cash-preset-btn ${Number(openingFloat) === val ? 'active' : ''}`}
                      onClick={() => setOpeningFloat(String(val))}
                    >
                      {val} €
                    </button>
                  ))}
                </div>
              </div>

              <div className="cash-field">
                <label>Notas de apertura (opcional)</label>
                <input
                  type="text"
                  className="cash-input"
                  value={openNotes}
                  onChange={e => setOpenNotes(e.target.value)}
                  placeholder="Ej: Cambio de monedas completo..."
                />
              </div>

              <button type="submit" className="cash-btn-primary" disabled={saving}>
                {saving ? <Loader2 size={17} className="cash-spin" /> : <LockOpen size={17} />}
                <span>Abrir Caja con {fmtEur(openingFloat)}</span>
              </button>
            </form>
          )}

          {/* TAB 2: MOVIMIENTOS DE CAJÓN */}
          {activeTab === 'movement' && openSession && (
            <div className="cash-section">
              <form className="cash-mov-form" onSubmit={handleMovSubmit}>
                <div className="cash-mov-type-grid">
                  <button
                    type="button"
                    className={`cash-mov-type-btn is-out ${movType === 'out' ? 'active' : ''}`}
                    onClick={() => setMovType('out')}
                  >
                    <ArrowUpCircle size={17} /> Salida / Retirada (-€)
                  </button>
                  <button
                    type="button"
                    className={`cash-mov-type-btn is-in ${movType === 'in' ? 'active' : ''}`}
                    onClick={() => setMovType('in')}
                  >
                    <ArrowDownCircle size={17} /> Entrada / Cambio (+€)
                  </button>
                </div>

                <div className="cash-mov-inputs">
                  <div className="cash-field">
                    <label>Importe (€)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      className="cash-input"
                      value={movAmount}
                      onChange={e => setMovAmount(e.target.value)}
                      placeholder="Ej: 15.00"
                      required
                    />
                  </div>
                  <div className="cash-field" style={{ flex: 2 }}>
                    <label>Concepto</label>
                    <input
                      type="text"
                      className="cash-input"
                      value={movConcept}
                      onChange={e => setMovConcept(e.target.value)}
                      placeholder={movType === 'out' ? 'Ej: Pago hielo, compra pan...' : 'Ej: Cambio extra de banco...'}
                      required
                    />
                  </div>
                </div>

                <button type="submit" className="cash-btn-primary" disabled={saving || !movAmount}>
                  {saving ? <Loader2 size={16} className="cash-spin" /> : <Plus size={16} />}
                  <span>Registrar Movimiento</span>
                </button>
              </form>

              <div className="cash-mov-list-wrap">
                <h4>Movimientos del turno actual ({(openSession.movements || []).length})</h4>
                {Array.isArray(openSession.movements) && openSession.movements.length > 0 ? (
                  <div className="cash-mov-list">
                    {openSession.movements.map(m => (
                      <div key={m.id} className="cash-mov-row">
                        <div>
                          <strong>{m.concept}</strong>
                          <span>{fmtDt(m.at)}</span>
                        </div>
                        <span className={`cash-mov-amt ${m.type === 'out' ? 'is-out' : 'is-in'}`}>
                          {m.type === 'out' ? '-' : '+'}{fmtEur(m.amount)}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="cash-empty">Sin entradas ni salidas manuales en este turno.</p>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: ARQUEO Y CIERRE Z */}
          {activeTab === 'close' && openSession && (
            <div className="cash-section">
              {loadingOrders ? (
                <div className="cash-loading"><Loader2 className="cash-spin" size={28} /></div>
              ) : (
                <>
                  <div className="cash-summary-grid">
                    <div className="cash-kpi">
                      <span>Fondo Inicial</span>
                      <strong>{fmtEur(openSession.opening_float)}</strong>
                    </div>
                    <div className="cash-kpi">
                      <span>Ventas Efectivo</span>
                      <strong>{fmtEur(liveMetrics.cash_sales)}</strong>
                    </div>
                    <div className="cash-kpi">
                      <span>Entradas / Salidas</span>
                      <strong>{fmtEur(liveMetrics.cash_in - liveMetrics.cash_out)}</strong>
                    </div>
                    <div className="cash-kpi is-highlight">
                      <span>Efectivo Esperado</span>
                      <strong>{fmtEur(liveMetrics.expected_cash)}</strong>
                    </div>
                  </div>

                  <div className="cash-channels-strip">
                    <span>Bizum: <strong>{fmtEur(liveMetrics.bizum_sales)}</strong></span>
                    <span>Tarjeta: <strong>{fmtEur(liveMetrics.card_sales)}</strong></span>
                    <span>Total Turno: <strong>{fmtEur(liveMetrics.total_sales)}</strong> ({liveMetrics.tickets_count} tickets)</span>
                  </div>

                  <div className="cash-count-box">
                    <div className="cash-count-head">
                      <label>Efectivo Contado Real en Cajón (€)</label>
                      <button
                        type="button"
                        className={`cash-calc-toggle ${showDenomCalc ? 'active' : ''}`}
                        onClick={() => setShowDenomCalc(prev => !prev)}
                      >
                        <Calculator size={14} />
                        <span>{showDenomCalc ? 'Ocultar billetes/monedas' : 'Calculadora billetes/monedas'}</span>
                      </button>
                    </div>

                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      className="cash-input-big"
                      value={countedCash}
                      onChange={e => setCountedCash(e.target.value)}
                    />

                    {showDenomCalc && (
                      <div className="cash-denom-grid">
                        {DENOMINATIONS.map(d => {
                          const qty = denomCounts[d.value] || 0;
                          return (
                            <div key={d.value} className={`cash-denom-card ${qty > 0 ? 'has-qty' : ''}`}>
                              <span className="cash-denom-label">{d.label}</span>
                              <div className="cash-denom-stepper">
                                <button type="button" onClick={() => updateDenom(d.value, qty - 1)}><Minus size={13} /></button>
                                <input
                                  type="number"
                                  min="0"
                                  value={qty}
                                  onChange={e => updateDenom(d.value, e.target.value)}
                                />
                                <button type="button" onClick={() => updateDenom(d.value, qty + 1)}><Plus size={13} /></button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <div className={`cash-discrepancy-bar ${Math.abs(discrepancy) < 0.01 ? 'is-ok' : discrepancy > 0 ? 'is-over' : 'is-short'}`}>
                      <span>Descuadre en Cajón</span>
                      <strong>
                        {Math.abs(discrepancy) < 0.01
                          ? '0,00 € · Caja Cuadrada'
                          : discrepancy > 0
                            ? `+${fmtEur(discrepancy)} · Sobrante`
                            : `${fmtEur(discrepancy)} · Faltante`}
                      </strong>
                    </div>
                  </div>

                  <div className="cash-field">
                    <label>Observaciones del cierre (opcional)</label>
                    <input
                      type="text"
                      className="cash-input"
                      value={closeNotes}
                      onChange={e => setCloseNotes(e.target.value)}
                      placeholder="Ej: Cuadre exacto, retirado exceso a caja fuerte..."
                    />
                  </div>

                  <div className="cash-close-actions">
                    <button
                      type="button"
                      className="cash-btn-secondary"
                      disabled={saving}
                      onClick={() => handleCloseSubmit(false)}
                    >
                      {saving ? <Loader2 size={16} className="cash-spin" /> : <Lock size={16} />}
                      <span>Cerrar Caja y Guardar Arqueo</span>
                    </button>
                    <button
                      type="button"
                      className="cash-btn-primary"
                      disabled={saving}
                      onClick={() => handleCloseSubmit(true)}
                    >
                      {saving ? <Loader2 size={16} className="cash-spin" /> : <Printer size={16} />}
                      <span>Cerrar e Imprimir Cierre Z (80mm)</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB 4: HISTORIAL DE ARQUEOS CERRADOS */}
          {activeTab === 'history' && (
            <div className="cash-section">
              {closedSessions.length > 0 ? (
                <div className="cash-history-list">
                  {closedSessions.map(s => {
                    const disc = Number(s.discrepancy || 0);
                    return (
                      <div key={s.id} className="cash-history-card">
                        <div className="cash-history-head">
                          <div>
                            <strong>Cierre {fmtDt(s.closed_at)}</strong>
                            <span>Apertura: {fmtDt(s.opened_at)} · {s.tickets_count || 0} tickets</span>
                          </div>
                          <button
                            type="button"
                            className="cash-reprint-btn"
                            onClick={() => printZClosureReport(s, { brandName })}
                          >
                            <Printer size={14} /> Reimprimir Z
                          </button>
                        </div>
                        <div className="cash-history-metrics">
                          <span>Total: <strong>{fmtEur(s.total_sales)}</strong></span>
                          <span>Efectivo: <strong>{fmtEur(s.cash_sales)}</strong></span>
                          <span>Bizum: <strong>{fmtEur(s.bizum_sales)}</strong></span>
                          <span>Tarjeta: <strong>{fmtEur(s.card_sales)}</strong></span>
                          <span>Contado: <strong>{fmtEur(s.counted_cash)}</strong></span>
                          <span className={`cash-disc-pill ${Math.abs(disc) < 0.01 ? 'is-ok' : disc > 0 ? 'is-over' : 'is-short'}`}>
                            {Math.abs(disc) < 0.01 ? 'Cuadrada' : `${disc > 0 ? '+' : ''}${fmtEur(disc)}`}
                          </span>
                        </div>
                        {s.notes && <p className="cash-history-note">{s.notes}</p>}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="cash-empty">Todavía no hay cierres de caja (Arqueos Z) registrados.</p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
