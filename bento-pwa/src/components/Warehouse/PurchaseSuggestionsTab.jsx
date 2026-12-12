import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ShoppingCart,
  Search,
  SlidersHorizontal,
  X,
  Save,
  Loader2,
  AlertTriangle,
  Truck,
  Package,
} from 'lucide-react';
import { supabase } from '../../lib/supabaseClient';
import { useAppSettings } from '../../hooks/useAppSettings';
import { useStaffSession } from '../../hooks/useStaffSession';
import { useLanguage } from '../../i18n/LanguageContext';
import { computePurchaseSuggestions } from '../../utils/purchaseSuggestions';
import IngredientDetailModal from '../Ingredients/IngredientDetailModal';
import SupplierOrderModal from './SupplierOrderModal';

const fmtQty = (val, isUnit) => {
  const n = Number(val || 0);
  if (isUnit) return `${Number.isInteger(n) ? n : n.toFixed(1).replace('.', ',')} ud`;
  if (n >= 1000) return `${(n / 1000).toFixed(2).replace(/\.?0+$/, '').replace('.', ',')} kg`;
  return `${Math.round(n)} g`;
};

export default function PurchaseSuggestionsTab({ ingredients = [], providers = [], onUpdateIngredient }) {
  const { mrpStockConfig, saveSetting } = useAppSettings();
  const { permissions } = useStaffSession();
  const { t, isJa, getLocalizedName } = useLanguage();
  const canViewPrices = Boolean(permissions?.can_view_costs);

  const [loading, setLoading] = useState(true);
  const [orders, setOrders] = useState([]);
  const [menuItems, setMenuItems] = useState([]);
  const [recipes, setRecipes] = useState([]);
  const [recipeIngredients, setRecipeIngredients] = useState([]);

  const [consumptionSource, setConsumptionSource] = useState('14d');
  const [coverageDays, setCoverageDays] = useState(7);
  const [includeLeadTime, setIncludeLeadTime] = useState(true);
  const [providerFilter, setProviderFilter] = useState('ALL');
  const [searchTerm, setSearchTerm] = useState('');

  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [customQtyById, setCustomQtyById] = useState({});
  const [detailIngredient, setDetailIngredient] = useState(null);
  const [orderModalOpen, setOrderModalOpen] = useState(false);

  // Modal de Previsión de Platos
  const [forecastModalOpen, setForecastModalOpen] = useState(false);
  const [forecastDraft, setForecastDraft] = useState({});
  const [savingForecast, setSavingForecast] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      const since30 = new Date(Date.now() - 31 * 86400_000).toISOString();
      const [ordRes, menuRes, recRes, riRes] = await Promise.all([
        supabase
          .from('orders')
          .select('id, items, status, sold_at, created_at')
          .gte('created_at', since30)
          .neq('status', 'voided'),
        supabase.from('menu_items').select('id, name, name_ja, recipe_id, ingredient_id, quantity_multiplier, active').eq('active', true).order('name'),
        supabase.from('recipes').select('id, name, name_ja, yield_scenario, net_yield, portions, serving_weight_g'),
        supabase.from('recipe_ingredients').select('recipe_id, ingredient_id, child_recipe_id, quantity'),
      ]);
      if (!active) return;
      setOrders(ordRes.data || []);
      setMenuItems(menuRes.data || []);
      setRecipes(recRes.data || []);
      setRecipeIngredients(riRes.data || []);
      setLoading(false);
    }
    load();
    return () => {
      active = false;
    };
  }, []);

  const result = useMemo(() => {
    return computePurchaseSuggestions({
      orders,
      menuItems,
      recipes,
      recipeIngredients,
      ingredients,
      providers,
      mrpStockConfig,
      consumptionSource,
      coverageDays,
      includeLeadTime,
    });
  }, [orders, menuItems, recipes, recipeIngredients, ingredients, providers, mrpStockConfig, consumptionSource, coverageDays, includeLeadTime]);

  const filtered = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return result.suggestions.filter((row) => {
      if (providerFilter !== 'ALL' && row.providerName !== providerFilter) return false;
      if (q && !row.name.toLowerCase().includes(q) && !(row.japaneseName || '').toLowerCase().includes(q)) return false;
      return true;
    });
  }, [result.suggestions, providerFilter, searchTerm]);

  const providerOptions = useMemo(() => {
    const s = new Set(result.suggestions.map((r) => r.providerName).filter(Boolean));
    return Array.from(s).sort((a, b) => a.localeCompare(b, 'es'));
  }, [result.suggestions]);

  // Autoseleccionar los que tienen déficit > 0 cuando cambia el cálculo
  useEffect(() => {
    const next = new Set();
    for (const row of result.suggestions) {
      if (row.packsToOrder > 0) next.add(row.ingredientId);
    }
    setSelectedIds(next);
  }, [result.suggestions]);

  const toggleSelect = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const openForecastModal = () => {
    setForecastDraft({ ...(mrpStockConfig?.dishForecastByMenuId || {}) });
    setForecastModalOpen(true);
  };

  const handleSaveForecast = async () => {
    setSavingForecast(true);
    try {
      const nextCfg = {
        ...(mrpStockConfig || {}),
        dishForecastByMenuId: forecastDraft,
      };
      await saveSetting('mrp_stock_config', nextCfg);
      setForecastModalOpen(false);
    } catch (err) {
      alert(err.message || 'Error guardando previsión');
    } finally {
      setSavingForecast(false);
    }
  };

  const selectedCount = useMemo(
    () => filtered.filter((r) => selectedIds.has(r.ingredientId) && Number(customQtyById[r.ingredientId] ?? r.packsToOrder) > 0).length,
    [filtered, selectedIds, customQtyById]
  );

  // Preparar overrides para SupplierOrderModal si se abre desde Sugerencias
  const selectedOrderOverrides = useMemo(() => {
    const map = {};
    for (const r of filtered) {
      if (!selectedIds.has(r.ingredientId)) continue;
      const qty = Number(customQtyById[r.ingredientId] ?? r.packsToOrder);
      if (qty > 0) map[r.ingredientId] = qty;
    }
    return map;
  }, [filtered, selectedIds, customQtyById]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      {/* Cabecera de controles */}
      <div
        style={{
          background: '#ffffff',
          border: '1px solid #e2e8f0',
          borderRadius: '16px',
          padding: '14px 16px',
          display: 'flex',
          flexDirection: 'column',
          gap: '12px',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <span
              style={{
                padding: '5px 12px',
                borderRadius: '999px',
                fontSize: '0.78rem',
                fontWeight: 800,
                background: result.sourceMode === 'tpv' ? '#ecfdf5' : '#eff6ff',
                color: result.sourceMode === 'tpv' ? '#047857' : '#1d4ed8',
                border: `1px solid ${result.sourceMode === 'tpv' ? '#a7f3d0' : '#bfdbfe'}`,
              }}
            >
              {result.sourceMode === 'tpv'
                ? `📊 ${t('purchases.sourceTpv', { days: result.activeSaleDays })}`
                : `🎯 ${t('purchases.sourceForecast')}`}
            </span>

            {result.sourceMode === 'fallback_forecast' && (
              <span style={{ fontSize: '0.76rem', color: '#64748b' }}>
                ({t('purchases.lowSampleNote', { days: result.activeSaleDays })})
              </span>
            )}
          </div>

          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={openForecastModal}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '8px 14px',
                borderRadius: '10px',
                border: '1px solid #cbd5e1',
                background: '#f8fafc',
                color: '#0f172a',
                fontWeight: 700,
                fontSize: '0.82rem',
                cursor: 'pointer',
              }}
            >
              <SlidersHorizontal size={15} />
              <span>{t('purchases.editForecastBtn')}</span>
            </button>

            <button
              type="button"
              disabled={selectedCount === 0}
              onClick={() => setOrderModalOpen(true)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '8px 16px',
                borderRadius: '10px',
                border: 'none',
                background: selectedCount > 0 ? '#0f172a' : '#94a3b8',
                color: '#ffffff',
                fontWeight: 800,
                fontSize: '0.84rem',
                cursor: selectedCount > 0 ? 'pointer' : 'not-allowed',
              }}
            >
              <ShoppingCart size={15} />
              <span>{t('purchases.generateOrdersBtn', { count: selectedCount })}</span>
            </button>
          </div>
        </div>

        {/* Filtros de horizonte, base, lead time y búsqueda */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#475569' }}>{t('purchases.baseLabel')}:</span>
            <select
              value={consumptionSource}
              onChange={(e) => setConsumptionSource(e.target.value)}
              style={{ padding: '7px 10px', borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '0.83rem', fontWeight: 600 }}
            >
              <option value="7d">{t('purchases.sales7d')}</option>
              <option value="14d">{t('purchases.sales14d')}</option>
              <option value="30d">{t('purchases.sales30d')}</option>
              <option value="forecast">{t('purchases.dishForecast')}</option>
            </select>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#475569' }}>{t('purchases.coverageLabel')}:</span>
            <select
              value={coverageDays}
              onChange={(e) => setCoverageDays(Number(e.target.value))}
              style={{ padding: '7px 10px', borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '0.83rem', fontWeight: 600 }}
            >
              <option value={3}>3 {t('purchases.days')}</option>
              <option value={5}>5 {t('purchases.days')}</option>
              <option value={7}>7 {t('purchases.days')}</option>
              <option value={15}>15 {t('purchases.days')}</option>
            </select>
          </div>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.81rem', fontWeight: 600, color: '#334155', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={includeLeadTime}
              onChange={(e) => setIncludeLeadTime(e.target.checked)}
            />
            <Truck size={14} />
            <span>{t('purchases.includeLeadTime')}</span>
          </label>

          <select
            value={providerFilter}
            onChange={(e) => setProviderFilter(e.target.value)}
            style={{ padding: '7px 10px', borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '0.83rem' }}
          >
            <option value="ALL">{t('purchases.allProviders')}</option>
            {providerOptions.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>

          <div style={{ position: 'relative', flex: '1 1 180px', minWidth: '160px' }}>
            <Search size={15} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: '#94a3b8' }} />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={t('purchases.searchPlaceholder')}
              style={{ width: '100%', padding: '7px 10px 7px 32px', borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '0.83rem' }}
            />
          </div>
        </div>
      </div>

      {/* Tabla de sugerencias */}
      <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', overflow: 'hidden' }}>
        {loading ? (
          <div style={{ padding: '32px', textAlign: 'center', color: '#64748b' }}>
            <Loader2 size={24} className="animate-spin" style={{ margin: '0 auto 8px' }} />
            Calculando consumo medio de platos...
          </div>
        ) : filtered.length === 0 ? (
          <div style={{ padding: '32px', textAlign: 'center', color: '#64748b', fontSize: '0.9rem' }}>
            {t('purchases.emptyState')}
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.84rem' }}>
              <thead>
                <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0', textAlign: 'left', color: '#475569' }}>
                  <th style={{ padding: '10px 12px', width: '36px' }}></th>
                  <th style={{ padding: '10px 12px' }}>{t('purchases.colIngredient')}</th>
                  <th style={{ padding: '10px 12px' }}>{t('purchases.colProvider')}</th>
                  <th style={{ padding: '10px 12px' }}>{t('purchases.colDailyUse')}</th>
                  <th style={{ padding: '10px 12px' }}>{t('purchases.colStock')}</th>
                  <th style={{ padding: '10px 12px' }}>{t('purchases.colAutonomy')}</th>
                  <th style={{ padding: '10px 12px' }}>{t('purchases.colOrderQty')}</th>
                  {canViewPrices && <th style={{ padding: '10px 12px' }}>{t('purchases.colEstCost')}</th>}
                </tr>
              </thead>
              <tbody>
                {filtered.map((row) => {
                  const qtyVal = customQtyById[row.ingredientId] ?? row.packsToOrder;
                  const isChecked = selectedIds.has(row.ingredientId);
                  const autoDays = row.autonomyDays;
                  const badgeStyle =
                    autoDays < 2
                      ? { bg: '#fef2f2', color: '#b91c1c', border: '#fecaca' }
                      : autoDays < 4
                      ? { bg: '#fffbeb', color: '#b45309', border: '#fde68a' }
                      : { bg: '#f0fdf4', color: '#15803d', border: '#bbf7d0' };

                  return (
                    <tr key={row.ingredientId} style={{ borderBottom: '1px solid #f1f5f9' }}>
                      <td style={{ padding: '10px 12px' }}>
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleSelect(row.ingredientId)}
                        />
                      </td>
                      <td style={{ padding: '10px 12px' }}>
                        <button
                          type="button"
                          onClick={() => setDetailIngredient(row.ingredient)}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            background: 'none',
                            border: 'none',
                            padding: 0,
                            cursor: 'pointer',
                            textAlign: 'left',
                          }}
                        >
                          {row.imageUrl ? (
                            <img src={row.imageUrl} alt="" style={{ width: '32px', height: '32px', borderRadius: '8px', objectFit: 'cover' }} />
                          ) : (
                            <span style={{ width: '32px', height: '32px', borderRadius: '8px', background: '#f1f5f9', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: '#94a3b8' }}>
                              <Package size={15} />
                            </span>
                          )}
                          <div>
                            <div style={{ fontWeight: 700, color: '#0f172a' }}>{getLocalizedName(row.ingredient)}</div>
                            <div style={{ fontSize: '0.73rem', color: '#64748b' }}>
                              {row.usedInDishes.slice(0, 2).join(', ')}
                              {row.usedInDishes.length > 2 ? ` +${row.usedInDishes.length - 2}` : ''}
                            </div>
                          </div>
                        </button>
                      </td>
                      <td style={{ padding: '10px 12px', color: '#334155' }}>
                        <div>{row.providerName}</div>
                        {includeLeadTime && row.leadTimeDays > 0 && (
                          <div style={{ fontSize: '0.72rem', color: '#64748b' }}>+{row.leadTimeDays}d entrega</div>
                        )}
                      </td>
                      <td style={{ padding: '10px 12px', fontWeight: 600 }}>
                        {fmtQty(row.grossDaily, row.isUnit)}/d
                      </td>
                      <td style={{ padding: '10px 12px' }}>
                        {fmtQty(row.currentStock, row.isUnit)}
                      </td>
                      <td style={{ padding: '10px 12px' }}>
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            padding: '3px 9px',
                            borderRadius: '999px',
                            fontSize: '0.75rem',
                            fontWeight: 800,
                            background: badgeStyle.bg,
                            color: badgeStyle.color,
                            border: `1px solid ${badgeStyle.border}`,
                          }}
                        >
                          {autoDays < 2 && <AlertTriangle size={12} />}
                          {Number.isFinite(autoDays) ? `${autoDays.toFixed(1)} d` : '∞'}
                        </span>
                      </td>
                      <td style={{ padding: '10px 12px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <input
                            type="number"
                            min="0"
                            step="1"
                            value={qtyVal}
                            onChange={(e) =>
                              setCustomQtyById((prev) => ({ ...prev, [row.ingredientId]: e.target.value }))
                            }
                            style={{
                              width: '68px',
                              padding: '5px 8px',
                              borderRadius: '8px',
                              border: '1px solid #cbd5e1',
                              fontWeight: 700,
                            }}
                          />
                          <span style={{ fontSize: '0.75rem', color: '#64748b' }}>
                            {row.packSize > 0 ? `× ${fmtQty(row.packSize, row.isUnit)}` : row.unitShort}
                          </span>
                        </div>
                      </td>
                      {canViewPrices && (
                        <td style={{ padding: '10px 12px', fontWeight: 700, color: '#0f172a' }}>
                          {(Number(qtyVal || 0) * row.purchasePrice).toFixed(2)} €
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modal rápido Editar Previsión de Platos */}
      {forecastModalOpen && createPortal(
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 10200,
            background: 'rgba(15, 23, 42, 0.72)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
          onClick={() => setForecastModalOpen(false)}
        >
          <div
            style={{
              background: '#fff',
              borderRadius: '18px',
              width: '100%',
              maxWidth: '640px',
              maxHeight: '85vh',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ padding: '14px 18px', background: '#0f172a', color: '#fff', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontWeight: 800 }}>🎯 {t('purchases.editForecastBtn')} (uds/día)</span>
              <button type="button" onClick={() => setForecastModalOpen(false)} style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer' }}>
                <X size={18} />
              </button>
            </div>
            <div style={{ padding: '14px 18px', overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {menuItems.map((mi) => (
                <div key={mi.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', padding: '6px 0', borderBottom: '1px solid #f1f5f9' }}>
                  <span style={{ fontWeight: 600, fontSize: '0.88rem' }}>{isJa && mi.name_ja ? mi.name_ja : mi.name}</span>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    value={forecastDraft[mi.id] ?? ''}
                    placeholder="0"
                    onChange={(e) =>
                      setForecastDraft((prev) => ({
                        ...prev,
                        [mi.id]: e.target.value === '' ? 0 : Number(e.target.value),
                      }))
                    }
                    style={{ width: '80px', padding: '6px 8px', borderRadius: '8px', border: '1px solid #cbd5e1', textAlign: 'right', fontWeight: 700 }}
                  />
                </div>
              ))}
            </div>
            <div style={{ padding: '12px 18px', borderTop: '1px solid #e2e8f0', display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button type="button" onClick={() => setForecastModalOpen(false)} style={{ padding: '8px 14px', borderRadius: '10px', border: '1px solid #cbd5e1', background: '#fff', fontWeight: 700 }}>
                {t('nana.cancelAction')}
              </button>
              <button type="button" disabled={savingForecast} onClick={handleSaveForecast} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '8px 16px', borderRadius: '10px', border: 'none', background: '#0f172a', color: '#fff', fontWeight: 800 }}>
                {savingForecast ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
                <span>Guardar previsión</span>
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {detailIngredient && (
        <IngredientDetailModal
          ingredient={detailIngredient}
          onClose={() => setDetailIngredient(null)}
          onSave={async (payload) => {
            await onUpdateIngredient?.(detailIngredient.id, payload);
            setDetailIngredient(null);
          }}
        />
      )}

      {orderModalOpen && (
        <SupplierOrderModal
          ingredients={ingredients.filter((i) => selectedOrderOverrides[i.id] > 0)}
          providers={providers}
          initialPackOverrides={selectedOrderOverrides}
          onUpdateIngredient={onUpdateIngredient}
          onClose={() => setOrderModalOpen(false)}
        />
      )}
    </div>
  );
}
