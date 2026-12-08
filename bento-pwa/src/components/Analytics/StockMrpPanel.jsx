import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Calculator,
  RotateCcw,
  Settings,
  Search,
  Lock,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Package,
  Sliders,
  Sparkles,
  CheckSquare,
  Square,
  ArrowRight,
  RefreshCw,
} from 'lucide-react';
import { supabase } from '../../lib/supabaseClient';
import { useAppSettings } from '../../hooks/useAppSettings';
import { computeMenuDailyAverages, explodeMrpForecast } from '../../lib/mrpEngine';
import './StockMrpPanel.css';

const formatQty = (val, unit) => {
  const num = Number(val || 0);
  if (unit === 'g' && num >= 1000) {
    return `${(num / 1000).toFixed(2).replace(/\.00$/, '').replace('.', ',')} kg`;
  }
  return `${Math.round(num * 100) / 100} ${unit}`;
};

export default function StockMrpPanel({ orders = [], menuItems = [] }) {
  const navigate = useNavigate();
  const { mrpStockConfig, updateSetting } = useAppSettings();
  const resultsRef = useRef(null);

  // Datos de recetas e insumos para explosión recursiva
  const [recipes, setRecipes] = useState([]);
  const [recipeIngredients, setRecipeIngredients] = useState([]);
  const [ingredients, setIngredients] = useState([]);
  const [dataLoading, setDataLoading] = useState(true);

  // Paso 1: Rango y previsión editable por plato
  const [rangePreset, setRangePreset] = useState('30'); // '7' | '14' | '30' | 'custom'
  const [customDays, setCustomDays] = useState(21);
  const [dishSearch, setDishSearch] = useState('');
  const [onlyWithSales, setOnlyWithSales] = useState(false);
  const [forecastByMenuId, setForecastByMenuId] = useState({});

  // Paso 2: Resultados calculados y selección en lote
  const [proposals, setProposals] = useState(null);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [resultFilter, setResultFilter] = useState('all'); // 'all' | 'changed' | 'auto' | 'manual'
  const [ingSearch, setIngSearch] = useState('');
  const [applying, setApplying] = useState(false);
  const [applyFeedback, setApplyFeedback] = useState(null);

  const effectiveDays = rangePreset === 'custom'
    ? Math.max(1, Math.min(365, Math.round(Number(customDays) || 30)))
    : Number(rangePreset);

  const loadMrpCatalog = async () => {
    setDataLoading(true);
    try {
      const [recRes, riRes, ingRes] = await Promise.all([
        supabase
          .from('recipes')
          .select('id, name, recipe_type, yield_scenario, net_yield, serving_weight_g, portions'),
        supabase
          .from('recipe_ingredients')
          .select('recipe_id, ingredient_id, child_recipe_id, quantity'),
        supabase
          .from('ingredients')
          .select(`
            id, name, calculation_type, purchase_format, purchase_price, net_cost_per_unit,
            stock, min_stock, max_stock, stock_mode, category_id, provider_id, provider,
            categories:category_id(name), providers:provider_id(name)
          `)
          .order('name'),
      ]);

      if (recRes.error) throw recRes.error;
      if (riRes.error) throw riRes.error;
      if (ingRes.error) throw ingRes.error;

      setRecipes(recRes.data || []);
      setRecipeIngredients(riRes.data || []);
      setIngredients(ingRes.data || []);
    } catch (err) {
      console.error('❌ [MRP] Error cargando catálogo para explosión:', err);
    } finally {
      setDataLoading(false);
    }
  };

  useEffect(() => {
    loadMrpCatalog();
  }, []);

  // Calcular promedios reales del TPV en el rango activo
  const avgResult = useMemo(
    () => computeMenuDailyAverages({ orders, menuItems, rangeDays: effectiveDays }),
    [orders, menuItems, effectiveDays]
  );

  // Inicializar o rehidratar previsiones al cambiar el rango de días o cargar menuItems
  useEffect(() => {
    const initial = {};
    for (const row of avgResult.rows) {
      initial[row.id] = row.avgDaily;
    }
    setForecastByMenuId(initial);
  }, [avgResult.rows]);

  const handleResetToTpvAverage = () => {
    const reset = {};
    for (const row of avgResult.rows) {
      reset[row.id] = row.avgDaily;
    }
    setForecastByMenuId(reset);
    setApplyFeedback(null);
  };

  const handleForecastChange = (menuId, value) => {
    setForecastByMenuId(prev => ({
      ...prev,
      [menuId]: value === '' ? '' : value,
    }));
  };

  const filteredMenuRows = useMemo(() => {
    const q = dishSearch.trim().toLowerCase();
    return avgResult.rows.filter(row => {
      if (onlyWithSales && row.totalSold <= 0 && Number(forecastByMenuId[row.id] || 0) <= 0) {
        return false;
      }
      if (q && !(row.name || '').toLowerCase().includes(q)) return false;
      return true;
    });
  }, [avgResult.rows, dishSearch, onlyWithSales, forecastByMenuId]);

  const activeForecastCount = useMemo(
    () => Object.values(forecastByMenuId).filter(v => Number(v) > 0).length,
    [forecastByMenuId]
  );

  // Paso 2: Ejecutar explosión recursiva
  const handleCalculateMrp = () => {
    setApplyFeedback(null);
    const computed = explodeMrpForecast({
      menuItems,
      forecastByMenuId,
      recipes,
      recipeIngredients,
      ingredients,
      mrpConfig: mrpStockConfig,
    });

    setProposals(computed);
    // Seleccionar automáticamente todos los insumos en modo Automático con cambio (o todos los auto si no hay cambios previos)
    const defaultSel = new Set(
      computed
        .filter(p => p.stockMode === 'auto' && p.hasChange)
        .map(p => p.ingredientId)
    );
    setSelectedIds(defaultSel);

    setTimeout(() => {
      resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 80);
  };

  const toggleSelectIngredient = (ingId, stockMode) => {
    if (stockMode === 'manual') return;
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(ingId)) next.delete(ingId);
      else next.add(ingId);
      return next;
    });
  };

  const handleSelectAllAuto = () => {
    if (!proposals) return;
    setSelectedIds(
      new Set(proposals.filter(p => p.stockMode === 'auto').map(p => p.ingredientId))
    );
  };

  const handleClearSelection = () => {
    setSelectedIds(new Set());
  };

  const handleToggleRowStockMode = async (row) => {
    const nextMode = row.stockMode === 'manual' ? 'auto' : 'manual';
    const { error } = await supabase
      .from('ingredients')
      .update({ stock_mode: nextMode })
      .eq('id', row.ingredientId);

    if (error) return;

    setIngredients(prev =>
      prev.map(i => (i.id === row.ingredientId ? { ...i, stock_mode: nextMode } : i))
    );
    setProposals(prev =>
      (prev || []).map(p => (p.ingredientId === row.ingredientId ? { ...p, stockMode: nextMode } : p))
    );
    if (nextMode === 'manual') {
      setSelectedIds(prev => {
        const next = new Set(prev);
        next.delete(row.ingredientId);
        return next;
      });
    }
  };

  const handleApplyBatch = async () => {
    if (!proposals || selectedIds.size === 0) return;

    const targets = proposals.filter(
      p => p.stockMode === 'auto' && selectedIds.has(p.ingredientId)
    );
    if (targets.length === 0) return;

    setApplying(true);
    setApplyFeedback(null);
    try {
      const results = await Promise.all(
        targets.map(item =>
          supabase
            .from('ingredients')
            .update({
              min_stock: item.calcMin,
              max_stock: item.calcMax,
            })
            .eq('id', item.ingredientId)
            .eq('stock_mode', 'auto')
        )
      );

      const failed = results.filter(r => r.error);
      const updatedCount = targets.length - failed.length;

      if (updatedCount > 0) {
        await updateSetting('mrp_stock_config', {
          ...mrpStockConfig,
          lastAppliedAt: new Date().toISOString(),
          lastUpdatedCount: updatedCount,
        });
      }

      // Actualizar estado local para que Actual === Calculado
      const updatedMap = new Map(targets.map(t => [t.ingredientId, t]));
      setIngredients(prev =>
        prev.map(i => {
          const hit = updatedMap.get(i.id);
          return hit ? { ...i, min_stock: hit.calcMin, max_stock: hit.calcMax } : i;
        })
      );
      setProposals(prev =>
        (prev || []).map(p => {
          const hit = updatedMap.get(p.ingredientId);
          return hit
            ? { ...p, currentMin: hit.calcMin, currentMax: hit.calcMax, hasChange: false }
            : p;
        })
      );
      setSelectedIds(new Set());

      setApplyFeedback({
        type: failed.length === 0 ? 'success' : 'error',
        message:
          failed.length === 0
            ? `¡${updatedCount} insumos actualizados! Los nuevos Mín/Máx se están sincronizando automáticamente con Google Sheets (Insumos!AR:AS).`
            : `Actualizados ${updatedCount} insumos (${failed.length} errores).`,
      });
    } catch (err) {
      setApplyFeedback({
        type: 'error',
        message: 'Error al aplicar en lote: ' + (err.message || err),
      });
    } finally {
      setApplying(false);
    }
  };

  const filteredProposals = useMemo(() => {
    if (!proposals) return [];
    const q = ingSearch.trim().toLowerCase();
    return proposals.filter(p => {
      if (resultFilter === 'changed' && !p.hasChange) return false;
      if (resultFilter === 'auto' && p.stockMode !== 'auto') return false;
      if (resultFilter === 'manual' && p.stockMode !== 'manual') return false;
      if (q) {
        const hay = `${p.name} ${p.categoryName} ${p.providerName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [proposals, resultFilter, ingSearch]);

  const stats = useMemo(() => {
    if (!proposals) return null;
    return {
      total: proposals.length,
      autoChanged: proposals.filter(p => p.stockMode === 'auto' && p.hasChange).length,
      manualCount: proposals.filter(p => p.stockMode === 'manual').length,
      selectedCount: selectedIds.size,
    };
  }, [proposals, selectedIds]);

  if (dataLoading) {
    return (
      <div className="mrp-loading-box">
        <Loader2 className="mrp-spin" size={32} />
        <p>Cargando recetas, escandallos e insumos para el motor MRP...</p>
      </div>
    );
  }

  return (
    <div className="mrp-root">
      {/* Banner resumen de reglas MRP activas */}
      <div className="mrp-rules-banner">
        <div className="mrp-rules-pills">
          <span className="mrp-rule-pill is-navy">
            <Sliders size={13} />
            Cobertura global: {mrpStockConfig.defaultMinDays}d mín / {mrpStockConfig.defaultMaxDays}d máx
          </span>
          <span className={`mrp-rule-pill ${mrpStockConfig.roundToPurchaseFormat ? 'is-ok' : 'is-muted'}`}>
            Redondeo por envase: {mrpStockConfig.roundToPurchaseFormat ? 'ACTIVO' : 'DESACTIVADO'}
          </span>
          <span className="mrp-rule-pill is-muted">
            Excepciones: {Object.keys(mrpStockConfig.categoryOverrides || {}).length} cat · {Object.keys(mrpStockConfig.providerOverrides || {}).length} prov
          </span>
        </div>

        <button
          type="button"
          className="mrp-settings-link"
          onClick={() => navigate('/settings')}
        >
          <Settings size={14} />
          <span>Ajustar reglas MRP</span>
        </button>
      </div>

      {/* ═══ PASO 1: VENTAS PROMEDIO TPV Y SIMULACIÓN POR PLATO ═══ */}
      <section className="mrp-card">
        <div className="mrp-card-head">
          <div>
            <span className="mrp-step-tag">PASO 1</span>
            <h2>Ventas Promedio TPV y Previsión Diaria por Plato</h2>
            <p>
              Basado en <strong>{avgResult.ordersInRange}</strong> pedidos reales en los últimos <strong>{effectiveDays} días</strong>. Edita la previsión diaria para simular picos de demanda o dar volumen inicial a platos nuevos.
            </p>
          </div>
          <div className="mrp-range-controls">
            {['7', '14', '30', 'custom'].map(preset => (
              <button
                key={preset}
                type="button"
                className={`mrp-range-btn ${rangePreset === preset ? 'active' : ''}`}
                onClick={() => setRangePreset(preset)}
              >
                {preset === 'custom' ? 'Personalizado' : `${preset} días`}
              </button>
            ))}
            {rangePreset === 'custom' && (
              <div className="mrp-custom-days">
                <input
                  type="number"
                  min="1"
                  max="365"
                  value={customDays}
                  onChange={e => setCustomDays(e.target.value)}
                  aria-label="Días personalizados"
                />
                <span>días</span>
              </div>
            )}
          </div>
        </div>

        <div className="mrp-toolbar">
          <div className="mrp-search-box">
            <Search size={15} />
            <input
              type="text"
              value={dishSearch}
              onChange={e => setDishSearch(e.target.value)}
              placeholder="Buscar plato en carta..."
            />
          </div>

          <div className="mrp-toolbar-actions">
            <button
              type="button"
              className={`mrp-chip-btn ${onlyWithSales ? 'active' : ''}`}
              onClick={() => setOnlyWithSales(prev => !prev)}
            >
              {onlyWithSales ? 'Mostrando con demanda' : 'Solo con ventas / previsión'}
            </button>
            <button
              type="button"
              className="mrp-chip-btn"
              onClick={handleResetToTpvAverage}
            >
              <RotateCcw size={13} />
              <span>Restablecer promedio TPV</span>
            </button>
          </div>
        </div>

        <div className="mrp-table-wrap">
          <table className="mrp-table">
            <thead>
              <tr>
                <th>Plato en Carta ({filteredMenuRows.length})</th>
                <th className="is-num">Vendidos ({effectiveDays}d)</th>
                <th className="is-num">Promedio Real TPV</th>
                <th className="is-num">Previsión Diaria (uds/día)</th>
              </tr>
            </thead>
            <tbody>
              {filteredMenuRows.map(row => {
                const draftVal = forecastByMenuId[row.id] ?? 0;
                const isModified = Math.abs(Number(draftVal || 0) - row.avgDaily) > 0.005;
                const hasLink = Boolean(row.recipe_id || row.ingredient_id);
                return (
                  <tr key={row.id} className={isModified ? 'is-simulated' : ''}>
                    <td>
                      <div className="mrp-dish-cell">
                        <strong>{row.name}</strong>
                        <div className="mrp-dish-meta">
                          {Number(row.quantity_multiplier || 1) > 1 && (
                            <span className="mrp-mini-badge is-sky">Pack x{row.quantity_multiplier}</span>
                          )}
                          {!hasLink && (
                            <span className="mrp-mini-badge is-warn">Sin receta vinculada</span>
                          )}
                          {isModified && (
                            <span className="mrp-mini-badge is-purple">Simulado</span>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="is-num">{row.totalSold} uds</td>
                    <td className="is-num mrp-muted-num">{row.avgDaily.toFixed(2).replace('.', ',')} /día</td>
                    <td className="is-num">
                      <div className="mrp-forecast-input-wrap">
                        <input
                          type="number"
                          step="0.1"
                          min="0"
                          value={draftVal}
                          onChange={e => handleForecastChange(row.id, e.target.value)}
                          aria-label={`Previsión diaria para ${row.name}`}
                        />
                        <span>uds</span>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filteredMenuRows.length === 0 && (
                <tr>
                  <td colSpan={4} className="mrp-empty-cell">
                    No hay platos que coincidan con el filtro actual.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="mrp-step1-footer">
          <span className="mrp-step1-summary">
            <strong>{activeForecastCount}</strong> {activeForecastCount === 1 ? 'plato' : 'platos'} con previsión diaria &gt; 0 listos para explotar en escandallos.
          </span>
          <button
            type="button"
            className="mrp-primary-btn"
            onClick={handleCalculateMrp}
            disabled={activeForecastCount === 0}
          >
            <Calculator size={17} />
            <span>Calcular Stocks Mín/Máx</span>
          </button>
        </div>
      </section>

      {/* ═══ PASO 2: EXPLOSIÓN RECURSIVA Y PROPUESTA COMPARATIVA ═══ */}
      {proposals !== null && (
        <section className="mrp-card" ref={resultsRef}>
          <div className="mrp-card-head">
            <div>
              <span className="mrp-step-tag is-emerald">PASO 2</span>
              <h2>Propuesta Comparativa de Stocks (Actual vs Calculado)</h2>
              <p>
                Descomposición recursiva completa (hasta 3 niveles de sub-recetas). Los insumos en modo <strong>Manual</strong> están protegidos y solo se muestran como referencia.
              </p>
            </div>
            <button
              type="button"
              className="mrp-chip-btn"
              onClick={loadMrpCatalog}
              title="Recargar datos de insumos"
            >
              <RefreshCw size={13} />
              <span>Refrescar insumos</span>
            </button>
          </div>

          {applyFeedback && (
            <div className={`mrp-feedback-banner ${applyFeedback.type === 'error' ? 'is-error' : 'is-success'}`}>
              {applyFeedback.type === 'error' ? <AlertTriangle size={18} /> : <CheckCircle2 size={18} />}
              <span>{applyFeedback.message}</span>
            </div>
          )}

          {/* KPIs resumen de la explosión */}
          {stats && (
            <div className="mrp-stats-grid">
              <div className="mrp-stat-box">
                <span>Insumos implicados</span>
                <strong>{stats.total}</strong>
              </div>
              <div className="mrp-stat-box is-sky">
                <span>Automáticos con cambios</span>
                <strong>{stats.autoChanged}</strong>
              </div>
              <div className="mrp-stat-box is-amber">
                <span>Protegidos (Manual)</span>
                <strong>{stats.manualCount}</strong>
              </div>
              <div className="mrp-stat-box is-emerald">
                <span>Marcados para aplicar</span>
                <strong>{stats.selectedCount}</strong>
              </div>
            </div>
          )}

          {/* Filtros y selección rápida */}
          <div className="mrp-toolbar">
            <div className="mrp-search-box">
              <Search size={15} />
              <input
                type="text"
                value={ingSearch}
                onChange={e => setIngSearch(e.target.value)}
                placeholder="Filtrar insumo, categoría o proveedor..."
              />
            </div>

            <div className="mrp-toolbar-actions">
              {[
                { id: 'all', label: 'Todos' },
                { id: 'changed', label: 'Con cambios' },
                { id: 'auto', label: 'Automáticos' },
                { id: 'manual', label: 'Manuales' },
              ].map(f => (
                <button
                  key={f.id}
                  type="button"
                  className={`mrp-chip-btn ${resultFilter === f.id ? 'active' : ''}`}
                  onClick={() => setResultFilter(f.id)}
                >
                  {f.label}
                </button>
              ))}
              <button type="button" className="mrp-chip-btn" onClick={handleSelectAllAuto}>
                <CheckSquare size={13} /> Todos Auto
              </button>
              <button type="button" className="mrp-chip-btn" onClick={handleClearSelection}>
                <Square size={13} /> Ninguno
              </button>
            </div>
          </div>

          <div className="mrp-table-wrap">
            <table className="mrp-table">
              <thead>
                <tr>
                  <th style={{ width: '40px' }}>Sel.</th>
                  <th>Insumo</th>
                  <th>Categoría / Proveedor</th>
                  <th>Modo</th>
                  <th className="is-num">Consumo Diario</th>
                  <th className="is-num">Mín / Máx Actual</th>
                  <th className="is-num">Mín / Máx Calculado</th>
                </tr>
              </thead>
              <tbody>
                {filteredProposals.map(row => {
                  const isManual = row.stockMode === 'manual';
                  const checked = !isManual && selectedIds.has(row.ingredientId);

                  return (
                    <tr
                      key={row.ingredientId}
                      className={`${checked ? 'is-selected' : ''} ${isManual ? 'is-manual-row' : ''}`}
                    >
                      <td>
                        <input
                          type="checkbox"
                          className="mrp-checkbox"
                          checked={checked}
                          disabled={isManual}
                          onChange={() => toggleSelectIngredient(row.ingredientId, row.stockMode)}
                          title={isManual ? 'Protegido en modo Manual' : 'Seleccionar para aplicar'}
                        />
                      </td>
                      <td>
                        <div className="mrp-dish-cell">
                          <strong>{row.name}</strong>
                          <div className="mrp-dish-meta">
                            <span>
                              {row.packSize > 0
                                ? `Envase: ${formatQty(row.packSize, row.unitShort)}`
                                : `Unidad: ${row.unitShort}`}
                            </span>
                            {row.usedInDishes.length > 0 && (
                              <span title={row.usedInDishes.join(', ')}>
                                · {row.usedInDishes.length} {row.usedInDishes.length === 1 ? 'plato' : 'platos'}
                              </span>
                            )}
                          </div>
                        </div>
                      </td>
                      <td>
                        <div className="mrp-dish-cell">
                          <span className="mrp-cat-prov">{row.categoryName} · {row.providerName}</span>
                          <span className="mrp-coverage-tag">
                            {row.minDays}d / {row.maxDays}d ({row.coverageSource})
                          </span>
                        </div>
                      </td>
                      <td>
                        <button
                          type="button"
                          onClick={() => handleToggleRowStockMode(row)}
                          className={`mrp-mode-btn ${isManual ? 'is-manual' : 'is-auto'}`}
                          title="Pulsa para alternar entre Automático (MRP) y Manual"
                        >
                          {isManual ? <Lock size={11} /> : <Sparkles size={11} />}
                          <span>{isManual ? 'MANUAL' : 'AUTO'}</span>
                        </button>
                      </td>
                      <td className="is-num">
                        <strong>{formatQty(row.dailyConsumption, row.unitShort)}</strong>
                        <span className="mrp-sub-unit">/día</span>
                      </td>
                      <td className="is-num mrp-muted-num">
                        {formatQty(row.currentMin, row.unitShort)} / {formatQty(row.currentMax, row.unitShort)}
                      </td>
                      <td className="is-num">
                        <div className={`mrp-calc-cell ${row.hasChange ? 'is-changed' : ''}`}>
                          <strong>
                            {formatQty(row.calcMin, row.unitShort)} / {formatQty(row.calcMax, row.unitShort)}
                          </strong>
                          {row.packsMin !== null && row.packsMax !== null && (
                            <span className="mrp-packs-sub">
                              {row.packsMin} / {row.packsMax} env.
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {filteredProposals.length === 0 && (
                  <tr>
                    <td colSpan={7} className="mrp-empty-cell">
                      No hay insumos resultantes con los filtros seleccionados.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="mrp-apply-bar">
            <div className="mrp-apply-info">
              <Package size={18} />
              <span>
                Se actualizarán <strong>{selectedIds.size}</strong> insumos automáticos en Supabase y Google Sheets (`Insumos!AR:AS`).
              </span>
            </div>
            <button
              type="button"
              className="mrp-apply-btn"
              disabled={selectedIds.size === 0 || applying}
              onClick={handleApplyBatch}
            >
              {applying ? <Loader2 size={17} className="mrp-spin" /> : <ArrowRight size={17} />}
              <span>
                {applying
                  ? 'Aplicando y sincronizando...'
                  : `Aplicar Mín/Máx seleccionados (${selectedIds.size})`}
              </span>
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
