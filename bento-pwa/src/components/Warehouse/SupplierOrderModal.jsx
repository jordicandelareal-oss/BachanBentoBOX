import React, { useMemo, useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useLanguage } from '../../i18n/LanguageContext';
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
  Zap,
  Loader2,
} from 'lucide-react';
import { supabase } from '../../lib/supabaseClient';
import { getEffectivePackSize } from '../../lib/mrpEngine';
import { computeSalesRotationOrderSuggestions } from '../../utils/inventoryAnalytics';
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

export default function SupplierOrderModal({ ingredients = [], providers = [], initialPackOverrides = null, onUpdateIngredient, onClose }) {
  const { t, isJa, getLocalizedName } = useLanguage();
  const { businessConfig } = useAppSettings();
  const { permissions } = useStaffSession();
  const canViewCosts = Boolean(permissions?.can_view_costs);
  const brandName = businessConfig?.brandName || 'BaChan';

  const [scope, setScope] = useState('low'); // 'low' | 'below_max'
  const [quantities, setQuantities] = useState(() => initialPackOverrides || {});
  const [extraItemIds, setExtraItemIds] = useState(() =>
    initialPackOverrides ? Object.keys(initialPackOverrides) : []
  ); // Insumos añadidos por rotación de ventas o sugerencias de compra
  const [copiedProviderKey, setCopiedProviderKey] = useState(null);
  const [selectedIngredientId, setSelectedIngredientId] = useState(null);
  const [savingDetail, setSavingDetail] = useState(false);
  const [usageFilter, setUsageFilter] = useState('all'); // 'all' | 'in_use' | 'no_recipe'
  const [recipeCountByIngId, setRecipeCountByIngId] = useState({});

  useEffect(() => {
    let active = true;
    supabase
      .from('recipe_ingredients')
      .select('ingredient_id, recipe_id')
      .then(({ data }) => {
        if (!active || !Array.isArray(data)) return;
        const sets = {};
        for (const row of data) {
          if (!row.ingredient_id || !row.recipe_id) continue;
          if (!sets[row.ingredient_id]) sets[row.ingredient_id] = new Set();
          sets[row.ingredient_id].add(row.recipe_id);
        }
        const counts = {};
        for (const [ingId, setObj] of Object.entries(sets)) {
          counts[ingId] = setObj.size;
        }
        setRecipeCountByIngId(counts);
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  // Panel de Sugerencia por Rotación de Ventas Reales
  const [rotationOpen, setRotationOpen] = useState(false);
  const [rotationLoading, setRotationLoading] = useState(false);
  const [rotationCoverageDays, setRotationCoverageDays] = useState(5); // 3 | 5 | 7
  const [rotationLookbackDays, setRotationLookbackDays] = useState(14); // 7 | 14
  const [rotationProviderId, setRotationProviderId] = useState('ALL');
  const [rotationDataset, setRotationDataset] = useState(null);
  const [rotationPreviewQtys, setRotationPreviewQtys] = useState({});
  const [rotationAppliedMsg, setRotationAppliedMsg] = useState('');

  const loadRotationData = async () => {
    if (rotationDataset) return;
    setRotationLoading(true);
    try {
      const sinceIso = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();
      const [ordRes, miRes, recRes, riRes] = await Promise.all([
        supabase
          .from('orders')
          .select('id, items, sold_at, created_at, status')
          .gte('created_at', sinceIso)
          .neq('status', 'cancelled')
          .limit(2000),
        supabase
          .from('menu_items')
          .select('id, name, recipe_id, ingredient_id, quantity_multiplier, active'),
        supabase
          .from('recipes')
          .select('id, name, recipe_type, portions, net_yield, yield_scenario, serving_weight_g'),
        supabase
          .from('recipe_ingredients')
          .select('recipe_id, ingredient_id, child_recipe_id, quantity'),
      ]);
      setRotationDataset({
        orders: ordRes.data || [],
        menuItems: miRes.data || [],
        recipes: recRes.data || [],
        recipeIngredients: riRes.data || [],
      });
    } catch (err) {
      console.error('Error cargando rotación de ventas:', err);
    } finally {
      setRotationLoading(false);
    }
  };

  const handleToggleRotation = () => {
    const next = !rotationOpen;
    setRotationOpen(next);
    setRotationAppliedMsg('');
    if (next) loadRotationData();
  };

  const rotationResult = useMemo(() => {
    if (!rotationDataset) {
      return { ordersInRange: 0, suggestions: [] };
    }
    return computeSalesRotationOrderSuggestions({
      ingredients,
      orders: rotationDataset.orders,
      menuItems: rotationDataset.menuItems,
      recipes: rotationDataset.recipes,
      recipeIngredients: rotationDataset.recipeIngredients,
      providerId: rotationProviderId,
      lookbackDays: rotationLookbackDays,
      coverageDays: rotationCoverageDays,
    });
  }, [
    rotationDataset,
    ingredients,
    rotationProviderId,
    rotationLookbackDays,
    rotationCoverageDays,
  ]);

  useEffect(() => {
    if (!rotationOpen) return;
    const next = {};
    for (const s of rotationResult.suggestions) {
      next[s.ingredientId] = s.suggestedOrderQty;
    }
    setRotationPreviewQtys(next);
  }, [rotationOpen, rotationResult.suggestions]);

  const handleApplyRotationToOrder = () => {
    const toMergeIds = [];
    const qtyPatch = {};
    for (const s of rotationResult.suggestions) {
      const q = Number(rotationPreviewQtys[s.ingredientId] ?? s.suggestedOrderQty ?? 0);
      if (q > 0) {
        toMergeIds.push(s.ingredientId);
        qtyPatch[s.ingredientId] = q;
      }
    }
    if (toMergeIds.length === 0) return;

    setExtraItemIds((prev) => Array.from(new Set([...prev, ...toMergeIds])));
    setQuantities((prev) => ({ ...prev, ...qtyPatch }));
    setRotationAppliedMsg(
      `Volcados ${toMergeIds.length} insumos al pedido (${rotationCoverageDays} días de cobertura).`
    );
    setRotationOpen(false);
  };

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

  const activeItems = useMemo(() => {
    const base = scope === 'low' ? lowStockItems : belowMaxItems;
    const map = new Map(base.map((i) => [i.id, i]));
    for (const id of extraItemIds) {
      if (!map.has(id)) {
        const found = (ingredients || []).find((i) => i.id === id);
        if (found) map.set(id, found);
      }
    }
    const merged = Array.from(map.values());
    if (usageFilter === 'in_use') {
      return merged.filter((i) => (recipeCountByIngId[i.id] || 0) > 0);
    }
    if (usageFilter === 'no_recipe') {
      return merged.filter((i) => (recipeCountByIngId[i.id] || 0) === 0);
    }
    return merged;
  }, [scope, lowStockItems, belowMaxItems, extraItemIds, ingredients, usageFilter, recipeCountByIngId]);

  // Mapa de cálculos sugeridos por insumo (incluyendo los volcados por rotación)
  const suggestionsMap = useMemo(() => {
    const map = {};
    const combined = new Map(belowMaxItems.map((i) => [i.id, i]));
    for (const id of extraItemIds) {
      if (!combined.has(id)) {
        const found = (ingredients || []).find((i) => i.id === id);
        if (found) combined.set(id, found);
      }
    }
    for (const ing of combined.values()) {
      map[ing.id] = computeOrderSuggestion(ing);
    }
    return map;
  }, [belowMaxItems, extraItemIds, ingredients]);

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
              <h2 className="som-title">{t('warehouse.orderModal.title')}</h2>
              <p className="som-subtitle">
                {t('warehouse.orderModal.subtitle')}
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
            <button
              type="button"
              className={`som-scope-btn som-rotation-trigger ${rotationOpen ? 'is-active' : ''}`}
              onClick={handleToggleRotation}
            >
              <Zap size={14} />
              <span>Sugerir por rotación de ventas</span>
            </button>
          </div>

          <div className="som-scope-pills" role="group" aria-label="Filtrar por uso en recetas">
            {[
              { id: 'all', label: 'Todos' },
              { id: 'in_use', label: 'En uso (Recetas)' },
              { id: 'no_recipe', label: 'Sin receta' },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`som-scope-btn ${usageFilter === opt.id ? 'is-active' : ''}`}
                onClick={() => setUsageFilter(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="som-total-pill">
            <Package size={16} />
            <span>
              {groupedByProvider.length} {groupedByProvider.length === 1 ? 'proveedor' : 'proveedores'}
              {canViewCosts ? ` · Total est. ${fmtEur(grandTotal)}` : ` · ${activeItems.length} insumos`}
            </span>
          </div>
        </div>

        {rotationAppliedMsg && !rotationOpen && (
          <div className="som-rotation-applied-banner">
            <CheckCircle2 size={15} />
            <span>{rotationAppliedMsg}</span>
          </div>
        )}

        {rotationOpen && (
          <div className="som-rotation-panel">
            <div className="som-rotation-controls">
              <div className="som-rotation-ctrl-group">
                <label>Cobertura:</label>
                <div className="som-rotation-pills">
                  {[3, 5, 7].map((d) => (
                    <button
                      key={d}
                      type="button"
                      className={`som-rot-pill ${rotationCoverageDays === d ? 'is-active' : ''}`}
                      onClick={() => setRotationCoverageDays(d)}
                    >
                      {d} días
                    </button>
                  ))}
                </div>
              </div>

              <div className="som-rotation-ctrl-group">
                <label>Histórico TPV:</label>
                <div className="som-rotation-pills">
                  {[7, 14].map((d) => (
                    <button
                      key={d}
                      type="button"
                      className={`som-rot-pill ${rotationLookbackDays === d ? 'is-active' : ''}`}
                      onClick={() => setRotationLookbackDays(d)}
                    >
                      Últimos {d}d
                    </button>
                  ))}
                </div>
              </div>

              <div className="som-rotation-ctrl-group">
                <label>Proveedor:</label>
                <select
                  className="som-rot-select"
                  value={rotationProviderId}
                  onChange={(e) => setRotationProviderId(e.target.value)}
                >
                  <option value="ALL">Todos los proveedores</option>
                  {(providers || []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {rotationLoading ? (
              <div className="som-rotation-empty">
                <Loader2 size={22} className="animate-spin" />
                <span>Analizando ventas reales del TPV...</span>
              </div>
            ) : rotationResult.suggestions.length === 0 ? (
              <div className="som-rotation-empty">
                <span>
                  {rotationResult.ordersInRange === 0
                    ? `No hay tickets de venta registrados en los últimos ${rotationLookbackDays} días.`
                    : `El stock actual cubre sobradamente los próximos ${rotationCoverageDays} días de venta (${rotationResult.ordersInRange} tickets analizados).`}
                </span>
              </div>
            ) : (
              <>
                <div className="som-rotation-preview-list">
                  {rotationResult.suggestions.map((s) => {
                    const qty = Number(rotationPreviewQtys[s.ingredientId] ?? s.suggestedOrderQty ?? 0);
                    return (
                      <div key={s.ingredientId} className="som-rotation-row">
                        <div className="som-rotation-row-info">
                          <strong>{s.ingredient.name}</strong>
                          <span>
                            Consumo: {formatQtyWithUnit(s.dailyConsumption, s.isUnit)}/día · Necesidad {rotationCoverageDays}d:{' '}
                            {formatQtyWithUnit(s.projectedNeed, s.isUnit)} · Stock:{' '}
                            {formatQtyWithUnit(s.currentStock, s.isUnit)}
                          </span>
                        </div>
                        <div className="som-rotation-row-qty">
                          <input
                            type="number"
                            min="0"
                            step={s.step}
                            value={qty}
                            onChange={(e) => {
                              const parsed = parseFloat(e.target.value);
                              setRotationPreviewQtys((prev) => ({
                                ...prev,
                                [s.ingredientId]: Number.isFinite(parsed) && parsed >= 0 ? parsed : 0,
                              }));
                            }}
                          />
                          <span>{s.orderUnitLabel}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="som-rotation-footer">
                  <span>
                    {rotationResult.suggestions.length} insumos sugeridos ({rotationResult.ordersInRange} tickets TPV en últimos {rotationLookbackDays}d)
                  </span>
                  <button
                    type="button"
                    className="som-btn-apply-rotation"
                    onClick={handleApplyRotationToOrder}
                  >
                    <Zap size={14} />
                    <span>Volcar al pedido</span>
                  </button>
                </div>
              </>
            )}
          </div>
        )}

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
                      {group.provider.logo_url ? (
                        <div
                          className="som-provider-avatar"
                          style={{
                            width: '32px',
                            height: '32px',
                            background: '#ffffff',
                            border: '1px solid #e2e8f0',
                            borderRadius: '8px',
                            padding: '3px',
                            overflow: 'hidden',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          <img
                            src={group.provider.logo_url}
                            alt={group.provider.name}
                            style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }}
                          />
                        </div>
                      ) : (
                        <div className="som-provider-avatar">
                          <Truck size={20} />
                        </div>
                      )}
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
                          {Array.isArray(group.provider.delivery_days) && group.provider.delivery_days.length > 0 && (
                            <span className="som-contact-chip" style={{ background: '#eff6ff', color: '#1d4ed8', fontWeight: 700 }}>
                              Reparto: {group.provider.delivery_days.join(', ')}
                            </span>
                          )}
                        </div>
                        {group.provider.notes && (
                          <div style={{ marginTop: '4px', fontSize: '0.73rem', color: '#92400e', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '8px', padding: '4px 8px' }}>
                            {group.provider.notes}
                          </div>
                        )}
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
                            {(() => {
                              const rCount = recipeCountByIngId[ing.id] || 0;
                              return rCount > 0 ? (
                                <span
                                  title={`Usado en ${rCount} ${rCount === 1 ? 'receta' : 'recetas'}`}
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    marginLeft: '6px',
                                    padding: '2px 7px',
                                    borderRadius: '999px',
                                    background: '#dcfce7',
                                    color: '#166534',
                                    fontSize: '0.68rem',
                                    fontWeight: 800,
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  En receta · {rCount}
                                </span>
                              ) : (
                                <span
                                  title="Consumible / auxiliar no vinculado a ninguna receta"
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    marginLeft: '6px',
                                    padding: '2px 7px',
                                    borderRadius: '999px',
                                    background: '#f1f5f9',
                                    color: '#475569',
                                    fontSize: '0.68rem',
                                    fontWeight: 700,
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  Sin receta / Auxiliar
                                </span>
                              );
                            })()}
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
