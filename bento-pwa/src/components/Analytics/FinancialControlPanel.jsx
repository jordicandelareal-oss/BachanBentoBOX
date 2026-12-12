import React, { useState, useEffect, useMemo } from 'react';
import { supabase } from '../../lib/supabaseClient';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  Target,
  TrendingUp,
  TrendingDown,
  Wallet,
  Sliders,
  ChevronDown,
  Save,
  RotateCcw,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  History,
  Settings,
  Calculator,
  Calendar,
  Flame,
  ShieldCheck,
} from 'lucide-react';
import { useFinancialControl } from '../../hooks/useFinancialControl';
import { useAppSettings } from '../../hooks/useAppSettings';
import {
  FINANCIAL_MODELS,
  DEMAND_SCENARIOS,
  computeFinancialDashboard,
  sumBreakdown,
} from '../../lib/financialModel';
import './FinancialControlPanel.css';

const fmtEur = (n) => `${Number(n || 0).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const fmtPct = (n) => `${Number(n || 0).toFixed(2).replace('.', ',')}%`;
const fmtSignedEur = (n) => {
  const num = Number(n || 0);
  const sign = num > 0 ? '+' : '';
  return `${sign}${fmtEur(num)}`;
};

const fmtDateTime = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('es-ES', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
};

export default function FinancialControlPanel({ orders = [], menuItems = [] }) {
  const navigate = useNavigate();
  const { businessConfig } = useAppSettings();
  const { settings, history, loading, saving, saveFinancialSettings } = useFinancialControl();

  // Modo Real vs Simulador ("¿Qué pasaría si...?")
  const [isSimulator, setIsSimulator] = useState(false);
  const [draft, setDraft] = useState(settings);
  const [changeNote, setChangeNote] = useState('');
  const [feedback, setFeedback] = useState(null);
  const [supplierInvoices, setSupplierInvoices] = useState([]);

  useEffect(() => {
    let active = true;
    supabase
      .from('supplier_invoices')
      .select('id, document_type, parent_invoice_id, base_amount, total_amount, issue_date')
      .then(({ data }) => {
        if (active && Array.isArray(data)) setSupplierInvoices(data);
      });
    return () => { active = false; };
  }, []);

  const invoicedPurchases = useMemo(() => {
    const startStr = metrics?.realPeriod?.startDate ? new Date(metrics.realPeriod.startDate).toISOString().slice(0, 10) : null;
    const endStr = metrics?.realPeriod?.endDate ? new Date(metrics.realPeriod.endDate).toISOString().slice(0, 10) : null;
    let baseSum = 0;
    let count = 0;
    for (const inv of supplierInvoices) {
      if (inv.document_type === 'albaran' && inv.parent_invoice_id) continue;
      const d = String(inv.issue_date || '');
      if (startStr && d < startStr) continue;
      if (endStr && d > endStr) continue;
      baseSum += Number(inv.base_amount || 0);
      count += 1;
    }
    return { baseSum, count };
  }, [supplierInvoices, metrics]);

  // Período de análisis TPV
  const [period, setPeriod] = useState('month'); // 'today' | 'month' | '30d' | 'custom'
  const [customStart, setCustomStart] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
  });
  const [customEnd, setCustomEnd] = useState(() => new Date().toISOString().slice(0, 10));

  // Secciones plegables
  const [showBreakdown, setShowBreakdown] = useState(false);
  const [showParams, setShowParams] = useState(true);
  const [showHistory, setShowHistory] = useState(false);

  // Sincronizar borrador con settings persistidos cuando no estamos simulando
  useEffect(() => {
    if (!isSimulator) {
      setDraft(settings);
    }
  }, [settings, isSimulator]);

  const effectiveSettings = isSimulator ? draft : draft;

  const seatingTerrace = Number(businessConfig?.seating_terrace ?? 12);
  const seatingInterior = Number(businessConfig?.seating_interior ?? 20);
  const taxRatePct = Number(businessConfig?.tpvTaxRatePct ?? 10);

  const metrics = useMemo(
    () =>
      computeFinancialDashboard({
        settings: effectiveSettings,
        orders,
        menuItems,
        taxRatePct,
        seatingTerrace,
        seatingInterior,
        period,
        customStart,
        customEnd,
      }),
    [effectiveSettings, orders, menuItems, taxRatePct, seatingTerrace, seatingInterior, period, customStart, customEnd]
  );

  const isDirty = useMemo(() => {
    const keys = [
      'active_model',
      'active_scenario',
      'monthly_fixed_costs',
      'owner_target_net_salary',
      'irpf_provision_pct',
      'operational_days_month',
      'target_avg_ticket',
      'target_food_cost_pct',
      'extra_packaging_pct',
      'card_fee_pct',
      'delivery_commission_pct',
      'target_delivery_mix_pct',
    ];
    return keys.some(k => String(draft?.[k]) !== String(settings?.[k])) ||
      JSON.stringify(draft?.fixed_costs_breakdown) !== JSON.stringify(settings?.fixed_costs_breakdown);
  }, [draft, settings]);

  const handleSelectModel = (modelId) => {
    const preset = FINANCIAL_MODELS[modelId];
    if (!preset) return;
    setDraft(prev => ({
      ...prev,
      active_model: modelId,
      monthly_fixed_costs: preset.monthly_fixed_costs,
      target_avg_ticket: preset.target_avg_ticket,
      target_food_cost_pct: preset.target_food_cost_pct,
      operational_days_month: preset.operational_days_month,
      fixed_costs_breakdown: preset.breakdown.map(b => ({ ...b })),
    }));
  };

  const handleSelectScenario = (scenarioId) => {
    setDraft(prev => ({ ...prev, active_scenario: scenarioId }));
  };

  const handleBreakdownAmountChange = (key, rawVal) => {
    const num = parseFloat(rawVal);
    setDraft(prev => {
      const nextList = (prev.fixed_costs_breakdown || []).map(item =>
        item.key === key ? { ...item, amount: Number.isFinite(num) ? num : 0 } : item
      );
      return {
        ...prev,
        fixed_costs_breakdown: nextList,
      };
    });
  };

  const handleApplyBreakdownSum = () => {
    const total = sumBreakdown(draft.fixed_costs_breakdown);
    setDraft(prev => ({ ...prev, monthly_fixed_costs: total }));
  };

  const handleDiscardChanges = () => {
    setDraft(settings);
    setChangeNote('');
    setIsSimulator(false);
    setFeedback(null);
  };

  const handlePersistModel = async () => {
    setFeedback(null);
    const res = await saveFinancialSettings(draft, changeNote);
    if (res.success) {
      setIsSimulator(false);
      setChangeNote('');
      setFeedback({
        type: 'success',
        message: 'Modelo financiero actualizado, registrado en el historial auditable y sincronizado con Google Sheets (Control_Financiero).',
      });
    } else {
      setFeedback({
        type: 'error',
        message: 'Error al guardar configuración financiera: ' + res.error,
      });
    }
  };

  if (loading) {
    return (
      <div className="fin-loading">
        <Loader2 className="fin-spin" size={34} />
        <p>Cargando cuadro de mando financiero...</p>
      </div>
    );
  }

  // Cálculo de posiciones para los velocímetros de doble hito (Operativo y Vital)
  const todayMaxScale = Math.max(metrics.breakEven.vitalDailyEq * 1.15, metrics.today.netSales, 1);
  const todayFillPct = Math.min(100, (metrics.today.netSales / todayMaxScale) * 100);
  const todayOpMarkerPct = Math.min(100, (metrics.breakEven.opDailyEq / todayMaxScale) * 100);
  const todayVitalMarkerPct = Math.min(100, (metrics.breakEven.vitalDailyEq / todayMaxScale) * 100);

  const paceMaxScale = Math.max(metrics.pace.paceTargetVital * 1.15, metrics.pace.monthNetSales, 1);
  const paceFillPct = Math.min(100, (metrics.pace.monthNetSales / paceMaxScale) * 100);
  const paceOpMarkerPct = Math.min(100, (metrics.pace.paceTargetOp / paceMaxScale) * 100);
  const paceVitalMarkerPct = Math.min(100, (metrics.pace.paceTargetVital / paceMaxScale) * 100);

  const breakdownTotal = sumBreakdown(draft.fixed_costs_breakdown);

  return (
    <div className="fin-root">
      {/* ═══ 1. BARRA SUPERIOR: MODELO ACTIVO, ESCENARIO Y SIMULADOR ═══ */}
      <section className={`fin-topbar-card ${isSimulator ? 'is-sim-active' : ''}`}>
        <div className="fin-topbar-row">
          <div>
            <div className="fin-mode-badges">
              <span className={`fin-mode-pill ${isSimulator ? 'is-sim' : 'is-live'}`}>
                {isSimulator ? <Sparkles size={13} /> : <Activity size={13} />}
                {isSimulator ? 'MODO SIMULADOR (¿Qué pasaría si...?)' : 'CONTROL VIGENTE EN TIEMPO REAL'}
              </span>
              <span className="fin-seats-pill">
                Aforo: {metrics.totalSeats} pl. ({seatingTerrace}T + {seatingInterior}I)
              </span>
            </div>
            <h2 className="fin-title">Control Financiero · BaChan c/ De Perú</h2>
            <p className="fin-subtitle">{metrics.modelMeta.schedule}</p>
          </div>

          <div className="fin-mode-switch-group">
            <button
              type="button"
              className={`fin-switch-btn ${!isSimulator ? 'active' : ''}`}
              onClick={() => {
                setIsSimulator(false);
                setDraft(settings);
              }}
            >
              Modo Real
            </button>
            <button
              type="button"
              className={`fin-switch-btn is-sim-btn ${isSimulator ? 'active' : ''}`}
              onClick={() => setIsSimulator(true)}
            >
              <Sparkles size={14} /> Simulador
            </button>
          </div>
        </div>

        {/* Selectores M1/M2/M3 + Escenarios + Período TPV */}
        <div className="fin-controls-grid">
          <div className="fin-control-block">
            <label>Modelo Operativo</label>
            <div className="fin-segmented">
              {Object.values(FINANCIAL_MODELS).map(m => (
                <button
                  key={m.id}
                  type="button"
                  className={`fin-seg-btn ${draft.active_model === m.id ? 'active' : ''}`}
                  onClick={() => handleSelectModel(m.id)}
                >
                  <strong>{m.id}</strong>
                  <span>{m.shiftsPerWeek}t/sem</span>
                </button>
              ))}
            </div>
          </div>

          <div className="fin-control-block">
            <label>Escenario de Demanda ({metrics.scenario.terraceOccPct}%T / {metrics.scenario.interiorOccPct}%I · {metrics.scenario.rotation}x)</label>
            <div className="fin-segmented">
              {Object.values(DEMAND_SCENARIOS).map(sc => (
                <button
                  key={sc.id}
                  type="button"
                  className={`fin-seg-btn ${draft.active_scenario === sc.id ? 'active' : ''}`}
                  onClick={() => handleSelectScenario(sc.id)}
                >
                  <strong>{sc.label}</strong>
                </button>
              ))}
            </div>
          </div>

          <div className="fin-control-block">
            <label>Período Real TPV (IVA {taxRatePct}% descontado)</label>
            <div className="fin-segmented">
              {[
                { id: 'today', label: 'Hoy' },
                { id: 'month', label: 'Mes actual' },
                { id: '30d', label: '30 días' },
                { id: 'custom', label: 'Rango' },
              ].map(p => (
                <button
                  key={p.id}
                  type="button"
                  className={`fin-seg-btn ${period === p.id ? 'active' : ''}`}
                  onClick={() => setPeriod(p.id)}
                >
                  <strong>{p.label}</strong>
                </button>
              ))}
            </div>
          </div>
        </div>

        {period === 'custom' && (
          <div className="fin-custom-dates">
            <Calendar size={15} />
            <input type="date" value={customStart} onChange={e => setCustomStart(e.target.value)} />
            <span>hasta</span>
            <input type="date" value={customEnd} onChange={e => setCustomEnd(e.target.value)} />
          </div>
        )}

        {/* Banner de cambios pendientes / Simulación */}
        {(isSimulator || isDirty) && (
          <div className="fin-sim-action-bar">
            <div className="fin-sim-action-text">
              <Flame size={17} />
              <span>
                {isSimulator
                  ? 'Estás simulando escenarios sin modificar la base de datos. Pulsa Aplicar para fijarlo como Modelo Activo.'
                  : 'Hay cambios en los parámetros del modelo pendientes de guardar.'}
              </span>
            </div>
            <div className="fin-sim-action-btns">
              <button type="button" className="fin-btn-ghost" onClick={handleDiscardChanges}>
                <RotateCcw size={14} /> Descartar
              </button>
              <button
                type="button"
                className="fin-btn-apply"
                disabled={saving}
                onClick={handlePersistModel}
              >
                {saving ? <Loader2 size={15} className="fin-spin" /> : <Save size={15} />}
                <span>Aplicar como Modelo Activo</span>
              </button>
            </div>
          </div>
        )}

        {feedback && (
          <div className={`fin-feedback ${feedback.type === 'error' ? 'is-error' : 'is-success'}`}>
            {feedback.type === 'error' ? <AlertTriangle size={17} /> : <CheckCircle2 size={17} />}
            <span>{feedback.message}</span>
          </div>
        )}
      </section>

      {/* ═══ 2. VELOCÍMETROS DE PUNTO DE EQUILIBRIO (HOY Y PACE MES) ═══ */}
      <section className="fin-gauges-grid">
        {/* Velocímetro A: Hoy */}
        <div className="fin-card">
          <div className="fin-card-head">
            <div>
              <span className="fin-eyebrow">VELOCÍMETRO DIARIO (HOY)</span>
              <h3>Ventas Netas Hoy vs. Punto de Equilibrio</h3>
            </div>
            <strong className="fin-big-figure">{fmtEur(metrics.today.netSales)}</strong>
          </div>

          <div className="fin-gauge-bar-wrap">
            <div className="fin-gauge-track">
              <div
                className={`fin-gauge-fill ${
                  metrics.today.netSales >= metrics.breakEven.vitalDailyEq
                    ? 'is-vital'
                    : metrics.today.netSales >= metrics.breakEven.opDailyEq
                      ? 'is-op'
                      : 'is-below'
                }`}
                style={{ width: `${todayFillPct}%` }}
              />
              <div className="fin-gauge-marker is-op" style={{ left: `${todayOpMarkerPct}%` }} title={`Equilibrio Operativo: ${fmtEur(metrics.breakEven.opDailyEq)}`} />
              <div className="fin-gauge-marker is-vital" style={{ left: `${todayVitalMarkerPct}%` }} title={`Equilibrio Vital: ${fmtEur(metrics.breakEven.vitalDailyEq)}`} />
            </div>
          </div>

          <div className="fin-milestones-row">
            <div className="fin-milestone">
              <span className="fin-dot is-op" />
              <div>
                <small>Operativo (0 €)</small>
                <strong>{fmtEur(metrics.breakEven.opDailyEq)} /día</strong>
                <em>{metrics.breakEven.opDailyMenusReal.toFixed(1)} tickets reales ({metrics.breakEven.opDailyMenusTarget.toFixed(1)} a obj.)</em>
              </div>
            </div>
            <div className="fin-milestone">
              <span className="fin-dot is-vital" />
              <div>
                <small>Vital (+{Number(draft.owner_target_net_salary || 0).toFixed(0)} € Ako)</small>
                <strong>{fmtEur(metrics.breakEven.vitalDailyEq)} /día</strong>
                <em>{metrics.breakEven.vitalDailyMenusReal.toFixed(1)} tickets reales ({metrics.breakEven.vitalDailyMenusTarget.toFixed(1)} a obj.)</em>
              </div>
            </div>
          </div>

          <div className="fin-gauge-foot">
            <span>Hoy: <strong>{metrics.today.orderCount}</strong> tickets</span>
            <span>Operativo: <strong>{metrics.today.opPct.toFixed(0)}%</strong> · Vital: <strong>{metrics.today.vitalPct.toFixed(0)}%</strong></span>
          </div>
        </div>

        {/* Velocímetro B: Ritmo (Pace) Acumulado del Mes */}
        <div className="fin-card">
          <div className="fin-card-head">
            <div>
              <span className="fin-eyebrow">RITMO DEL MES (PACE · DÍA {metrics.pace.elapsedOpDays} DE {metrics.pace.opDays} OP.)</span>
              <h3>Acumulado del Mes vs. Meta a Fecha de Hoy</h3>
            </div>
            <strong className="fin-big-figure">{fmtEur(metrics.pace.monthNetSales)}</strong>
          </div>

          <div className="fin-gauge-bar-wrap">
            <div className="fin-gauge-track">
              <div
                className={`fin-gauge-fill ${
                  metrics.pace.monthNetSales >= metrics.pace.paceTargetVital
                    ? 'is-vital'
                    : metrics.pace.monthNetSales >= metrics.pace.paceTargetOp
                      ? 'is-op'
                      : 'is-below'
                }`}
                style={{ width: `${paceFillPct}%` }}
              />
              <div className="fin-gauge-marker is-op" style={{ left: `${paceOpMarkerPct}%` }} />
              <div className="fin-gauge-marker is-vital" style={{ left: `${paceVitalMarkerPct}%` }} />
            </div>
          </div>

          <div className="fin-milestones-row">
            <div className="fin-milestone">
              <span className="fin-dot is-op" />
              <div>
                <small>Meta Op. Acumulada</small>
                <strong>{fmtEur(metrics.pace.paceTargetOp)}</strong>
                <em className={metrics.pace.paceDiffOp >= 0 ? 'is-pos' : 'is-neg'}>
                  {fmtSignedEur(metrics.pace.paceDiffOp)} ({metrics.pace.paceOpPct.toFixed(0)}%)
                </em>
              </div>
            </div>
            <div className="fin-milestone">
              <span className="fin-dot is-vital" />
              <div>
                <small>Meta Vital Acumulada</small>
                <strong>{fmtEur(metrics.pace.paceTargetVital)}</strong>
                <em className={metrics.pace.paceDiffVital >= 0 ? 'is-pos' : 'is-neg'}>
                  {fmtSignedEur(metrics.pace.paceDiffVital)} ({metrics.pace.paceVitalPct.toFixed(0)}%)
                </em>
              </div>
            </div>
          </div>

          <div className="fin-gauge-foot">
            <span>Mensual completo: Op. <strong>{fmtEur(metrics.breakEven.opMonthlyEq)}</strong></span>
            <span>Vital: <strong>{fmtEur(metrics.breakEven.vitalMonthlyEq)}</strong></span>
          </div>
        </div>
      </section>

      {/* ═══ 3. TARJETAS COMPARATIVAS REALIDAD VS. OBJETIVO ═══ */}
      <section className="fin-kpis-grid">
        <div className="fin-kpi-card">
          <span className="fin-kpi-label">Facturación Neta (Sin IVA)</span>
          <strong className="fin-kpi-value">{fmtEur(metrics.realPeriod.netSales)}</strong>
          <span className="fin-kpi-sub">
            Bruto TPV: {fmtEur(metrics.realPeriod.grossSales)} · {metrics.realPeriod.orderCount} tickets
          </span>
          <span className="fin-kpi-ref">
            Proyección {metrics.scenario.label}: {fmtEur(metrics.projection.scenarioMonthlySales)}/mes
          </span>
        </div>

        <div className="fin-kpi-card">
          <span className="fin-kpi-label">Ticket Medio Real vs. Objetivo</span>
          <strong className={`fin-kpi-value ${metrics.realPeriod.realAvgTicket >= Number(draft.target_avg_ticket) ? 'is-ok' : metrics.realPeriod.orderCount > 0 ? 'is-warn' : ''}`}>
            {metrics.realPeriod.orderCount > 0 ? fmtEur(metrics.realPeriod.realAvgTicket) : '—'}
          </strong>
          <span className="fin-kpi-sub">
            Objetivo modelo ({draft.active_model}): {fmtEur(draft.target_avg_ticket)}
          </span>
          <span className="fin-kpi-ref">
            Canales: {metrics.realPeriod.localOrders} Local · {metrics.realPeriod.takeawayOrders} Take-Away · {metrics.realPeriod.deliveryOrders} Delivery
          </span>
        </div>

        <div className="fin-kpi-card">
          <span className="fin-kpi-label">Food Cost Real vs. Teórico</span>
          <strong className={`fin-kpi-value ${metrics.realPeriod.orderCount === 0 ? '' : metrics.realPeriod.realFoodCostPct <= Number(draft.target_food_cost_pct) ? 'is-ok' : 'is-danger'}`}>
            {metrics.realPeriod.orderCount > 0 ? fmtPct(metrics.realPeriod.realFoodCostPct) : '—'}
          </strong>
          <span className="fin-kpi-sub">
            Coste escandallado: {fmtEur(metrics.realPeriod.foodCost)}
          </span>
          <span className="fin-kpi-sub">
            Compras facturadas (Base): {fmtEur(invoicedPurchases.baseSum)} ({invoicedPurchases.count} docs)
          </span>
          <span className="fin-kpi-ref">
            Objetivo teórico: {fmtPct(draft.target_food_cost_pct)}
          </span>
        </div>

        <div className="fin-kpi-card">
          <span className="fin-kpi-label">Margen Contribución Real vs. Obj.</span>
          <strong className={`fin-kpi-value ${metrics.realPeriod.orderCount === 0 ? '' : metrics.realPeriod.realContribMarginPct >= metrics.targetContribMarginPct ? 'is-ok' : 'is-warn'}`}>
            {metrics.realPeriod.orderCount > 0 ? fmtPct(metrics.realPeriod.realContribMarginPct) : fmtPct(metrics.targetContribMarginPct)}
          </strong>
          <span className="fin-kpi-sub">
            Comisiones reales: {fmtEur(metrics.realPeriod.totalCommissions)} ({fmtPct(metrics.realPeriod.realCommissionsPct)})
          </span>
          <span className="fin-kpi-ref">
            Margen teórico del modelo: {fmtPct(metrics.targetContribMarginPct)}
          </span>
        </div>

        <div className={`fin-kpi-card is-result ${metrics.result.netProfitAfterIrpf >= metrics.result.ownerSalaryForPeriod ? 'is-positive' : metrics.result.ebit >= 0 ? 'is-neutral' : 'is-negative'}`}>
          <span className="fin-kpi-label">Resultado Neto tras Provisión IRPF ({metrics.result.irpfPct}%)</span>
          <strong className="fin-kpi-value">{fmtSignedEur(metrics.result.netProfitAfterIrpf)}</strong>
          <span className="fin-kpi-sub">
            EBIT: {fmtSignedEur(metrics.result.ebit)} · IRPF est.: {fmtEur(metrics.result.irpfProvision)}
          </span>
          <span className="fin-kpi-ref">
            vs. Meta Ako ({fmtEur(metrics.result.ownerSalaryForPeriod)}): <strong>{fmtSignedEur(metrics.result.salaryCoverageGap)}</strong>
          </span>
        </div>
      </section>

      {/* ═══ 4. PANEL EDITABLE DE PARÁMETROS DEL MODELO ═══ */}
      <section className="fin-accordion-card">
        <div className="fin-accordion-header" onClick={() => setShowParams(prev => !prev)}>
          <button
            type="button"
            className="fin-accordion-trigger"
            aria-expanded={showParams}
            onClick={(e) => {
              e.stopPropagation();
              setShowParams(prev => !prev);
            }}
          >
            <span className="fin-acc-icon"><Sliders size={16} /></span>
            <span className="fin-acc-title">Parámetros Económicos del Modelo ({draft.active_model})</span>
            <span className="fin-acc-pill">Gastos Fijos: {fmtEur(draft.monthly_fixed_costs)}</span>
            <span className="fin-acc-pill">Sueldo Ako: {fmtEur(draft.owner_target_net_salary)}</span>
          </button>
          <span className={`fin-acc-chevron ${showParams ? 'is-open' : ''}`}>
            <ChevronDown size={17} />
          </span>
        </div>

        {showParams && (
          <div className="fin-accordion-body-open">
            {/* Gastos fijos directos + desplegable de desglose */}
            <div className="fin-fixed-costs-highlight">
              <div className="fin-field">
                <label>Gastos Fijos Mensuales Totales (€/mes)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  className="fin-input is-large"
                  value={draft.monthly_fixed_costs}
                  onChange={e => setDraft({ ...draft, monthly_fixed_costs: e.target.value })}
                />
              </div>

              <div className="fin-fixed-costs-right">
                <button
                  type="button"
                  className="fin-btn-outline"
                  onClick={() => setShowBreakdown(prev => !prev)}
                >
                  <Calculator size={15} />
                  <span>{showBreakdown ? 'Ocultar desglose de partidas' : 'Ver / ajustar desglose de partidas'}</span>
                </button>
                <button
                  type="button"
                  className="fin-btn-outline"
                  onClick={() => navigate('/settings')}
                >
                  <Settings size={15} />
                  <span>Aforo: {metrics.totalSeats} plazas (Editar en Ajustes)</span>
                </button>
              </div>
            </div>

            {showBreakdown && (
              <div className="fin-breakdown-panel">
                <div className="fin-breakdown-head">
                  <span>Desglose orientativo de partidas mensuales ({draft.active_model})</span>
                  <div className="fin-breakdown-sum-actions">
                    <span>Suma partidas: <strong>{fmtEur(breakdownTotal)}</strong></span>
                    <button
                      type="button"
                      className="fin-btn-mini"
                      onClick={handleApplyBreakdownSum}
                    >
                      Aplicar suma al total
                    </button>
                  </div>
                </div>
                <div className="fin-breakdown-grid">
                  {(draft.fixed_costs_breakdown || []).map(item => (
                    <label key={item.key} className="fin-breakdown-row">
                      <span>{item.label}</span>
                      <div className="fin-breakdown-input">
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={item.amount}
                          onChange={e => handleBreakdownAmountChange(item.key, e.target.value)}
                        />
                        <em>€</em>
                      </div>
                    </label>
                  ))}
                </div>
              </div>
            )}

            <div className="fin-params-grid">
              <div className="fin-field">
                <label>Sueldo Neto Objetivo Ako (€/mes)</label>
                <input
                  type="number"
                  step="10"
                  min="0"
                  className="fin-input"
                  value={draft.owner_target_net_salary}
                  onChange={e => setDraft({ ...draft, owner_target_net_salary: e.target.value })}
                />
              </div>

              <div className="fin-field">
                <label>Provisión IRPF Estimada (%)</label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  max="60"
                  className="fin-input"
                  value={draft.irpf_provision_pct}
                  onChange={e => setDraft({ ...draft, irpf_provision_pct: e.target.value })}
                />
              </div>

              <div className="fin-field">
                <label>Días Operativos / Mes</label>
                <input
                  type="number"
                  step="1"
                  min="1"
                  max="31"
                  className="fin-input"
                  value={draft.operational_days_month}
                  onChange={e => setDraft({ ...draft, operational_days_month: e.target.value })}
                />
              </div>

              <div className="fin-field">
                <label>Ticket Medio Objetivo (€)</label>
                <input
                  type="number"
                  step="0.05"
                  min="1"
                  className="fin-input"
                  value={draft.target_avg_ticket}
                  onChange={e => setDraft({ ...draft, target_avg_ticket: e.target.value })}
                />
              </div>

              <div className="fin-field">
                <label>Food Cost Objetivo (%)</label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="95"
                  className="fin-input"
                  value={draft.target_food_cost_pct}
                  onChange={e => setDraft({ ...draft, target_food_cost_pct: e.target.value })}
                />
              </div>

              <div className="fin-field">
                <label>Packaging Extra (% · 0% si ya va en receta)</label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="30"
                  className="fin-input"
                  value={draft.extra_packaging_pct}
                  onChange={e => setDraft({ ...draft, extra_packaging_pct: e.target.value })}
                />
              </div>

              <div className="fin-field">
                <label>Comisión TPV / Cobro Electrónico (%)</label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="15"
                  className="fin-input"
                  value={draft.card_fee_pct}
                  onChange={e => setDraft({ ...draft, card_fee_pct: e.target.value })}
                />
              </div>

              <div className="fin-field">
                <label>Comisión Plataforma Delivery (%)</label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  max="60"
                  className="fin-input"
                  value={draft.delivery_commission_pct}
                  onChange={e => setDraft({ ...draft, delivery_commission_pct: e.target.value })}
                />
              </div>

              <div className="fin-field">
                <label>% Mix Delivery Previsto (Teórico)</label>
                <input
                  type="number"
                  step="1"
                  min="0"
                  max="100"
                  className="fin-input"
                  value={draft.target_delivery_mix_pct}
                  onChange={e => setDraft({ ...draft, target_delivery_mix_pct: e.target.value })}
                />
              </div>
            </div>

            <div className="fin-save-row">
              <input
                type="text"
                className="fin-input fin-note-input"
                value={changeNote}
                onChange={e => setChangeNote(e.target.value)}
                placeholder="Nota opcional para el historial (ej: Ajuste alquiler c/ De Perú, revisión turnos...)"
              />
              <button
                type="button"
                className="fin-btn-apply"
                disabled={saving || (!isDirty && !isSimulator)}
                onClick={handlePersistModel}
              >
                {saving ? <Loader2 size={15} className="fin-spin" /> : <Save size={15} />}
                <span>Guardar Modelo Activo</span>
              </button>
            </div>
          </div>
        )}
      </section>

      {/* ═══ 5. BITÁCORA PLEGABLE: HISTORIAL DE CAMBIOS DEL MODELO ═══ */}
      <section className="fin-accordion-card">
        <div className="fin-accordion-header" onClick={() => setShowHistory(prev => !prev)}>
          <button
            type="button"
            className="fin-accordion-trigger"
            aria-expanded={showHistory}
            onClick={(e) => {
              e.stopPropagation();
              setShowHistory(prev => !prev);
            }}
          >
            <span className="fin-acc-icon is-hist"><History size={16} /></span>
            <span className="fin-acc-title">Historial de Cambios del Modelo Financiero</span>
            <span className="fin-acc-pill">{history.length} {history.length === 1 ? 'registro' : 'registros'}</span>
          </button>
          <span className={`fin-acc-chevron ${showHistory ? 'is-open' : ''}`}>
            <ChevronDown size={17} />
          </span>
        </div>

        {showHistory && (
          <div className="fin-accordion-body-open">
            {history.length > 0 ? (
              <div className="fin-history-list">
                {history.map(item => (
                  <div key={item.id} className="fin-history-item">
                    <div className="fin-history-top">
                      <span className="fin-history-date">
                        <ShieldCheck size={13} />
                        {fmtDateTime(item.changed_at)}
                      </span>
                      {Array.isArray(item.changed_fields) && item.changed_fields.length > 0 && (
                        <span className="fin-history-fields">
                          {item.changed_fields.length} {item.changed_fields.length === 1 ? 'parámetro' : 'parámetros'}
                        </span>
                      )}
                    </div>
                    <p className="fin-history-summary">{item.change_summary}</p>
                    {item.note && (
                      <span className="fin-history-note">Nota: {item.note}</span>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="fin-empty-note">Aún no se han registrado cambios en el modelo financiero.</p>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
