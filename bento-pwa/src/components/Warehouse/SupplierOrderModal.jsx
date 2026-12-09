import React, { useMemo, useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  ShoppingCart,
  Truck,
  Phone,
  Mail,
  MessageCircle,
  Copy,
  Check,
  AlertTriangle,
  CheckCircle2,
  Package,
  FileText,
} from 'lucide-react';
import { getEffectivePackSize } from '../../lib/mrpEngine';
import { useAppSettings } from '../../hooks/useAppSettings';
import { useStaffSession } from '../../hooks/useStaffSession';
import IngredientDetailModal from '../Ingredients/IngredientDetailModal';
import './SupplierOrderModal.css';

const fmtEur = (n) => `${Number(n || 0).toFixed(2).replace('.', ',')} €`;

const formatQtyWithUnit = (amount, isUnit) => {
  const num = Number(amount || 0);
  if (isUnit) {
    return `${Number.isInteger(num) ? num : num.toFixed(1).replace('.', ',')} ud`;
  }
  if (num >= 1000) {
    const kg = num / 1000;
    return `${Number.isInteger(kg) ? kg : kg.toFixed(2).replace(/\.?0+$/, '').replace('.', ',')} kg`;
  }
  return `${Math.round(num)} g`;
};

const formatPackLabel = (packSize, isUnit) => {
  if (!packSize || packSize <= 0) return isUnit ? 'ud' : 'kg';
  if (isUnit) {
    return packSize === 1 ? 'ud' : `pack ${packSize} ud`;
  }
  if (packSize >= 1000) {
    const kg = packSize / 1000;
    const kgStr = Number.isInteger(kg) ? String(kg) : kg.toFixed(2).replace(/\.?0+$/, '').replace('.', ',');
    return `env. ${kgStr} kg`;
  }
  return `env. ${Math.round(packSize)} g`;
};

function computeOrderSuggestion(ing) {
  const isUnit = ing.calculation_type === 'unidad';
  const stock = Math.max(0, Number(ing.stock || 0));
  const minStock = Math.max(0, Number(ing.min_stock || 0));
  const maxStock = Math.max(0, Number(ing.max_stock || 0));
  const targetStock = Math.max(maxStock, minStock);
  const rawDeficit = Math.max(targetStock - stock, minStock - stock);

  const packSize = getEffectivePackSize(ing);
  const purchasePrice = Number(ing.purchase_price || 0);
  const costPerUnit = Number(ing.cost_per_unit || 0);

  if (packSize > 0) {
    const packsNeeded = rawDeficit > 0 ? Math.max(1, Math.ceil(rawDeficit / packSize)) : 1;
    const unitPrice = purchasePrice > 0
      ? purchasePrice
      : (isUnit ? costPerUnit * packSize : (costPerUnit * packSize) / 1000);

    return {
      mode: 'pack',
      packSize,
      isUnit,
      suggestedOrderQty: packsNeeded,
      orderUnitLabel: packSize === 1 && isUnit ? 'ud' : 'env.',
      packDescriptor: formatPackLabel(packSize, isUnit),
      unitPrice: Number.isFinite(unitPrice) ? unitPrice : 0,
      step: 1,
      rawDeficit,
    };
  }

  // Sin formato de compra definido
  if (isUnit) {
    const uds = rawDeficit > 0 ? Math.max(1, Math.ceil(rawDeficit)) : 1;
    return {
      mode: 'direct',
      packSize: 1,
      isUnit: true,
      suggestedOrderQty: uds,
      orderUnitLabel: 'ud',
      packDescriptor: 'ud',
      unitPrice: purchasePrice > 0 ? purchasePrice : costPerUnit,
      step: 1,
      rawDeficit,
    };
  }

  // Peso sin formato -> pedir en kg (paso 0.5 kg)
  const kgNeeded = rawDeficit > 0 ? Math.max(0.5, Math.ceil((rawDeficit / 1000) * 2) / 2) : 1;
  return {
    mode: 'direct',
    packSize: 1000,
    isUnit: false,
    suggestedOrderQty: kgNeeded,
    orderUnitLabel: 'kg',
    packDescriptor: 'kg',
    unitPrice: costPerUnit > 0 ? costPerUnit : purchasePrice,
    step: 0.5,
    rawDeficit,
  };
}

export default function SupplierOrderModal({ ingredients = [], providers = [], onUpdateIngredient, onClose }) {
  const { businessConfig } = useAppSettings();
  const { permissions } = useStaffSession();
  const canViewCosts = Boolean(permissions?.can_view_costs);
  const brandName = businessConfig?.brandName || 'BaChan';

  const [scope, setScope] = useState('low'); // 'low' | 'below_max'
  const [quantities, setQuantities] = useState({});
  const [copiedProviderKey, setCopiedProviderKey] = useState(null);
  const [selectedIngredientId, setSelectedIngredientId] = useState(null);
  const [savingDetail, setSavingDetail] = useState(false);

  const activeDetailIngredient = selectedIngredientId
    ? (ingredients || []).find((i) => i.id === selectedIngredientId) || null
    : null;

  const handleSaveDetail = async (payload) => {
    if (!activeDetailIngredient || !onUpdateIngredient) return;
    setSavingDetail(true);
    try {
      const res = await onUpdateIngredient(activeDetailIngredient.id, payload);
      if (!res?.success) {
        alert(res?.error || 'Error al guardar el insumo');
      } else {
        setSelectedIngredientId(null);
      }
    } finally {
      setSavingDetail(false);
    }
  };

  // Detectar insumos bajo mínimo (min_stock > 0 && stock <= min_stock)
  const lowStockItems = useMemo(() => {
    return (ingredients || []).filter((ing) => {
      const minStock = Number(ing.min_stock || 0);
      const stock = Number(ing.stock || 0);
      return minStock > 0 && stock <= minStock;
    });
  }, [ingredients]);

  // Opcional: insumos bajo máximo (max_stock > 0 && stock < max_stock)
  const belowMaxItems = useMemo(() => {
    return (ingredients || []).filter((ing) => {
      const minStock = Number(ing.min_stock || 0);
      const maxStock = Number(ing.max_stock || 0);
      const stock = Number(ing.stock || 0);
      return (minStock > 0 && stock <= minStock) || (maxStock > 0 && stock < maxStock);
    });
  }, [ingredients]);

  const activeItems = scope === 'low' ? lowStockItems : belowMaxItems;

  // Mapa de cálculos sugeridos por insumo
  const suggestionsMap = useMemo(() => {
    const map = {};
    for (const ing of belowMaxItems) {
      map[ing.id] = computeOrderSuggestion(ing);
    }
    return map;
  }, [belowMaxItems]);

  // Inicializar cantidades editables sin sobreescribir lo ya tocado por el usuario
  useEffect(() => {
    setQuantities((prev) => {
      const next = { ...prev };
      for (const ing of belowMaxItems) {
        if (next[ing.id] === undefined) {
          next[ing.id] = suggestionsMap[ing.id]?.suggestedOrderQty ?? 1;
        }
      }
      return next;
    });
  }, [belowMaxItems, suggestionsMap]);

  // Cerrar con Escape (solo si no hay una ficha de insumo abierta encima)
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape' && !selectedIngredientId) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, selectedIngredientId]);

  const providersById = useMemo(() => {
    const map = new Map();
    for (const p of providers || []) map.set(p.id, p);
    return map;
  }, [providers]);

  const groupedByProvider = useMemo(() => {
    const map = new Map();

    for (const ing of activeItems) {
      const pId = ing.provider_id || '__unassigned__';
      const provObj = ing.provider_id
        ? providersById.get(ing.provider_id) || {
            id: ing.provider_id,
            name: ing.providers?.name || ing.provider || 'Proveedor',
            min_order: 0,
          }
        : {
            id: '__unassigned__',
            name: 'Sin proveedor asignado',
            min_order: 0,
            isUnassigned: true,
          };

      if (!map.has(pId)) {
        map.set(pId, { key: pId, provider: provObj, items: [] });
      }
      map.get(pId).items.push(ing);
    }

    const list = Array.from(map.values()).map((group) => {
      group.items.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'es'));
      const totalEstimated = group.items.reduce((acc, ing) => {
        const qty = Number(quantities[ing.id] ?? suggestionsMap[ing.id]?.suggestedOrderQty ?? 0);
        const unitPrice = suggestionsMap[ing.id]?.unitPrice || 0;
        return acc + qty * unitPrice;
      }, 0);
      const activeLinesCount = group.items.filter(
        (ing) => Number(quantities[ing.id] ?? suggestionsMap[ing.id]?.suggestedOrderQty ?? 0) > 0
      ).length;

      return {
        ...group,
        totalEstimated,
        activeLinesCount,
      };
    });

    // Proveedores con nombre primero, "Sin proveedor" al final
    list.sort((a, b) => {
      if (a.provider.isUnassigned && !b.provider.isUnassigned) return 1;
      if (!a.provider.isUnassigned && b.provider.isUnassigned) return -1;
      return (a.provider.name || '').localeCompare(b.provider.name || '', 'es');
    });

    return list;
  }, [activeItems, providersById, quantities, suggestionsMap]);

  const grandTotal = useMemo(
    () => groupedByProvider.reduce((sum, g) => sum + g.totalEstimated, 0),
    [groupedByProvider]
  );

  const setItemQty = (id, rawVal) => {
    const parsed = parseFloat(rawVal);
    setQuantities((prev) => ({
      ...prev,
      [id]: Number.isFinite(parsed) && parsed >= 0 ? parsed : 0,
    }));
  };

  const bumpItemQty = (id, delta, step = 1) => {
    setQuantities((prev) => {
      const current = Number(prev[id] ?? suggestionsMap[id]?.suggestedOrderQty ?? 0);
      const next = Math.max(0, Math.round((current + delta * step) * 100) / 100);
      return { ...prev, [id]: next };
    });
  };

  const buildOrderMessage = (group) => {
    const todayStr = new Date().toLocaleDateString('es-ES', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
    const lines = [
      `Hola ${group.provider.contact_person || group.provider.name},`,
      `Te paso el pedido de reposición de *${brandName}* (${todayStr}):`,
      '',
    ];

    for (const ing of group.items) {
      const sugg = suggestionsMap[ing.id];
      const qty = Number(quantities[ing.id] ?? sugg?.suggestedOrderQty ?? 0);
      if (qty <= 0) continue;

      const qtyStr = Number.isInteger(qty) ? String(qty) : qty.toFixed(2).replace(/\.?0+$/, '').replace('.', ',');
      const totalUnits = qty * (sugg?.packSize || 1);
      const equivStr =
        sugg?.mode === 'pack' && !(sugg.isUnit && sugg.packSize === 1)
          ? ` (${sugg.packDescriptor} · total ${formatQtyWithUnit(totalUnits, sugg.isUnit)})`
          : ` ${sugg?.orderUnitLabel || ''}`;
      const codeStr = ing.provider_product_code ? ` [Ref: ${ing.provider_product_code}]` : '';
      lines.push(`• ${qtyStr}× ${ing.name}${equivStr}${codeStr}`);
    }

    lines.push('');
    if (canViewCosts) {
      lines.push(`Importe estimado: ${fmtEur(group.totalEstimated)}`);
    }
    lines.push('¡Muchas gracias!');
    return lines.join('\n');
  };

  const handleCopyOrder = async (group) => {
    if (group.activeLinesCount === 0) return;
    const text = buildOrderMessage(group);
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopiedProviderKey(group.key);
    setTimeout(() => {
      setCopiedProviderKey((curr) => (curr === group.key ? null : curr));
    }, 2400);
  };

  const handleOpenWhatsApp = (group) => {
    if (!group.provider.phone || group.activeLinesCount === 0) return;
    const cleanPhone = String(group.provider.phone).replace(/[^0-9]/g, '');
    const phoneWithPrefix = cleanPhone.length === 9 ? `34${cleanPhone}` : cleanPhone;
    const text = buildOrderMessage(group);
    window.open(`https://wa.me/${phoneWithPrefix}?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
  };

  const handleOpenEmail = (group) => {
    if (!group.provider.email || group.activeLinesCount === 0) return;
    const todayStr = new Date().toLocaleDateString('es-ES');
    const subject = `Pedido ${brandName} — ${todayStr}`;
    const body = buildOrderMessage(group).replace(/\*/g, '');
    window.location.href = `mailto:${group.provider.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  };

  return (
    <>
      {createPortal(
        <div className="som-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="Pedido a Proveedores">
      <div className="som-dialog" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="som-header">
          <div className="som-header-left">
            <div className="som-header-icon">
              <ShoppingCart size={22} />
            </div>
            <div>
              <h2 className="som-title">Pedido a Proveedores</h2>
              <p className="som-subtitle">
                Reposición automática hasta stock máximo agrupada por proveedor y formato de compra
              </p>
            </div>
          </div>
          <button type="button" className="som-close-btn" onClick={onClose} aria-label="Cerrar">
            <X size={20} />
          </button>
        </div>

        {/* Toolbar */}
        <div className="som-toolbar">
          <div className="som-scope-pills">
            <button
              type="button"
              className={`som-scope-btn ${scope === 'low' ? 'is-active' : ''}`}
              onClick={() => setScope('low')}
            >
              Solo bajo mínimo ({lowStockItems.length})
            </button>
            <button
              type="button"
              className={`som-scope-btn ${scope === 'below_max' ? 'is-active' : ''}`}
              onClick={() => setScope('below_max')}
            >
              Incluir bajo máximo ({belowMaxItems.length})
            </button>
          </div>

          <div className="som-total-pill">
            <Package size={16} />
            <span>
              {groupedByProvider.length} {groupedByProvider.length === 1 ? 'proveedor' : 'proveedores'}
              {canViewCosts ? ` · Total est. ${fmtEur(grandTotal)}` : ` · ${activeItems.length} insumos`}
            </span>
          </div>
        </div>

        {/* Body */}
        <div className="som-body">
          {groupedByProvider.length === 0 ? (
            <div className="som-empty">
              <CheckCircle2 size={44} color="#10b981" />
              <h3>Todo el stock está por encima del mínimo</h3>
              <p>
                {lowStockItems.length === 0 && belowMaxItems.length > 0
                  ? `No hay insumos urgentes bajo mínimo. Puedes pulsar "Incluir bajo máximo (${belowMaxItems.length})" para preparar una reposición preventiva.`
                  : 'Asegúrate de tener definidos los valores Mín/Máx (o calcúlalos desde Analítica → Previsión MRP).'}
              </p>
            </div>
          ) : (
            groupedByProvider.map((group) => {
              const minOrder = Number(group.provider.min_order || 0);
              const isBelowMinOrder = minOrder > 0 && group.totalEstimated < minOrder;
              const missingEur = Math.max(0, minOrder - group.totalEstimated);
              const isCopied = copiedProviderKey === group.key;

              return (
                <section key={group.key} className="som-provider-card">
                  <div className="som-provider-head">
                    <div className="som-provider-id">
                      <div className="som-provider-avatar">
                        <Truck size={20} />
                      </div>
                      <div>
                        <h3 className="som-provider-name">{group.provider.name}</h3>
                        <div className="som-contact-links">
                          {group.provider.contact_person && (
                            <span className="som-contact-chip">{group.provider.contact_person}</span>
                          )}
                          {group.provider.phone && (
                            <a href={`tel:${group.provider.phone}`} className="som-contact-chip">
                              <Phone size={12} /> {group.provider.phone}
                            </a>
                          )}
                          {group.provider.email && (
                            <a href={`mailto:${group.provider.email}`} className="som-contact-chip">
                              <Mail size={12} /> {group.provider.email}
                            </a>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="som-provider-kpis">
                      <div className="som-provider-total">
                        <div className="som-provider-total-val">
                          {canViewCosts
                            ? fmtEur(group.totalEstimated)
                            : `${group.activeLinesCount} ${group.activeLinesCount === 1 ? 'artículo' : 'artículos'}`}
                        </div>
                        <div
                          className={`som-provider-total-min ${
                            !canViewCosts || minOrder <= 0 ? '' : isBelowMinOrder ? 'is-warn' : 'is-ok'
                          }`}
                        >
                          {canViewCosts && minOrder > 0
                            ? isBelowMinOrder
                              ? `Mínimo: ${fmtEur(minOrder)} (faltan ${fmtEur(missingEur)})`
                              : `Mínimo ${fmtEur(minOrder)} cubierto`
                            : `${group.activeLinesCount} ${group.activeLinesCount === 1 ? 'línea' : 'líneas'} activas`}
                        </div>
                      </div>
                    </div>
                  </div>

                  {canViewCosts && isBelowMinOrder && (
                    <div className="som-min-warning">
                      <AlertTriangle size={15} />
                      <span>
                        Este pedido aún no alcanza el pedido mínimo del proveedor ({fmtEur(minOrder)}). Faltan{' '}
                        <strong>{fmtEur(missingEur)}</strong>.
                      </span>
                    </div>
                  )}

                  <div className="som-items-list">
                    {group.items.map((ing) => {
                      const sugg = suggestionsMap[ing.id];
                      const qty = Number(quantities[ing.id] ?? sugg?.suggestedOrderQty ?? 0);
                      const subtotal = qty * (sugg?.unitPrice || 0);
                      const isLow = Number(ing.min_stock || 0) > 0 && Number(ing.stock || 0) <= Number(ing.min_stock || 0);
                      const totalOrderedUnits = qty * (sugg?.packSize || 1);

                      return (
                        <div key={ing.id} className={`som-item-row ${qty <= 0 ? 'is-zero' : ''}`}>
                          <div className="som-item-info">
                            <button
                              type="button"
                              className="idm-inline-trigger"
                              onClick={() => setSelectedIngredientId(ing.id)}
                              title={`Abrir ficha de ${ing.name}`}
                            >
                              <span className="som-item-name">{ing.name}</span>
                              <FileText size={13} className="idm-trigger-icon" aria-hidden="true" />
                            </button>
                            <div className="som-item-meta">
                              <span className={`som-stock-pill ${isLow ? '' : 'is-soft'}`}>
                                Stock: {formatQtyWithUnit(ing.stock, sugg.isUnit)}
                              </span>
                              <span>
                                Mín: {formatQtyWithUnit(ing.min_stock, sugg.isUnit)} · Máx:{' '}
                                {formatQtyWithUnit(ing.max_stock, sugg.isUnit)}
                              </span>
                              <span>
                                Formato: {sugg.packDescriptor}
                                {canViewCosts ? ` · ${fmtEur(sugg.unitPrice)}/${sugg.orderUnitLabel}` : ''}
                              </span>
                            </div>
                          </div>

                          <div className="som-qty-control">
                            <button
                              type="button"
                              className="som-qty-btn"
                              onClick={() => bumpItemQty(ing.id, -1, sugg.step)}
                              aria-label="Restar"
                            >
                              −
                            </button>
                            <input
                              type="number"
                              min="0"
                              step={sugg.step}
                              className="som-qty-input"
                              value={qty}
                              onChange={(e) => setItemQty(ing.id, e.target.value)}
                            />
                            <span className="som-qty-unit">{sugg.orderUnitLabel}</span>
                            <button
                              type="button"
                              className="som-qty-btn"
                              onClick={() => bumpItemQty(ing.id, 1, sugg.step)}
                              aria-label="Sumar"
                            >
                              +
                            </button>
                          </div>

                          <div className="som-item-cost">
                            {canViewCosts && <div className="som-item-subtotal">{fmtEur(subtotal)}</div>}
                            <div className="som-item-equiv">
                              {qty > 0 ? `= ${formatQtyWithUnit(totalOrderedUnits, sugg.isUnit)}` : 'Omitido'}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="som-provider-actions">
                    <button
                      type="button"
                      className={`som-btn-copy ${isCopied ? 'is-copied' : ''}`}
                      onClick={() => handleCopyOrder(group)}
                      disabled={group.activeLinesCount === 0}
                    >
                      {isCopied ? <Check size={15} /> : <Copy size={15} />}
                      <span>{isCopied ? '¡Pedido copiado!' : 'Copiar Pedido (WhatsApp / Email)'}</span>
                    </button>

                    {group.provider.phone && (
                      <button
                        type="button"
                        className="som-btn-wa"
                        onClick={() => handleOpenWhatsApp(group)}
                        disabled={group.activeLinesCount === 0}
                      >
                        <MessageCircle size={15} />
                        <span>WhatsApp</span>
                      </button>
                    )}

                    {group.provider.email && (
                      <button
                        type="button"
                        className="som-btn-mail"
                        onClick={() => handleOpenEmail(group)}
                        disabled={group.activeLinesCount === 0}
                      >
                        <Mail size={15} />
                        <span>Email</span>
                      </button>
                    )}
                  </div>
                </section>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="som-footer">
          <span className="som-footer-note">
            Las cantidades sugeridas cubren hasta Stock Máximo respetando el formato de compra.
          </span>
          <button type="button" className="som-btn-close-footer" onClick={onClose}>
            Cerrar
          </button>
        </div>
      </div>
    </div>,
    document.body
      )}

      {activeDetailIngredient && (
        <IngredientDetailModal
          ingredient={activeDetailIngredient}
          onClose={() => setSelectedIngredientId(null)}
          onSave={handleSaveDetail}
          loading={savingDetail}
        />
      )}
    </>
  );
}
