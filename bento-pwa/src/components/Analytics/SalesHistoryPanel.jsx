import React, { useState, useEffect, useMemo } from 'react';
import { useLanguage } from '../../i18n/LanguageContext';
import {
  Search,
  ChevronDown,
  Pencil,
  Printer,
  ChefHat,
  Ban,
  LockOpen,
  Lock,
  Banknote,
  History,
  ShoppingBag,
  Calendar,
  Download,
  Building2,
} from 'lucide-react';
import { supabase } from '../../lib/supabaseClient';
import { useAppSettings } from '../../hooks/useAppSettings';
import { useStaffSession } from '../../hooks/useStaffSession';
import { useCashRegister } from '../../hooks/useCashRegister';
import { printKitchenTicket, printCustomerReceipt } from '../../lib/thermalPrint';
import { downloadInvoicePdf } from '../../utils/invoicePdf';
import { getCustomers } from '../../lib/customerService';
import CashRegisterModal from '../POS/CashRegisterModal';
import FullInvoiceModal from '../POS/FullInvoiceModal';
import VoidOrderModal from './VoidOrderModal';
import './SalesHistoryPanel.css';

const fmtEur = (n) => `${Number(n || 0).toFixed(2).replace('.', ',')} €`;

const getDayKey = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'sin-fecha';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const formatDayHeading = (dayKey) => {
  if (!dayKey || dayKey === 'sin-fecha') return 'Sin fecha';
  const [y, m, d] = dayKey.split('-').map(Number);
  const dateObj = new Date(y, m - 1, d);
  const raw = dateObj.toLocaleDateString('es-ES', {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  return raw.charAt(0).toUpperCase() + raw.slice(1);
};

const classifyChannel = (tableId) => {
  const s = String(tableId || '').toLowerCase();
  if (s.includes('delivery') || s.includes('glovo') || s.includes('uber') || s.includes('just eat')) {
    return 'delivery';
  }
  if (s.includes('llevar') || s.includes('take') || s.includes('recogida')) {
    return 'takeaway';
  }
  return 'local';
};

const channelBadgeMeta = {
  local: { label: 'Local', cls: 'is-local' },
  takeaway: { label: 'Take-Away', cls: 'is-takeaway' },
  delivery: { label: 'Delivery', cls: 'is-delivery' },
};

const classifyPayment = (method) => {
  const m = String(method || '').toLowerCase();
  if (m === 'mixed' || m === 'mixto') return 'mixed';
  if (m === 'cash' || m === 'efectivo') return 'cash';
  if (m === 'bizum') return 'bizum';
  if (m === 'card' || m === 'tarjeta') return 'card';
  return 'other';
};

const paymentBadgeMeta = {
  cash: { label: 'Efectivo', cls: 'is-cash' },
  bizum: { label: 'Bizum', cls: 'is-bizum' },
  card: { label: 'Tarjeta', cls: 'is-card' },
  mixed: { label: 'Mixto', cls: 'is-other' },
  other: { label: 'Otro', cls: 'is-other' },
};

function getOrderPaymentSplits(order) {
  const list = Array.isArray(order?.payments_summary) && order.payments_summary.length > 0
    ? order.payments_summary
    : null;
  let cash = 0;
  let bizum = 0;
  let card = 0;
  if (list) {
    for (const p of list) {
      const a = Number(p?.amount || 0);
      if (a <= 0) continue;
      const pm = classifyPayment(p?.method);
      if (pm === 'cash') cash += a;
      else if (pm === 'bizum') bizum += a;
      else card += a;
    }
  } else {
    const a = Number(order?.total || 0);
    const pm = classifyPayment(order?.payment_method);
    if (pm === 'cash') cash += a;
    else if (pm === 'bizum') bizum += a;
    else card += a;
  }
  return { cash, bizum, card };
}

export default function SalesHistoryPanel({ orders = [], onEditOrder, onRefreshOrders }) {
  const { t, isJa } = useLanguage();
  const { businessConfig } = useAppSettings();
  const { activeStaff, permissions } = useStaffSession();
  const canVoidOrders = Boolean(permissions?.can_void_orders);
  const canManageCash = Boolean(permissions?.can_manage_cash_register);
  const brandName = businessConfig?.brandName || 'BaChan';
  const taxRatePct = Number(businessConfig?.tpvTaxRatePct ?? 10);

  const {
    openSession,
    closedSessions,
    saving: cashSaving,
    startSession,
    registerMovement,
    closeCurrentSession,
  } = useCashRegister();

  const [cashModal, setCashModal] = useState({ open: false, tab: 'close' });
  const [confirmVoidOrder, setConfirmVoidOrder] = useState(null);
  const [convertInvoiceOrder, setConvertInvoiceOrder] = useState(null);
  const [customersCache, setCustomersCache] = useState([]);

  const handleOpenConvertInvoice = async (order) => {
    setConvertInvoiceOrder(order);
    if (customersCache.length === 0) {
      try {
        const res = await getCustomers();
        if (res?.data) setCustomersCache(res.data);
      } catch {
        // ignore
      }
    }
  };

  // Filtros
  const [searchQuery, setSearchQuery] = useState('');
  const [paymentFilter, setPaymentFilter] = useState('all'); // 'all' | 'cash' | 'bizum' | 'card'
  const [channelFilter, setChannelFilter] = useState('all'); // 'all' | 'local' | 'takeaway' | 'delivery'
  const [staffFilter, setStaffFilter] = useState('all');
  const [periodFilter, setPeriodFilter] = useState('all'); // 'today' | 'yesterday' | '7d' | 'month' | 'all' | 'custom'
  const [customStart, setCustomStart] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
  });
  const [customEnd, setCustomEnd] = useState(() => new Date().toISOString().slice(0, 10));

  // Días expandidos (por defecto solo hoy o la última jornada con ventas)
  const [expandedDays, setExpandedDays] = useState({});

  const validOrders = useMemo(
    () => orders.filter(o => ['completed', 'paid', 'delivered', 'finalizado'].includes(o.status)),
    [orders]
  );

  const filteredOrders = useMemo(() => {
    const now = new Date();
    const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startYesterday = new Date(startToday.getTime() - 24 * 60 * 60 * 1000);
    const start7d = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const startMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const q = searchQuery.trim().toLowerCase();

    return validOrders.filter(o => {
      const dt = new Date(o.sold_at || o.created_at);
      if (Number.isNaN(dt.getTime())) return false;

      if (periodFilter === 'today' && dt < startToday) return false;
      if (periodFilter === 'yesterday' && (dt < startYesterday || dt >= startToday)) return false;
      if (periodFilter === '7d' && dt < start7d) return false;
      if (periodFilter === 'month' && dt < startMonth) return false;
      if (periodFilter === 'custom' && customStart && customEnd) {
        const s = new Date(`${customStart}T00:00:00`);
        const e = new Date(`${customEnd}T23:59:59`);
        if (dt < s || dt > e) return false;
      }

      if (paymentFilter !== 'all') {
        if (paymentFilter === 'mixed') {
          if (classifyPayment(o.payment_method) !== 'mixed') return false;
        } else {
          const splits = getOrderPaymentSplits(o);
          if (paymentFilter === 'cash' && splits.cash <= 0) return false;
          if (paymentFilter === 'bizum' && splits.bizum <= 0) return false;
          if (paymentFilter === 'card' && splits.card <= 0) return false;
        }
      }

      if (channelFilter !== 'all' && classifyChannel(o.table_id) !== channelFilter) {
        return false;
      }

      if (staffFilter !== 'all') {
        const orderStaffKey = o.staff_name || '__unassigned__';
        if (orderStaffKey !== staffFilter) return false;
      }

      if (q) {
        const ticketStr = String(o.ticket_number || '').toLowerCase();
        const customerStr = String(o.customer_name || '').toLowerCase();
        const staffStr = String(o.staff_name || '').toLowerCase();
        const dishesStr = (Array.isArray(o.items) ? o.items : [])
          .map(i => String(i.name || '').toLowerCase())
          .join(' ');
        if (!ticketStr.includes(q) && !customerStr.includes(q) && !staffStr.includes(q) && !dishesStr.includes(q)) {
          return false;
        }
      }

      return true;
    });
  }, [validOrders, periodFilter, customStart, customEnd, paymentFilter, channelFilter, staffFilter, searchQuery]);

  // Lista única de operarios presentes en las ventas y rendimiento del equipo
  const staffOptions = useMemo(() => {
    const names = new Set();
    let hasUnassigned = false;
    for (const o of validOrders) {
      if (o.staff_name) names.add(o.staff_name);
      else hasUnassigned = true;
    }
    return {
      names: Array.from(names).sort((a, b) => a.localeCompare(b, 'es')),
      hasUnassigned,
    };
  }, [validOrders]);

  const teamBreakdown = useMemo(() => {
    const map = new Map();
    for (const o of filteredOrders) {
      const key = o.staff_name || 'Sin asignar';
      const cur = map.get(key) || { name: key, tickets: 0, total: 0 };
      cur.tickets += 1;
      cur.total += Number(o.total || 0);
      map.set(key, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [filteredOrders]);

  // Agrupación cronológica por jornada (YYYY-MM-DD)
  const dayGroups = useMemo(() => {
    const map = new Map();
    for (const o of filteredOrders) {
      const key = getDayKey(o.sold_at || o.created_at);
      let group = map.get(key);
      if (!group) {
        group = {
          dayKey: key,
          label: formatDayHeading(key),
          orders: [],
          total: 0,
          cash: 0,
          bizum: 0,
          card: 0,
          discounts: 0,
        };
        map.set(key, group);
      }
      group.orders.push(o);
      const amt = Number(o.total || 0);
      group.total += amt;
      group.discounts += Number(o.discount_amount || 0);
      const splits = getOrderPaymentSplits(o);
      group.cash += splits.cash;
      group.bizum += splits.bizum;
      group.card += splits.card;
    }

    return Array.from(map.values()).sort((a, b) => b.dayKey.localeCompare(a.dayKey));
  }, [filteredOrders]);

  // Expandir automáticamente hoy o la última jornada con ventas; anteriores contraídas
  useEffect(() => {
    if (dayGroups.length === 0) return;
    const todayKey = getDayKey(new Date().toISOString());
    const hasToday = dayGroups.some(g => g.dayKey === todayKey);
    const defaultOpenKey = hasToday ? todayKey : dayGroups[0].dayKey;
    setExpandedDays({ [defaultOpenKey]: true });
  }, [dayGroups.length, periodFilter, paymentFilter, channelFilter]);

  const toggleDay = (dayKey) => {
    setExpandedDays(prev => ({ ...prev, [dayKey]: !prev[dayKey] }));
  };

  // Resumen del filtro activo
  const summary = useMemo(() => {
    let total = 0;
    let cash = 0;
    let bizum = 0;
    let card = 0;
    let discounts = 0;
    for (const o of filteredOrders) {
      const amt = Number(o.total || 0);
      total += amt;
      discounts += Number(o.discount_amount || 0);
      const splits = getOrderPaymentSplits(o);
      cash += splits.cash;
      bizum += splits.bizum;
      card += splits.card;
    }
    const count = filteredOrders.length;
    return {
      total,
      cash,
      bizum,
      card,
      discounts,
      count,
      avgTicket: count > 0 ? total / count : 0,
    };
  }, [filteredOrders]);

  const isOrderInClosedSession = (order) => {
    if (!order || !Array.isArray(closedSessions) || closedSessions.length === 0) return false;
    if (order.cash_session_id && closedSessions.some((s) => s.id === order.cash_session_id)) {
      return true;
    }
    const ts = new Date(order.sold_at || order.created_at).getTime();
    if (Number.isNaN(ts)) return false;
    return closedSessions.some((s) => {
      const a = new Date(s.opened_at).getTime();
      const b = s.closed_at ? new Date(s.closed_at).getTime() : 0;
      return ts >= a && ts <= b;
    });
  };

  return (
    <div className="sales-history-root">
      {/* Barra de Estado de Caja (Apertura / Arqueo Z / Movimientos) */}
      <div className={`sales-cash-banner ${openSession ? 'is-open' : 'is-closed'}`}>
        <div className="sales-cash-info">
          <span className={`sales-cash-dot ${openSession ? 'is-open' : 'is-closed'}`} />
          <div>
            <strong>
              {openSession
                ? `Caja Abierta · Fondo inicial ${fmtEur(openSession.opening_float)}`
                : 'Caja Cerrada'}
            </strong>
            <span>
              {openSession
                ? `Abierta el ${new Date(openSession.opened_at).toLocaleString('es-ES', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`
                : 'Abre caja al iniciar el turno para registrar el fondo y cuadrar el Cierre Z'}
            </span>
          </div>
        </div>

        <div className="sales-cash-actions">
          {canManageCash && (
            openSession ? (
              <>
                <button
                  type="button"
                  className="sales-cash-btn is-outline"
                  onClick={() => setCashModal({ open: true, tab: 'movement' })}
                >
                  <Banknote size={15} /> Movimientos
                </button>
                <button
                  type="button"
                  className="sales-cash-btn is-primary"
                  onClick={() => setCashModal({ open: true, tab: 'close' })}
                >
                  <Lock size={15} /> Arqueo / Cierre Z
                </button>
              </>
            ) : (
              <button
                type="button"
                className="sales-cash-btn is-open-cta"
                onClick={() => setCashModal({ open: true, tab: 'open' })}
              >
                <LockOpen size={15} /> Abrir Caja
              </button>
            )
          )}
          <button
            type="button"
            className="sales-cash-btn is-outline"
            onClick={() => setCashModal({ open: true, tab: 'history' })}
          >
            <History size={15} /> Arqueos ({closedSessions.length})
          </button>
        </div>
      </div>

      {/* Barra de Búsqueda y Filtros Rápidos */}
      <div className="sales-filters-card">
        <div className="sales-filters-top">
          <div className="sales-search-box">
            <Search size={16} />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Buscar por cliente, #ticket o plato vendido..."
            />
          </div>

          <div className="sales-filter-group">
            {[
              { id: 'today', label: t('analytics.periodToday') },
              { id: 'yesterday', label: t('analytics.periodYesterday') },
              { id: '7d', label: t('analytics.period7d') },
              { id: 'month', label: t('analytics.periodMonth') },
              { id: 'all', label: t('analytics.periodAll') },
              { id: 'custom', label: t('analytics.periodCustom') },
            ].map(p => (
              <button
                key={p.id}
                type="button"
                className={`sales-pill-btn ${periodFilter === p.id ? 'active' : ''}`}
                onClick={() => setPeriodFilter(p.id)}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        {periodFilter === 'custom' && (
          <div className="sales-custom-range">
            <Calendar size={14} />
            <input type="date" value={customStart} onChange={e => setCustomStart(e.target.value)} />
            <span>{isJa ? '〜' : 'a'}</span>
            <input type="date" value={customEnd} onChange={e => setCustomEnd(e.target.value)} />
          </div>
        )}

        <div className="sales-filters-sub">
          <div className="sales-filter-group">
            <span className="sales-filter-label">{isJa ? '支払:' : 'Pago:'}</span>
            {[
              { id: 'all', label: t('common.all') },
              { id: 'cash', label: t('pos.cash') },
              { id: 'bizum', label: t('pos.bizum') },
              { id: 'card', label: t('pos.card') },
              { id: 'mixed', label: t('pos.mixed') },
            ].map(m => (
              <button
                key={m.id}
                type="button"
                className={`sales-pill-btn is-sm ${paymentFilter === m.id ? 'active' : ''}`}
                onClick={() => setPaymentFilter(m.id)}
              >
                {m.label}
              </button>
            ))}
          </div>

          <div className="sales-filter-group">
            <span className="sales-filter-label">{isJa ? '区分:' : 'Canal:'}</span>
            {[
              { id: 'all', label: t('common.all') },
              { id: 'local', label: t('pos.channelLocal') },
              { id: 'takeaway', label: t('pos.channelTakeaway') },
              { id: 'delivery', label: t('pos.channelDelivery') },
            ].map(c => (
              <button
                key={c.id}
                type="button"
                className={`sales-pill-btn is-sm ${channelFilter === c.id ? 'active' : ''}`}
                onClick={() => setChannelFilter(c.id)}
              >
                {c.label}
              </button>
            ))}
          </div>

          {(staffOptions.names.length > 0 || staffOptions.hasUnassigned) && (
            <div className="sales-filter-group">
              <span className="sales-filter-label">Operario:</span>
              <select
                value={staffFilter}
                onChange={(e) => setStaffFilter(e.target.value)}
                style={{
                  padding: '5px 10px',
                  borderRadius: '10px',
                  border: '1px solid #cbd5e1',
                  background: '#ffffff',
                  fontSize: '0.8rem',
                  fontWeight: 700,
                  color: '#0c1c2e',
                }}
              >
                <option value="all">Todos los operarios</option>
                {staffOptions.names.map((name) => (
                  <option key={name} value={name}>{name}</option>
                ))}
                {staffOptions.hasUnassigned && (
                  <option value="__unassigned__">Sin operario registrado</option>
                )}
              </select>
            </div>
          )}
        </div>

        {/* Desglose de ventas por operario (analítica de equipo) */}
        {teamBreakdown.length > 0 && teamBreakdown.some((t) => t.name !== 'Sin asignar') && (
          <div style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '8px',
            marginTop: '10px',
            paddingTop: '10px',
            borderTop: '1px dashed #e2e8f0',
            alignItems: 'center',
          }}>
            <span style={{ fontSize: '0.74rem', fontWeight: 800, color: '#64748b', textTransform: 'uppercase' }}>
              Equipo:
            </span>
            {teamBreakdown.map((t) => (
              <span
                key={t.name}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '4px 10px',
                  borderRadius: '999px',
                  background: '#f1f5f9',
                  border: '1px solid #e2e8f0',
                  fontSize: '0.76rem',
                  fontWeight: 700,
                  color: '#0f172a',
                }}
              >
                <span>{t.name}</span>
                <strong style={{ color: '#0c1c2e' }}>{fmtEur(t.total)}</strong>
                <span style={{ color: '#64748b' }}>({t.tickets})</span>
              </span>
            ))}
          </div>
        )}

        {/* Barra de resumen del filtro activo */}
        <div className="sales-summary-strip">
          <div className="sales-summary-metric is-main">
            <span>Total Cobrado ({summary.count} tickets)</span>
            <strong>{fmtEur(summary.total)}</strong>
          </div>
          <div className="sales-summary-metric">
            <span>Efectivo</span>
            <strong className="is-cash">{fmtEur(summary.cash)}</strong>
          </div>
          <div className="sales-summary-metric">
            <span>Bizum</span>
            <strong className="is-bizum">{fmtEur(summary.bizum)}</strong>
          </div>
          <div className="sales-summary-metric">
            <span>Tarjeta</span>
            <strong className="is-card">{fmtEur(summary.card)}</strong>
          </div>
          <div className="sales-summary-metric">
            <span>Descuentos</span>
            <strong>{fmtEur(summary.discounts)}</strong>
          </div>
          <div className="sales-summary-metric">
            <span>Ticket Medio</span>
            <strong>{fmtEur(summary.avgTicket)}</strong>
          </div>
        </div>
      </div>

      {/* Listado Vertical Único Agrupado por Jornada (SIN zigzag) */}
      {dayGroups.length > 0 ? (
        <div className="sales-days-stack">
          {dayGroups.map(group => {
            const isOpen = !!expandedDays[group.dayKey];
            return (
              <section key={group.dayKey} className="sales-day-card">
                <div
                  className="sales-day-header"
                  onClick={() => toggleDay(group.dayKey)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={e => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      toggleDay(group.dayKey);
                    }
                  }}
                >
                  <div className="sales-day-left">
                    <span className="sales-day-title">{group.label}</span>
                    <span className="sales-day-count">{group.orders.length} {group.orders.length === 1 ? 'ticket' : 'tickets'}</span>
                  </div>

                  <div className="sales-day-right">
                    <div className="sales-day-pills">
                      {group.cash > 0 && <span className="sales-pay-pill is-cash">Efectivo: {fmtEur(group.cash)}</span>}
                      {group.bizum > 0 && <span className="sales-pay-pill is-bizum">Bizum: {fmtEur(group.bizum)}</span>}
                      {group.card > 0 && <span className="sales-pay-pill is-card">Tarjeta: {fmtEur(group.card)}</span>}
                    </div>
                    <strong className="sales-day-total">{fmtEur(group.total)}</strong>
                    <span className={`sales-day-chevron ${isOpen ? 'is-open' : ''}`}>
                      <ChevronDown size={17} />
                    </span>
                  </div>
                </div>

                {isOpen && (
                  <div className="sales-day-rows">
                    {group.orders.map(order => {
                      const dt = new Date(order.sold_at || order.created_at);
                      const timeStr = Number.isNaN(dt.getTime())
                        ? '--:--'
                        : dt.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
                      const ticketShort = order.ticket_number
                        ? String(order.ticket_number)
                        : `#${String(order.id || '').slice(-4)}`;
                      const isFullInvoice = order.invoice_type === 'full' || String(order.ticket_number || '').startsWith('FC-');
                      const chMeta = channelBadgeMeta[classifyChannel(order.table_id)];
                      const pmMeta = paymentBadgeMeta[classifyPayment(order.payment_method)];
                      const splits = getOrderPaymentSplits(order);
                      const isClosedShift = isOrderInClosedSession(order);
                      const mixedHint =
                        classifyPayment(order.payment_method) === 'mixed'
                          ? [
                              splits.cash > 0 ? `Ef ${fmtEur(splits.cash)}` : null,
                              splits.card > 0 ? `Tarj ${fmtEur(splits.card)}` : null,
                              splits.bizum > 0 ? `Biz ${fmtEur(splits.bizum)}` : null,
                            ]
                              .filter(Boolean)
                              .join(' + ')
                          : '';
                      const discount = Number(order.discount_amount || 0);
                      const itemsSummary = (Array.isArray(order.items) ? order.items : [])
                        .map(it => `${Number(it.quantity || 1)}× ${it.name || 'Plato'}`)
                        .join(', ');

                      return (
                        <div key={order.id} className="sales-ticket-row">
                          <div className="sales-ticket-main">
                            <div className="sales-ticket-top-line">
                              <span className="sales-ticket-time">{timeStr}</span>
                              <span
                                className="sales-ticket-num"
                                style={isFullInvoice ? { background: '#0f172a', color: '#f5e6c8' } : undefined}
                              >
                                {ticketShort}
                              </span>
                              {order.customer_tax_id && (
                                <span
                                  style={{
                                    fontSize: '0.68rem',
                                    fontWeight: 800,
                                    color: '#065f46',
                                    background: '#ecfdf5',
                                    border: '1px solid #a7f3d0',
                                    padding: '1px 7px',
                                    borderRadius: '999px',
                                  }}
                                  title="NIF/CIF Receptor Factura Completa"
                                >
                                  NIF: {order.customer_tax_id}
                                </span>
                              )}
                              <strong className="sales-ticket-customer">
                                {order.customer_name || 'Mostrador'}
                              </strong>
                              <span className={`sales-channel-badge ${chMeta.cls}`}>
                                {chMeta.label}
                              </span>
                              {order.staff_name && (
                                <span
                                  style={{
                                    fontSize: '0.7rem',
                                    fontWeight: 800,
                                    color: '#475569',
                                    background: '#f1f5f9',
                                    border: '1px solid #e2e8f0',
                                    padding: '1px 8px',
                                    borderRadius: '999px',
                                  }}
                                  title="Operario que cobró el ticket"
                                >
                                  👤 {order.staff_name}
                                </span>
                              )}
                            </div>
                            <p className="sales-ticket-dishes">
                              {itemsSummary || 'Sin detalle de platos'}
                            </p>
                          </div>

                          <div className="sales-ticket-meta">
                            <span className={`sales-pay-pill ${pmMeta.cls}`} title={mixedHint || pmMeta.label}>
                              {mixedHint ? `Mixto (${mixedHint})` : pmMeta.label}
                            </span>
                            {isClosedShift && (
                              <span
                                style={{ fontSize: '0.66rem', fontWeight: 800, color: '#475569', background: '#f1f5f9', padding: '2px 6px', borderRadius: '6px' }}
                                title="Turno de caja Z ya cerrado: método de pago protegido"
                              >
                                🔒 Z
                              </span>
                            )}
                            {discount > 0 && (
                              <span className="sales-discount-pill">-{fmtEur(discount)}</span>
                            )}
                            <strong className="sales-ticket-total">{fmtEur(order.total)}</strong>
                          </div>

                          <div className="sales-ticket-actions">
                            {canVoidOrders && typeof onEditOrder === 'function' && (
                              <button
                                type="button"
                                className="sales-row-btn"
                                onClick={() => onEditOrder(order, { isPaymentLocked: isClosedShift })}
                                title={isClosedShift ? 'Editar cliente/notas (pago bloqueado por Cierre Z)' : 'Editar cliente, canal o pago'}
                              >
                                <Pencil size={14} />
                                <span>Editar</span>
                              </button>
                            )}
                            <button
                              type="button"
                              className="sales-row-btn"
                              onClick={() => printKitchenTicket(order, { brandName })}
                              title="Imprimir Comanda de Cocina (80mm)"
                            >
                              <ChefHat size={14} />
                              <span>Cocina</span>
                            </button>
                            <button
                              type="button"
                              className="sales-row-btn"
                              onClick={() =>
                                printCustomerReceipt(order, {
                                  businessConfig,
                                  brandName,
                                  taxRatePct,
                                  isCopy: true,
                                  staffId: activeStaff?.id,
                                  staffName: activeStaff?.name,
                                })
                              }
                              title="Imprimir Copia Ticket 80mm con QR Veri*Factu"
                            >
                              <Printer size={14} />
                              <span>80mm</span>
                            </button>
                            <button
                              type="button"
                              className="sales-row-btn"
                              onClick={() =>
                                downloadInvoicePdf(order, {
                                  businessConfig,
                                  isCopy: true,
                                  staffId: activeStaff?.id,
                                  staffName: activeStaff?.name,
                                })
                              }
                              title="Descargar Factura Oficial en PDF A4 con QR Veri*Factu"
                            >
                              <Download size={14} />
                              <span>PDF A4</span>
                            </button>
                            {!isFullInvoice && (
                              <button
                                type="button"
                                className="sales-row-btn"
                                onClick={() => handleOpenConvertInvoice(order)}
                                title="Canjear Ticket FS a Factura Completa (Serie FC con NIF/CIF)"
                                style={{ borderColor: '#cbd5e1', color: '#0f172a' }}
                              >
                                <Building2 size={14} />
                                <span>Factura NIF</span>
                              </button>
                            )}
                            {canVoidOrders && (
                              <button
                                type="button"
                                className="sales-row-btn is-danger"
                                onClick={() => setConfirmVoidOrder(order)}
                                title="Anular ticket"
                              >
                                <Ban size={14} />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      ) : (
        <div className="sales-empty-state">
          <ShoppingBag size={36} />
          <p>No hay tickets que coincidan con los filtros seleccionados.</p>
        </div>
      )}

      {/* Modal de Apertura / Movimientos / Arqueo Z / Historial de Arqueos */}
      <CashRegisterModal
        isOpen={cashModal.open}
        initialTab={cashModal.tab}
        onClose={() => setCashModal(prev => ({ ...prev, open: false }))}
        openSession={openSession}
        closedSessions={closedSessions}
        saving={cashSaving}
        onOpenSession={startSession}
        onRegisterMovement={registerMovement}
        onCloseSession={closeCurrentSession}
        orders={validOrders}
      />

      <VoidOrderModal
        isOpen={!!confirmVoidOrder}
        order={confirmVoidOrder}
        activeStaff={activeStaff}
        onClose={() => setConfirmVoidOrder(null)}
        onVoided={async () => {
          if (typeof onRefreshOrders === 'function') await onRefreshOrders();
        }}
      />

      <FullInvoiceModal
        isOpen={!!convertInvoiceOrder}
        mode="convert"
        order={convertInvoiceOrder}
        customers={customersCache}
        businessConfig={businessConfig}
        activeStaff={activeStaff}
        onClose={() => setConvertInvoiceOrder(null)}
        onConverted={async () => {
          if (typeof onRefreshOrders === 'function') await onRefreshOrders();
        }}
      />
    </div>
  );
}
