import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  RefreshCw,
  SlidersHorizontal,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Sparkles,
  ArrowLeft,
  Info,
} from 'lucide-react';
import { supabase } from '../../lib/supabaseClient';
import { useAppSettings } from '../../hooks/useAppSettings';
import {
  normalizeText,
  parseExternalFormat,
  toDbIngredientUnits,
} from '../../utils/externalCatalogParser';
import { STORAGE_LOCATIONS } from '../../utils/inventoryAnalytics';
import './BulkUpdateIngredientsModal.css';

const fmtEur = (n) => {
  const num = Number(n);
  if (!Number.isFinite(num)) return '—';
  return `${num.toFixed(2).replace('.', ',')} €`;
};

export default function BulkUpdateIngredientsModal({
  selectedIngredients = [],
  providers = [],
  categories = [],
  onClose,
  onApplied,
}) {
  const { externalCatalogsConfig } = useAppSettings();
  const catalogs = useMemo(
    () => externalCatalogsConfig?.catalogs || [],
    [externalCatalogsConfig]
  );

  const [activeTab, setActiveTab] = useState('sync'); // 'sync' | 'fields' | 'status'
  const [confirmStep, setConfirmStep] = useState(false);
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState('');

  // ── Mode A: Sincronización Automática desde Catálogo / Historial ─────────
  const [scanning, setScanning] = useState(false);
  const [scanDone, setScanDone] = useState(false);
  const [scanNotice, setScanNotice] = useState('');
  const [syncRows, setSyncRows] = useState([]); // { ingredient, matched, source, newPrice, newFormat, newUnit, newQty, newWaste, providerId, providerName, checked }

  // ── Mode B: Edición Masiva de Campos Comunes ─────────────────────────────
  const [enabledFields, setEnabledFields] = useState({
    provider: false,
    category: false,
    location: false,
    format: false,
    price: false,
    waste: false,
    stockMode: false,
  });
  const [fieldValues, setFieldValues] = useState({
    provider_id: '',
    category_id: '',
    subcategory_id: '',
    storage_location: '',
    purchase_format: '',
    purchase_price: '',
    waste_percentage: '',
    stock_mode: 'auto',
  });
  const [subcategories, setSubcategories] = useState([]);

  // ── Mode C: Estados y Alertas en Lote ────────────────────────────────────
  const [statusAction, setStatusAction] = useState('clear_allergens'); // 'clear_allergens' | 'flag_allergens' | ''

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape' && !applying) onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, applying]);

  // Cargar subcategorías si existe la tabla
  useEffect(() => {
    let cancelled = false;
    supabase
      .from('ingredient_subcategories')
      .select('id, name, category_id')
      .order('name')
      .then(({ data }) => {
        if (!cancelled && Array.isArray(data)) setSubcategories(data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const filteredSubcategories = useMemo(() => {
    if (!fieldValues.category_id) return subcategories;
    return subcategories.filter((s) => s.category_id === fieldValues.category_id);
  }, [subcategories, fieldValues.category_id]);

  // Escaneo de catálogos externos + historial de precios
  const runAutoLookup = useCallback(async () => {
    if (!selectedIngredients.length) return;
    setScanning(true);
    setScanDone(false);
    setScanNotice('');
    setApplyError('');

    try {
      const selectedIds = selectedIngredients.map((i) => i.id);

      // 1. Consultar catálogos externos en paralelo (tolerante a fallos si una hoja es privada)
      const catalogResults = await Promise.all(
        catalogs.map(async (cat) => {
          try {
            const { data, error } = await supabase.functions.invoke('sheets-sync', {
              body: {
                action: 'fetch_external_catalog',
                catalogId: cat.id,
                spreadsheetId: cat.spreadsheetId,
                sheetName: cat.sheetName,
              },
            });
            if (error || !data?.ok || !Array.isArray(data.items)) {
              return { catalog: cat, items: [], ok: false };
            }
            return { catalog: cat, items: data.items, ok: true };
          } catch {
            return { catalog: cat, items: [], ok: false };
          }
        })
      );

      const loadedCatalogCount = catalogResults.filter((r) => r.ok).length;
      if (loadedCatalogCount < catalogResults.length) {
        const failedNames = catalogResults
          .filter((r) => !r.ok)
          .map((r) => r.catalog.providerName)
          .join(', ');
        setScanNotice(
          `No se pudo leer el catálogo externo de: ${failedNames}. Se usó el resto de catálogos y el historial local.`
        );
      }

      // 2. Consultar último registro válido en ingredient_price_history
      const { data: historyData } = await supabase
        .from('ingredient_price_history')
        .select('ingredient_id, provider_id, new_purchase_price, changed_at')
        .in('ingredient_id', selectedIds)
        .gt('new_purchase_price', 0)
        .order('changed_at', { ascending: false });

      const latestHistoryByIng = new Map();
      for (const h of historyData || []) {
        if (!latestHistoryByIng.has(h.ingredient_id)) {
          latestHistoryByIng.set(h.ingredient_id, h);
        }
      }

      // 3. Resolver coincidencia por prioridad: Catálogo externo -> Historial
      const rows = selectedIngredients.map((ing) => {
        const sku = String(ing.supplier_sku || ing.provider_product_code || '')
          .trim()
          .toLowerCase();
        const nameNorm = normalizeText(ing.name);

        let found = null;

        // Prioridad 1: Catálogos externos (SKU primero, luego nombre normalizado)
        for (const cr of catalogResults) {
          if (!cr.ok) continue;
          const bySku = sku
            ? cr.items.find((it) => String(it.supplierSku || '').trim().toLowerCase() === sku)
            : null;
          const byName =
            !bySku && nameNorm
              ? cr.items.find((it) => normalizeText(it.nameEs) === nameNorm)
              : null;
          const matchItem = bySku || byName;
          if (matchItem && Number(matchItem.purchasePrice) > 0) {
            const parsedFmt = parseExternalFormat({
              unitRaw: matchItem.unitRaw,
              qtyPerFormat: matchItem.qtyPerFormat,
              formatRaw: matchItem.formatRaw,
              purchasePrice: matchItem.purchasePrice,
            });
            const provObj = providers.find((p) => {
              const pn = normalizeText(p.name);
              const target = normalizeText(cr.catalog.providerName);
              return (
                pn === target ||
                (target.includes('comminport') && pn.includes('cominport')) ||
                (target.includes('tokio') && pn.includes('tokyo')) ||
                (target.includes('ramirez') && pn.includes('ramirez'))
              );
            });
            found = {
              ingredient: ing,
              matched: true,
              source: `Catálogo ${cr.catalog.providerName}`,
              sourceType: 'catalog',
              newPrice: Number(matchItem.purchasePrice),
              newFormatLabel: matchItem.formatRaw || `${parsedFmt.qty} ${parsedFmt.unit}`,
              parsedUnit: parsedFmt.unit,
              parsedQty: parsedFmt.qty,
              newWaste:
                matchItem.wastePct !== null && matchItem.wastePct !== undefined
                  ? Number(matchItem.wastePct)
                  : null,
              providerId: provObj?.id || null,
              providerName: provObj?.name || cr.catalog.providerName,
              checked: true,
            };
            break;
          }
        }

        // Prioridad 2: Último precio en ingredient_price_history
        if (!found && latestHistoryByIng.has(ing.id)) {
          const h = latestHistoryByIng.get(ing.id);
          const dateLabel = h.changed_at
            ? new Date(h.changed_at).toLocaleDateString('es-ES')
            : '';
          found = {
            ingredient: ing,
            matched: true,
            source: dateLabel ? `Historial (${dateLabel})` : 'Historial',
            sourceType: 'history',
            newPrice: Number(h.new_purchase_price),
            newFormatLabel: ing.purchase_format ? `${ing.purchase_format}` : '—',
            parsedUnit: null,
            parsedQty: null,
            newWaste: null,
            providerId: h.provider_id || null,
            providerName: null,
            checked: Number(h.new_purchase_price) !== Number(ing.purchase_price || 0),
          };
        }

        return (
          found || {
            ingredient: ing,
            matched: false,
            source: 'Sin coincidencia',
            sourceType: 'none',
            newPrice: null,
            newFormatLabel: '—',
            checked: false,
          }
        );
      });

      setSyncRows(rows);
      setScanDone(true);
    } catch (err) {
      setApplyError(err?.message || 'Error al buscar precios actualizados.');
    } finally {
      setScanning(false);
    }
  }, [selectedIngredients, catalogs, providers]);

  const toggleSyncRow = (id) => {
    setSyncRows((prev) =>
      prev.map((r) => (r.ingredient.id === id ? { ...r, checked: !r.checked } : r))
    );
  };

  const selectedSyncRows = useMemo(
    () => syncRows.filter((r) => r.matched && r.checked),
    [syncRows]
  );

  const toggleField = (key) => {
    setEnabledFields((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // Construir resumen de confirmación
  const confirmationSummary = useMemo(() => {
    if (activeTab === 'sync') {
      return {
        count: selectedSyncRows.length,
        lines: selectedSyncRows.slice(0, 12).map((r) =>
          `${r.ingredient.name}: ${fmtEur(r.ingredient.purchase_price)} → ${fmtEur(r.newPrice)} (${r.source})`
        ),
        extra: selectedSyncRows.length > 12 ? selectedSyncRows.length - 12 : 0,
      };
    }

    if (activeTab === 'fields') {
      const lines = [];
      if (enabledFields.provider) {
        const p = providers.find((x) => x.id === fieldValues.provider_id);
        lines.push(`Proveedor → ${p?.name || 'Sin proveedor'}`);
      }
      if (enabledFields.category) {
        const c = categories.find((x) => x.id === fieldValues.category_id);
        const s = subcategories.find((x) => x.id === fieldValues.subcategory_id);
        lines.push(`Categoría → ${c?.name || 'Sin categoría'}${s ? ` / ${s.name}` : ''}`);
      }
      if (enabledFields.location) {
        lines.push(`Ubicación → ${fieldValues.storage_location || 'Sin ubicación'}`);
      }
      if (enabledFields.format) {
        lines.push(`Formato de compra → ${fieldValues.purchase_format || '—'}`);
      }
      if (enabledFields.price) {
        lines.push(`Precio de compra → ${fmtEur(fieldValues.purchase_price)}`);
      }
      if (enabledFields.waste) {
        lines.push(`% Merma → ${Number(fieldValues.waste_percentage || 0)}%`);
      }
      if (enabledFields.stockMode) {
        lines.push(`Modo de stock → ${fieldValues.stock_mode === 'manual' ? 'Manual' : 'Automático'}`);
      }
      return {
        count: lines.length > 0 ? selectedIngredients.length : 0,
        lines,
        extra: 0,
      };
    }

    if (activeTab === 'status') {
      if (!statusAction) return { count: 0, lines: [], extra: 0 };
      const label =
        statusAction === 'clear_allergens'
          ? 'Limpiar / validar alerta «Revisar etiqueta» (allergens_reviewed = true)'
          : 'Marcar alerta «Revisar etiqueta» como pendiente (allergens_reviewed = false)';
      return {
        count: selectedIngredients.length,
        lines: [label],
        extra: 0,
      };
    }

    return { count: 0, lines: [], extra: 0 };
  }, [
    activeTab,
    selectedSyncRows,
    enabledFields,
    fieldValues,
    providers,
    categories,
    subcategories,
    statusAction,
    selectedIngredients.length,
  ]);

  const canProceedToConfirm = confirmationSummary.count > 0;

  const handleConfirmApply = async () => {
    setApplying(true);
    setApplyError('');
    try {
      let updatedCount = 0;
      const ids = selectedIngredients.map((i) => i.id);

      if (activeTab === 'sync') {
        for (const r of selectedSyncRows) {
          const patch = {
            purchase_price: r.newPrice,
          };
          if (r.sourceType === 'catalog' && r.parsedUnit && r.parsedQty) {
            const unitFields = toDbIngredientUnits(r.parsedUnit, r.parsedQty);
            patch.purchase_format = unitFields.purchase_format;
            patch.calculation_type = unitFields.calculation_type;
            patch.unit_id = unitFields.unit_id;
          }
          if (r.sourceType === 'catalog' && r.newWaste !== null) {
            patch.waste_percentage = r.newWaste;
          }
          if (r.providerId && r.sourceType === 'catalog') {
            patch.provider_id = r.providerId;
            patch.provider = r.providerName;
          }
          const { error } = await supabase
            .from('ingredients')
            .update(patch)
            .eq('id', r.ingredient.id);
          if (error) throw error;
          updatedCount += 1;
        }
      } else if (activeTab === 'fields') {
        const patch = {};
        if (enabledFields.provider) {
          const p = providers.find((x) => x.id === fieldValues.provider_id);
          patch.provider_id = fieldValues.provider_id || null;
          patch.provider = p?.name || null;
        }
        if (enabledFields.category) {
          patch.category_id = fieldValues.category_id || null;
          if (fieldValues.subcategory_id) {
            patch.subcategory_id = fieldValues.subcategory_id;
          }
        }
        if (enabledFields.location) {
          patch.storage_location = fieldValues.storage_location || null;
        }
        if (enabledFields.format) {
          const fNum = parseFloat(String(fieldValues.purchase_format).replace(',', '.'));
          if (!Number.isFinite(fNum) || fNum <= 0) {
            throw new Error('Introduce un formato de compra numérico válido (> 0).');
          }
          patch.purchase_format = fNum;
        }
        if (enabledFields.price) {
          const pNum = parseFloat(String(fieldValues.purchase_price).replace(',', '.'));
          if (!Number.isFinite(pNum) || pNum < 0) {
            throw new Error('Introduce un precio de compra válido (≥ 0).');
          }
          patch.purchase_price = pNum;
        }
        if (enabledFields.waste) {
          const wNum = parseFloat(String(fieldValues.waste_percentage).replace(',', '.'));
          if (!Number.isFinite(wNum) || wNum < 0 || wNum >= 100) {
            throw new Error('Introduce un % de merma válido (0 – 99).');
          }
          patch.waste_percentage = wNum;
        }
        if (enabledFields.stockMode) {
          patch.stock_mode = fieldValues.stock_mode;
        }

        const { error } = await supabase
          .from('ingredients')
          .update(patch)
          .in('id', ids);
        if (error) throw error;
        updatedCount = ids.length;
      } else if (activeTab === 'status') {
        const patch =
          statusAction === 'clear_allergens'
            ? { allergens_reviewed: true }
            : { allergens_reviewed: false };
        const { error } = await supabase
          .from('ingredients')
          .update(patch)
          .in('id', ids);
        if (error) throw error;
        updatedCount = ids.length;
      }

      // Disparar drenaje asíncrono hacia Google Sheets
      Promise.resolve(supabase.rpc('trigger_manual_sheets_sync', { p_mode: 'drain' })).catch(
        () => {}
      );

      await onApplied?.(updatedCount);
    } catch (err) {
      setApplyError(err?.message || 'No se pudieron aplicar los cambios.');
      setApplying(false);
    }
  };

  return createPortal(
    <div
      className="bui-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Actualizar insumos en lote"
      onClick={() => !applying && onClose?.()}
    >
      <div className="bui-dialog" onClick={(e) => e.stopPropagation()}>
        <header className="bui-header">
          <div className="bui-title-wrap">
            <div className="bui-title-icon">
              <Sparkles size={20} />
            </div>
            <div>
              <h2 className="bui-title">Actualizar en lote</h2>
              <p className="bui-subtitle">
                {selectedIngredients.length}{' '}
                {selectedIngredients.length === 1 ? 'insumo seleccionado' : 'insumos seleccionados'}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="bui-close-btn"
            onClick={() => !applying && onClose?.()}
            disabled={applying}
            aria-label="Cerrar"
          >
            <X size={18} />
          </button>
        </header>

        {!confirmStep && (
          <div className="bui-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'sync'}
              className={`bui-tab-btn ${activeTab === 'sync' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('sync')}
            >
              <RefreshCw size={15} />
              <span>Catálogo / Historial</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'fields'}
              className={`bui-tab-btn ${activeTab === 'fields' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('fields')}
            >
              <SlidersHorizontal size={15} />
              <span>Campos comunes</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'status'}
              className={`bui-tab-btn ${activeTab === 'status' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('status')}
            >
              <ShieldCheck size={15} />
              <span>Estados y alertas</span>
            </button>
          </div>
        )}

        <div className="bui-body">
          {applyError && (
            <div className="bui-warn-banner">
              <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{applyError}</span>
            </div>
          )}

          {confirmStep ? (
            <div className="bui-summary-box">
              <div className="bui-summary-count">
                Se modificarán exactamente {confirmationSummary.count}{' '}
                {confirmationSummary.count === 1 ? 'insumo' : 'insumos'}
              </div>
              <ul className="bui-summary-list">
                {confirmationSummary.lines.map((line, idx) => (
                  <li key={idx}>{line}</li>
                ))}
                {confirmationSummary.extra > 0 && (
                  <li>… y {confirmationSummary.extra} insumos más.</li>
                )}
              </ul>
              <div className="bui-info-banner" style={{ marginTop: 14, marginBottom: 0 }}>
                <Info size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                <span>
                  Los triggers de Supabase recalcularán <strong>net_cost_per_unit</strong>,
                  registrarán las variaciones de precio en el historial y encolarán la
                  sincronización hacia Google Sheets.
                </span>
              </div>
            </div>
          ) : activeTab === 'sync' ? (
            <>
              <div className="bui-info-banner">
                <Info size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                <span>
                  Busca precios y formatos actualizados en los catálogos externos configurados (
                  {catalogs.map((c) => c.providerName).join(', ') || 'ninguno'}) y, si no hay
                  coincidencia, en el último registro de <code>ingredient_price_history</code>.
                </span>
              </div>

              {scanNotice && (
                <div className="bui-warn-banner">
                  <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>{scanNotice}</span>
                </div>
              )}

              <div className="bui-sync-toolbar">
                <button
                  type="button"
                  className="bui-btn-secondary"
                  onClick={runAutoLookup}
                  disabled={scanning}
                >
                  {scanning ? (
                    <Loader2 size={15} className="animate-spin" />
                  ) : (
                    <RefreshCw size={15} />
                  )}
                  <span>{scanDone ? 'Volver a buscar precios' : 'Buscar precios actualizados'}</span>
                </button>
                {scanDone && (
                  <span style={{ fontSize: '0.82rem', color: '#475569', fontWeight: 700 }}>
                    {selectedSyncRows.length} de {syncRows.filter((r) => r.matched).length} coincidencias seleccionadas
                  </span>
                )}
              </div>

              {!scanDone && !scanning && (
                <div className="bui-empty">
                  Pulsa <strong>Buscar precios actualizados</strong> para generar la vista previa
                  antes de aplicar cambios.
                </div>
              )}

              {scanDone && (
                <div className="bui-table-scroll">
                  <table className="bui-table">
                    <thead>
                      <tr>
                        <th style={{ width: 34 }} />
                        <th>Insumo</th>
                        <th>Precio actual</th>
                        <th>Precio encontrado</th>
                        <th>Formato</th>
                        <th>Fuente</th>
                      </tr>
                    </thead>
                    <tbody>
                      {syncRows.map((r) => (
                        <tr key={r.ingredient.id} className={r.matched ? 'is-matched' : ''}>
                          <td>
                            <input
                              type="checkbox"
                              disabled={!r.matched}
                              checked={Boolean(r.matched && r.checked)}
                              onChange={() => toggleSyncRow(r.ingredient.id)}
                            />
                          </td>
                          <td style={{ fontWeight: 700 }}>{r.ingredient.name}</td>
                          <td>{fmtEur(r.ingredient.purchase_price)}</td>
                          <td style={{ fontWeight: 800 }}>
                            {r.matched ? fmtEur(r.newPrice) : '—'}
                          </td>
                          <td>{r.newFormatLabel}</td>
                          <td>
                            <span
                              className={`bui-source-badge ${
                                r.sourceType === 'history'
                                  ? 'is-history'
                                  : r.sourceType === 'none'
                                    ? 'is-none'
                                    : ''
                              }`}
                            >
                              {r.source}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          ) : activeTab === 'fields' ? (
            <div className="bui-fields-grid">
              <p style={{ margin: '0 0 6px', fontSize: '0.82rem', color: '#64748b' }}>
                Marca solo los campos que quieras sobrescribir. Los campos sin marcar permanecerán
                intactos.
              </p>

              {/* Proveedor */}
              <div className={`bui-field-row ${enabledFields.provider ? 'is-enabled' : ''}`}>
                <label className="bui-field-head">
                  <input
                    type="checkbox"
                    checked={enabledFields.provider}
                    onChange={() => toggleField('provider')}
                  />
                  <span>Proveedor</span>
                </label>
                {enabledFields.provider && (
                  <div className="bui-field-control">
                    <select
                      className="bui-select"
                      value={fieldValues.provider_id}
                      onChange={(e) =>
                        setFieldValues((p) => ({ ...p, provider_id: e.target.value }))
                      }
                    >
                      <option value="">— Sin proveedor —</option>
                      {providers.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {/* Categoría y Subcategoría */}
              <div className={`bui-field-row ${enabledFields.category ? 'is-enabled' : ''}`}>
                <label className="bui-field-head">
                  <input
                    type="checkbox"
                    checked={enabledFields.category}
                    onChange={() => toggleField('category')}
                  />
                  <span>Categoría y Subcategoría</span>
                </label>
                {enabledFields.category && (
                  <div className="bui-field-control is-2col">
                    <select
                      className="bui-select"
                      value={fieldValues.category_id}
                      onChange={(e) =>
                        setFieldValues((p) => ({
                          ...p,
                          category_id: e.target.value,
                          subcategory_id: '',
                        }))
                      }
                    >
                      <option value="">— Sin categoría —</option>
                      {categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                    <select
                      className="bui-select"
                      value={fieldValues.subcategory_id}
                      onChange={(e) =>
                        setFieldValues((p) => ({ ...p, subcategory_id: e.target.value }))
                      }
                      disabled={filteredSubcategories.length === 0}
                    >
                      <option value="">— Mantener / Sin subcategoría —</option>
                      {filteredSubcategories.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {/* Ubicación */}
              <div className={`bui-field-row ${enabledFields.location ? 'is-enabled' : ''}`}>
                <label className="bui-field-head">
                  <input
                    type="checkbox"
                    checked={enabledFields.location}
                    onChange={() => toggleField('location')}
                  />
                  <span>Ubicación de almacenaje</span>
                </label>
                {enabledFields.location && (
                  <div className="bui-field-control">
                    <div className="bui-chip-row">
                      {STORAGE_LOCATIONS.map((loc) => (
                        <button
                          key={loc}
                          type="button"
                          className={`bui-chip ${fieldValues.storage_location === loc ? 'is-active' : ''}`}
                          onClick={() =>
                            setFieldValues((p) => ({ ...p, storage_location: loc }))
                          }
                        >
                          {loc}
                        </button>
                      ))}
                    </div>
                    <input
                      type="text"
                      className="bui-input"
                      placeholder="Ubicación personalizada..."
                      value={fieldValues.storage_location}
                      onChange={(e) =>
                        setFieldValues((p) => ({ ...p, storage_location: e.target.value }))
                      }
                    />
                  </div>
                )}
              </div>

              {/* Formato de compra */}
              <div className={`bui-field-row ${enabledFields.format ? 'is-enabled' : ''}`}>
                <label className="bui-field-head">
                  <input
                    type="checkbox"
                    checked={enabledFields.format}
                    onChange={() => toggleField('format')}
                  />
                  <span>Formato de compra (g / ml / ud)</span>
                </label>
                {enabledFields.format && (
                  <div className="bui-field-control">
                    <input
                      type="number"
                      step="any"
                      min="0.001"
                      className="bui-input"
                      placeholder="Ej. 1000 (para 1 kg / 1 L) o 24 (uds)"
                      value={fieldValues.purchase_format}
                      onChange={(e) =>
                        setFieldValues((p) => ({ ...p, purchase_format: e.target.value }))
                      }
                    />
                  </div>
                )}
              </div>

              {/* Precio de compra */}
              <div className={`bui-field-row ${enabledFields.price ? 'is-enabled' : ''}`}>
                <label className="bui-field-head">
                  <input
                    type="checkbox"
                    checked={enabledFields.price}
                    onChange={() => toggleField('price')}
                  />
                  <span>Precio de compra (€)</span>
                </label>
                {enabledFields.price && (
                  <div className="bui-field-control">
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      className="bui-input"
                      placeholder="Ej. 12.50"
                      value={fieldValues.purchase_price}
                      onChange={(e) =>
                        setFieldValues((p) => ({ ...p, purchase_price: e.target.value }))
                      }
                    />
                  </div>
                )}
              </div>

              {/* % Merma */}
              <div className={`bui-field-row ${enabledFields.waste ? 'is-enabled' : ''}`}>
                <label className="bui-field-head">
                  <input
                    type="checkbox"
                    checked={enabledFields.waste}
                    onChange={() => toggleField('waste')}
                  />
                  <span>% Merma</span>
                </label>
                {enabledFields.waste && (
                  <div className="bui-field-control">
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      max="99"
                      className="bui-input"
                      placeholder="Ej. 0 o 10"
                      value={fieldValues.waste_percentage}
                      onChange={(e) =>
                        setFieldValues((p) => ({ ...p, waste_percentage: e.target.value }))
                      }
                    />
                  </div>
                )}
              </div>

              {/* Modo de stock */}
              <div className={`bui-field-row ${enabledFields.stockMode ? 'is-enabled' : ''}`}>
                <label className="bui-field-head">
                  <input
                    type="checkbox"
                    checked={enabledFields.stockMode}
                    onChange={() => toggleField('stockMode')}
                  />
                  <span>Modo de stock</span>
                </label>
                {enabledFields.stockMode && (
                  <div className="bui-field-control">
                    <select
                      className="bui-select"
                      value={fieldValues.stock_mode}
                      onChange={(e) =>
                        setFieldValues((p) => ({ ...p, stock_mode: e.target.value }))
                      }
                    >
                      <option value="auto">Automático (descuenta por TPV/recetas)</option>
                      <option value="manual">Manual</option>
                    </select>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="bui-status-cards">
              <button
                type="button"
                className={`bui-status-card ${statusAction === 'clear_allergens' ? 'is-active' : ''}`}
                onClick={() => setStatusAction('clear_allergens')}
              >
                <CheckCircle2
                  size={20}
                  color={statusAction === 'clear_allergens' ? '#059669' : '#94a3b8'}
                  style={{ flexShrink: 0, marginTop: 2 }}
                />
                <div>
                  <h4>Validar / limpiar alerta «Revisar etiqueta»</h4>
                  <p>
                    Marca <code>allergens_reviewed = true</code> en los {selectedIngredients.length}{' '}
                    insumos seleccionados para retirar la etiqueta amarilla de revisión.
                  </p>
                </div>
              </button>

              <button
                type="button"
                className={`bui-status-card ${statusAction === 'flag_allergens' ? 'is-active' : ''}`}
                onClick={() => setStatusAction('flag_allergens')}
              >
                <AlertTriangle
                  size={20}
                  color={statusAction === 'flag_allergens' ? '#d97706' : '#94a3b8'}
                  style={{ flexShrink: 0, marginTop: 2 }}
                />
                <div>
                  <h4>Marcar alerta «Revisar etiqueta» como pendiente</h4>
                  <p>
                    Marca <code>allergens_reviewed = false</code> en los{' '}
                    {selectedIngredients.length} insumos seleccionados para volver a revisarlos.
                  </p>
                </div>
              </button>
            </div>
          )}
        </div>

        <footer className="bui-footer">
          {confirmStep ? (
            <>
              <button
                type="button"
                className="bui-btn-secondary"
                disabled={applying}
                onClick={() => setConfirmStep(false)}
              >
                <ArrowLeft size={15} />
                <span>Volver</span>
              </button>
              <button
                type="button"
                className="bui-btn-primary"
                disabled={applying}
                onClick={handleConfirmApply}
              >
                {applying ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : (
                  <CheckCircle2 size={16} />
                )}
                <span>Confirmar y aplicar cambios</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="bui-btn-secondary"
                onClick={() => onClose?.()}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="bui-btn-primary"
                disabled={!canProceedToConfirm}
                onClick={() => {
                  setApplyError('');
                  setConfirmStep(true);
                }}
              >
                <CheckCircle2 size={16} />
                <span>
                  Revisar cambios ({confirmationSummary.count})
                </span>
              </button>
            </>
          )}
        </footer>
      </div>
    </div>,
    document.body
  );
}
