import React, { useState, useMemo, useEffect } from 'react';
import {
  X,
  Scissors,
  ArrowRightLeft,
  Users,
  Banknote,
  CreditCard,
  Coffee,
  CheckCircle2,
  Printer,
  Plus,
  Minus,
  Loader2,
  GitMerge,
} from 'lucide-react';
import { supabase } from '../../lib/supabaseClient';
import { generateUUID } from '../../lib/offlineStore';
import { printCustomerReceipt } from '../../lib/thermalPrint';
import './SplitTransferModal.css';
import { useLanguage } from '../../i18n/LanguageContext';

const fmtEur = (n) => `${Number(n || 0).toFixed(2).replace('.', ',')} €`;

export default function SplitTransferModal({
  isOpen,
  initialTab = 'split_items', // 'split_items' | 'split_equal' | 'transfer'
  onClose,
  order,
  tables = [],
  openOrders = [],
  brandName = 'BaChan',
  businessConfig = {},
  taxRatePct = 10,
  activeStaff = null,
  onCompleted,
}) {
  const { t, isJa } = useLanguage();
  const [tab, setTab] = useState(initialTab);
  const [selectedQty, setSelectedQty] = useState({});
  const [equalParts, setEqualParts] = useState(2);
  const [payMethod, setPayMethod] = useState('card');
  const [targetTableId, setTargetTableId] = useState('');
  const [mergeAll, setMergeAll] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [lastChildOrder, setLastChildOrder] = useState(null);

  useEffect(() => {
    if (!isOpen) return;
    setTab(initialTab);
    setSelectedQty({});
    setEqualParts(Math.max(2, Number(order?.diners_count || 2)));
    setPayMethod('card');
    setTargetTableId('');
    setMergeAll(true);
    setErrorMsg('');
    setLastChildOrder(null);
  }, [isOpen, initialTab, order?.id, order?.diners_count]);

  const items = useMemo(() => (Array.isArray(order?.items) ? order.items : []), [order?.items]);

  const splitItemsTotal = useMemo(() => {
    return items.reduce((sum, it) => {
      const key = it.line_id || it.cartId || it.id;
      const qty = Number(selectedQty[key] || 0);
      return sum + qty * Number(it.price || 0);
    }, 0);
  }, [items, selectedQty]);

  const orderTotal = Number(order?.total || 0);
  const alreadyPaid = Number(order?.paid_amount || 0);
  const remainingDue = Math.max(0, Math.round((orderTotal - alreadyPaid) * 100) / 100);
  const equalShareAmount = Math.min(
    remainingDue,
    Math.round((orderTotal / Math.max(2, Number(equalParts) || 2)) * 100) / 100
  );

  const otherTables = useMemo(
    () => tables.filter((t) => t.id !== order?.table_ref_id),
    [tables, order?.table_ref_id]
  );

  if (!isOpen || !order) return null;

  const adjustQty = (key, max, delta) => {
    setSelectedQty((prev) => {
      const next = Math.min(max, Math.max(0, Number(prev[key] || 0) + delta));
      return { ...prev, [key]: next };
    });
  };

  const handleChargeSplitItems = async () => {
    const splitPayload = items
      .map((it) => {
        const key = it.line_id || it.cartId || it.id;
        return { line_id: key, quantity: Number(selectedQty[key] || 0) };
      })
      .filter((x) => x.quantity > 0);

    if (splitPayload.length === 0) {
      setErrorMsg('Selecciona al menos una unidad para cobrar por separado.');
      return;
    }

    setSaving(true);
    setErrorMsg('');
    try {
      const { data, error } = await supabase.rpc('split_pos_order', {
        p_source_order_id: order.id,
        p_expected_version: order.version ?? null,
        p_mode: 'items',
        p_split_items: splitPayload,
        p_payment_method: payMethod,
        p_payments: [{ method: payMethod, amount: Math.round(splitItemsTotal * 100) / 100, client_tx_id: generateUUID() }],
        p_tax_rate_pct: taxRatePct,
        p_staff_id: activeStaff?.id || null,
        p_staff_name: activeStaff?.name || null,
        p_client_tx_id: generateUUID(),
      });
      if (error) throw error;
      if (!data?.ok) throw new Error(data?.error || 'No se pudo separar la cuenta');

      setLastChildOrder(data.child_order);
      setSelectedQty({});
      onCompleted?.({
        type: 'split_items',
        sourceOrder: data.source_order,
        sourceClosed: Boolean(data.source_closed),
        childOrder: data.child_order,
      });
    } catch (err) {
      setErrorMsg(err?.message || 'Error al separar la cuenta');
    } finally {
      setSaving(false);
    }
  };

  const handleChargeEqualShare = async () => {
    if (remainingDue <= 0.01) {
      setErrorMsg('La cuenta ya está saldada.');
      return;
    }
    setSaving(true);
    setErrorMsg('');
    try {
      const { data, error } = await supabase.rpc('split_pos_order', {
        p_source_order_id: order.id,
        p_expected_version: order.version ?? null,
        p_mode: 'equal',
        p_split_parts: Math.max(2, Number(equalParts) || 2),
        p_split_amount: equalShareAmount,
        p_payment_method: payMethod,
        p_payments: [{ method: payMethod, amount: equalShareAmount, client_tx_id: generateUUID() }],
        p_tax_rate_pct: taxRatePct,
        p_staff_id: activeStaff?.id || null,
        p_staff_name: activeStaff?.name || null,
        p_client_tx_id: generateUUID(),
      });
      if (error) throw error;
      if (!data?.ok) throw new Error(data?.error || 'No se pudo cobrar la parte');

      setLastChildOrder(data.child_order);
      onCompleted?.({
        type: 'split_equal',
        sourceOrder: data.source_order,
        sourceClosed: Boolean(data.source_closed),
        childOrder: data.child_order,
      });
    } catch (err) {
      setErrorMsg(err?.message || 'Error cobrando parte proporcional');
    } finally {
      setSaving(false);
    }
  };

  const handleTransferOrMerge = async () => {
    if (!targetTableId) {
      setErrorMsg('Selecciona la mesa destino.');
      return;
    }
    const itemDeltas = mergeAll
      ? []
      : items
          .map((it) => {
            const key = it.line_id || it.cartId || it.id;
            return { line_id: key, quantity: Number(selectedQty[key] || 0) };
          })
          .filter((x) => x.quantity > 0);

    if (!mergeAll && itemDeltas.length === 0) {
      setErrorMsg('Marca al menos 1 plato para traspasar o activa "Unir mesa completa".');
      return;
    }

    setSaving(true);
    setErrorMsg('');
    try {
      const { data, error } = await supabase.rpc('transfer_order_items', {
        p_source_order_id: order.id,
        p_target_order_id: null,
        p_target_table_ref_id: targetTableId,
        p_item_deltas: itemDeltas,
        p_merge_all: mergeAll,
        p_expected_source_version: order.version ?? null,
        p_staff_id: activeStaff?.id || null,
        p_staff_name: activeStaff?.name || null,
      });
      if (error) throw error;
      if (!data?.ok) throw new Error(data?.error || 'No se pudo completar el traspaso');

      onCompleted?.({
        type: 'transfer',
        sourceOrder: data.source_order,
        targetOrder: data.target_order,
        sourceClosed: Boolean(data.source_released),
      });
      onClose();
    } catch (err) {
      setErrorMsg(err?.message || 'Error al traspasar/unir mesas');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="split-overlay" onClick={onClose} role="dialog" aria-modal="true">
      <div className="split-sheet" onClick={(e) => e.stopPropagation()}>
        <header className="split-header">
          <div>
            <h2>{t('split.title')} · {order.table_id || t('pos.openAccount')}</h2>
            <p>
              {t('common.total')}: <strong>{fmtEur(orderTotal)}</strong>
              {alreadyPaid > 0 && ` · ${isJa ? '支払済' : 'Ya pagado'}: ${fmtEur(alreadyPaid)} · ${isJa ? '残高' : 'Pendiente'}: ${fmtEur(remainingDue)}`}
            </p>
          </div>
          <button type="button" className="split-close" onClick={onClose}>
            <X size={20} />
          </button>
        </header>

        <nav className="split-tabs">
          <button type="button" className={tab === 'split_items' ? 'active' : ''} onClick={() => { setTab('split_items'); setErrorMsg(''); }}>
            <Scissors size={15} /> {t('split.tabSplitItems')}
          </button>
          <button type="button" className={tab === 'split_equal' ? 'active' : ''} onClick={() => { setTab('split_equal'); setErrorMsg(''); }}>
            <Users size={15} /> {t('split.tabSplitEqual')}
          </button>
          <button type="button" className={tab === 'transfer' ? 'active' : ''} onClick={() => { setTab('transfer'); setErrorMsg(''); }}>
            <ArrowRightLeft size={15} /> Unir / Traspasar
          </button>
        </nav>

        <div className="split-body">
          {errorMsg && <div className="split-alert is-error">{errorMsg}</div>}

          {lastChildOrder && (
            <div className="split-alert is-success">
              <div>
                <CheckCircle2 size={16} /> Ticket parcial{' '}
                <strong>#{String(lastChildOrder.ticket_number || '').split('-').pop()}</strong> cobrado (
                {fmtEur(lastChildOrder.total)}) sin duplicar stock.
              </div>
              <button
                type="button"
                className="split-print-btn"
                onClick={() => printCustomerReceipt(lastChildOrder, { businessConfig, brandName, taxRatePct })}
              >
                <Printer size={14} /> Imprimir Ticket
              </button>
            </div>
          )}

          {/* TAB 1: SEPARAR POR PLATOS */}
          {tab === 'split_items' && (
            <div className="split-section">
              <p className="split-help">
                Selecciona las unidades que paga este comensal. Las unidades ya marchadas a cocina no volverán a descontar stock.
              </p>
              <div className="split-items-list">
                {items.map((it) => {
                  const key = it.line_id || it.cartId || it.id;
                  const maxQty = Number(it.quantity || 1);
                  const chosen = Number(selectedQty[key] || 0);
                  return (
                    <div key={key} className={`split-item-row ${chosen > 0 ? 'is-selected' : ''}`}>
                      <div className="split-item-info">
                        <strong>{it.name}</strong>
                        <span>
                          En mesa: {maxQty} uds · {fmtEur(it.price)}/ud
                        </span>
                      </div>
                      <div className="split-qty-stepper">
                        <button type="button" onClick={() => adjustQty(key, maxQty, -1)} disabled={chosen <= 0}>
                          <Minus size={14} />
                        </button>
                        <span>{chosen}</span>
                        <button type="button" onClick={() => adjustQty(key, maxQty, 1)} disabled={chosen >= maxQty}>
                          <Plus size={14} />
                        </button>
                      </div>
                      <strong className="split-item-subtotal">{fmtEur(chosen * Number(it.price || 0))}</strong>
                    </div>
                  );
                })}
              </div>

              <div className="split-pay-footer">
                <div className="split-pay-methods">
                  {[
                    { id: 'cash', label: 'Efectivo', icon: Banknote },
                    { id: 'card', label: 'Tarjeta', icon: CreditCard },
                    { id: 'bizum', label: 'Bizum', icon: Coffee },
                  ].map((m) => {
                    const Icon = m.icon;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        className={`split-pm-btn ${payMethod === m.id ? 'active' : ''}`}
                        onClick={() => setPayMethod(m.id)}
                      >
                        <Icon size={16} /> {m.label}
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  className="split-primary-btn"
                  disabled={saving || splitItemsTotal <= 0}
                  onClick={handleChargeSplitItems}
                >
                  {saving ? <Loader2 size={16} className="animate-spin" /> : <Scissors size={16} />}
                  <span>Cobrar Parte Seleccionada ({fmtEur(splitItemsTotal)})</span>
                </button>
              </div>
            </div>
          )}

          {/* TAB 2: DIVIDIR A PARTES IGUALES */}
          {tab === 'split_equal' && (
            <div className="split-section">
              <div className="split-equal-box">
                <span className="split-help">¿Entre cuántos comensales dividimos la cuenta?</span>
                <div className="split-parts-row">
                  {[2, 3, 4, 5, 6, 8].map((n) => (
                    <button
                      key={n}
                      type="button"
                      className={`split-part-pill ${equalParts === n ? 'active' : ''}`}
                      onClick={() => setEqualParts(n)}
                    >
                      ÷ {n}
                    </button>
                  ))}
                </div>
                <div className="split-equal-kpi">
                  <div>
                    <span>Importe por persona</span>
                    <strong>{fmtEur(equalShareAmount)}</strong>
                  </div>
                  <div>
                    <span>Pendiente en mesa</span>
                    <strong>{fmtEur(remainingDue)}</strong>
                  </div>
                </div>
              </div>

              <div className="split-pay-footer">
                <div className="split-pay-methods">
                  {[
                    { id: 'cash', label: 'Efectivo', icon: Banknote },
                    { id: 'card', label: 'Tarjeta', icon: CreditCard },
                    { id: 'bizum', label: 'Bizum', icon: Coffee },
                  ].map((m) => {
                    const Icon = m.icon;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        className={`split-pm-btn ${payMethod === m.id ? 'active' : ''}`}
                        onClick={() => setPayMethod(m.id)}
                      >
                        <Icon size={16} /> {m.label}
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  className="split-primary-btn"
                  disabled={saving || remainingDue <= 0.01}
                  onClick={handleChargeEqualShare}
                >
                  {saving ? <Loader2 size={16} className="animate-spin" /> : <Users size={16} />}
                  <span>Cobrar 1 Parte ({fmtEur(equalShareAmount)})</span>
                </button>
              </div>
            </div>
          )}

          {/* TAB 3: UNIR MESAS / TRASPASAR PLATOS */}
          {tab === 'transfer' && (
            <div className="split-section">
              <div className="split-mode-toggle">
                <button
                  type="button"
                  className={mergeAll ? 'active' : ''}
                  onClick={() => setMergeAll(true)}
                >
                  <GitMerge size={15} /> Unir Mesa Completa
                </button>
                <button
                  type="button"
                  className={!mergeAll ? 'active' : ''}
                  onClick={() => setMergeAll(false)}
                >
                  <ArrowRightLeft size={15} /> Traspasar Platos Sueltos
                </button>
              </div>

              {!mergeAll && (
                <div className="split-items-list">
                  {items.map((it) => {
                    const key = it.line_id || it.cartId || it.id;
                    const maxQty = Number(it.quantity || 1);
                    const chosen = Number(selectedQty[key] || 0);
                    return (
                      <div key={key} className={`split-item-row ${chosen > 0 ? 'is-selected' : ''}`}>
                        <div className="split-item-info">
                          <strong>{it.name}</strong>
                          <span>Disponibles: {maxQty} uds</span>
                        </div>
                        <div className="split-qty-stepper">
                          <button type="button" onClick={() => adjustQty(key, maxQty, -1)} disabled={chosen <= 0}>
                            <Minus size={14} />
                          </button>
                          <span>{chosen}</span>
                          <button type="button" onClick={() => adjustQty(key, maxQty, 1)} disabled={chosen >= maxQty}>
                            <Plus size={14} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="split-target-wrap">
                <label className="split-help">Selecciona la mesa destino (libre u ocupada):</label>
                <div className="split-target-grid">
                  {otherTables.map((t) => {
                    const occ = openOrders.find((o) => o.table_ref_id === t.id);
                    return (
                      <button
                        key={t.id}
                        type="button"
                        className={`split-target-card ${targetTableId === t.id ? 'active' : ''} ${occ ? 'is-occupied' : ''}`}
                        onClick={() => setTargetTableId(t.id)}
                      >
                        <strong>{t.label}</strong>
                        <span>{occ ? `Ocupada · ${fmtEur(occ.total)}` : 'Libre'}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <button
                type="button"
                className="split-primary-btn"
                disabled={saving || !targetTableId}
                onClick={handleTransferOrMerge}
              >
                {saving ? <Loader2 size={16} className="animate-spin" /> : <ArrowRightLeft size={16} />}
                <span>{mergeAll ? 'Fusionar Cuenta Completa a Mesa Destino' : 'Traspasar Platos Seleccionados'}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
