import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useLanguage } from '../../i18n/LanguageContext';
import {
  X,
  Download,
  RefreshCw,
  Search,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  ExternalLink,
  Upload,
  Check,
  ArrowRight,
  ArrowLeft,
  Sparkles,
  Image as ImageIcon,
  Camera,
  RotateCcw,
} from 'lucide-react';
import { supabase } from '../../lib/supabaseClient';
import { useAppSettings } from '../../hooks/useAppSettings';
import {
  parseExternalFormat,
  computeCatalogPreviewNetCost,
  toDbIngredientUnits,
  matchExistingIngredient,
  guessCategoryId,
  parseExternalCatalogCsv,
  normalizeText,
} from '../../utils/externalCatalogParser';
import './ImportExternalCatalogModal.css';

const fmtEur = (n) => `${Number(n || 0).toFixed(2).replace('.', ',')} €`;

export default function ImportExternalCatalogModal({
  ingredients = [],
  providers = [],
  categories = [],
  onClose,
  onImported,
}) {
  const { t, isJa } = useLanguage();
  const { externalCatalogsConfig } = useAppSettings();
  const catalogs = useMemo(
    () => externalCatalogsConfig?.catalogs || [],
    [externalCatalogsConfig]
  );

  const [activeCatalogId, setActiveCatalogId] = useState(() => catalogs[0]?.id || 'comminport');
  const [step, setStep] = useState('browse'); // 'browse' | 'review'
  const [loading, setLoading] = useState(false);
  const [catalogCache, setCatalogCache] = useState({}); // { [catalogId]: { items, source, sheetName, error, needsAccess, spreadsheetUrl } }
  const [searchTerm, setSearchTerm] = useState('');
  const [sectionFilter, setSectionFilter] = useState('ALL');
  const [showOnlyNew, setShowOnlyNew] = useState(false);
  const [showOnlyWithPhoto, setShowOnlyWithPhoto] = useState(false);
  const [brokenPhotos, setBrokenPhotos] = useState({});
  const [lightboxPhoto, setLightboxPhoto] = useState(null);
  // Map of rowKey -> { row, mode: 'create' | 'update', existingId, existingImageUrl, edit: { name, category_id, formatRaw, purchasePrice, unit, qty, wastePct, includePhoto } }
  const [selectedMap, setSelectedMap] = useState({});
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState('');
  const [importResult, setImportResult] = useState(null);

  const activeCatalog = useMemo(
    () => catalogs.find((c) => c.id === activeCatalogId) || catalogs[0],
    [catalogs, activeCatalogId]
  );

  // Resolver provider_id real en Supabase para el catálogo activo
  const matchedProvider = useMemo(() => {
    if (!activeCatalog) return null;
    const targetNorm = normalizeText(activeCatalog.providerName);
    return (
      (providers || []).find((p) => {
        const pn = normalizeText(p.name);
        return (
          pn === targetNorm ||
          (targetNorm.includes('comminport') && pn.includes('cominport')) ||
          (targetNorm.includes('tokio') && pn.includes('tokyo')) ||
          (targetNorm.includes('exclusivas') && pn.includes('exclusivas')) ||
          (targetNorm.includes('ramirez') && pn.includes('ramirez'))
        );
      }) || null
    );
  }, [activeCatalog, providers]);

  const fetchCatalog = useCallback(
    async (catalogObj, force = false) => {
      if (!catalogObj?.id) return;
      if (!force && catalogCache[catalogObj.id]?.items?.length > 0) return;

      setLoading(true);
      try {
        const { data, error } = await supabase.functions.invoke('sheets-sync', {
          body: {
            action: 'fetch_external_catalog',
            catalogId: catalogObj.id,
            spreadsheetId: catalogObj.spreadsheetId,
            sheetName: catalogObj.sheetName,
          },
        });

        if (error) throw error;

        if (!data?.ok) {
          setCatalogCache((prev) => ({
            ...prev,
            [catalogObj.id]: {
              items: [],
              needsAccess: Boolean(data?.needsAccess),
              spreadsheetUrl:
                data?.spreadsheetUrl ||
                `https://docs.google.com/spreadsheets/d/${catalogObj.spreadsheetId}/edit`,
              error: data?.error || 'No se pudo cargar el catálogo desde Google Sheets.',
              diagnostics: data?.diagnostics || [],
            },
          }));
          return;
        }

        setCatalogCache((prev) => ({
          ...prev,
          [catalogObj.id]: {
            items: Array.isArray(data.items) ? data.items : [],
            source: data.source || 'live',
            sheetName: data.sheetName || catalogObj.sheetName,
            spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${catalogObj.spreadsheetId}/edit`,
            error: null,
            needsAccess: false,
          },
        }));
      } catch (err) {
        const rawMsg = String(err?.message || '');
        const friendlyError =
          rawMsg.includes('Failed to send a request') || rawMsg.includes('Failed to fetch')
            ? 'No se pudo conectar con el servidor de catálogos. Comprueba tu conexión a Internet y pulsa «Reintentar lectura».'
            : rawMsg || 'No se pudo cargar el catálogo en este momento.';
        setCatalogCache((prev) => ({
          ...prev,
          [catalogObj.id]: {
            items: [],
            needsAccess: true,
            spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${catalogObj.spreadsheetId}/edit`,
            error: friendlyError,
          },
        }));
      } finally {
        setLoading(false);
      }
    },
    [catalogCache]
  );

  useEffect(() => {
    if (activeCatalog) {
      fetchCatalog(activeCatalog, false);
    }
    setSearchTerm('');
    setSectionFilter('ALL');
    setStep('browse');
    setImportResult(null);
  }, [activeCatalog?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') {
        if (lightboxPhoto) {
          setLightboxPhoto(null);
        } else if (!importing) {
          onClose?.();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, importing, lightboxPhoto]);

  const activeData = catalogCache[activeCatalog?.id] || { items: [] };

  // Enriquecer cada fila con detección de duplicados + parser inteligente de formato
  const enrichedItems = useMemo(() => {
    return (activeData.items || []).map((row) => {
      const rowKey = `${activeCatalog?.id}:${row.rowNumber}:${row.supplierSku || row.nameEs}`;
      const { match, matchType } = matchExistingIngredient(
        row,
        ingredients,
        matchedProvider?.id || null
      );
      const parsedFmt = parseExternalFormat({
        unitRaw: row.unitRaw,
        qtyPerFormat: row.qtyPerFormat,
        formatRaw: row.formatRaw,
        purchasePrice: row.purchasePrice,
      });
      return {
        ...row,
        rowKey,
        existingMatch: match,
        matchType,
        parsedUnit: parsedFmt.unit,
        parsedQty: parsedFmt.qty,
        inferredFormat: parsedFmt.inferred,
      };
    });
  }, [activeData.items, activeCatalog?.id, ingredients, matchedProvider?.id]);

  const sections = useMemo(() => {
    const set = new Set();
    for (const item of enrichedItems) {
      if (item.section) set.add(item.section);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es'));
  }, [enrichedItems]);

  const withPhotoCount = useMemo(
    () => enrichedItems.filter((item) => Boolean(item.photo_url)).length,
    [enrichedItems]
  );

  const filteredItems = useMemo(() => {
    const q = normalizeText(searchTerm);
    return enrichedItems.filter((item) => {
      if (sectionFilter !== 'ALL' && item.section !== sectionFilter) return false;
      if (showOnlyNew && item.existingMatch) return false;
      if (showOnlyWithPhoto && !item.photo_url) return false;
      if (!q) return true;
      return (
        normalizeText(item.nameEs).includes(q) ||
        normalizeText(item.nameJp).includes(q) ||
        normalizeText(item.supplierSku).includes(q) ||
        normalizeText(item.section).includes(q) ||
        normalizeText(item.subgroup).includes(q)
      );
    });
  }, [enrichedItems, searchTerm, sectionFilter, showOnlyNew, showOnlyWithPhoto]);

  const toggleItemSelection = (item) => {
    setSelectedMap((prev) => {
      const next = { ...prev };
      if (next[item.rowKey]) {
        delete next[item.rowKey];
        return next;
      }
      const isUpdate = Boolean(item.existingMatch);
      next[item.rowKey] = {
        rowKey: item.rowKey,
        catalogId: activeCatalog?.id,
        providerId: matchedProvider?.id || null,
        providerName: matchedProvider?.name || activeCatalog?.providerName || '',
        mode: isUpdate ? 'update' : 'create',
        existingId: item.existingMatch?.id || null,
        existingName: item.existingMatch?.name || '',
        existingImageUrl: (item.existingMatch?.image_url || '').trim(),
        existingPrice: Number(item.existingMatch?.purchase_price || 0),
        row: item,
        edit: {
          name: isUpdate ? item.existingMatch.name : item.nameEs,
          category_id: isUpdate
            ? item.existingMatch.category_id || guessCategoryId(item.section, categories)
            : guessCategoryId(item.section, categories),
          storage_location: isUpdate ? item.existingMatch.storage_location || '' : '',
          formatRaw: item.formatRaw || '',
          purchasePrice:
            item.purchasePrice !== null && item.purchasePrice !== undefined
              ? String(item.purchasePrice)
              : isUpdate && item.existingMatch.purchase_price
                ? String(item.existingMatch.purchase_price)
                : '',
          unit: item.parsedUnit || 'KG',
          qty: String(item.parsedQty || 1),
          wastePct:
            item.wastePct !== null && item.wastePct !== undefined
              ? String(item.wastePct)
              : isUpdate
                ? String(item.existingMatch.waste_percentage || 0)
                : '0',
          includePhoto: Boolean(item.photo_url),
        },
      };
      return next;
    });
  };

  const selectedEntries = useMemo(() => Object.values(selectedMap), [selectedMap]);
  const selectedNewCount = selectedEntries.filter((e) => e.mode === 'create').length;
  const selectedUpdateCount = selectedEntries.filter((e) => e.mode === 'update').length;

  const updateSelectedEditField = (rowKey, field, value) => {
    setSelectedMap((prev) => {
      const target = prev[rowKey];
      if (!target) return prev;
      return {
        ...prev,
        [rowKey]: {
          ...target,
          edit: {
            ...target.edit,
            [field]: value,
          },
        },
      };
    });
  };

  const handleManualCsvUpload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeCatalog) return;
    try {
      const text = await file.text();
      const parsed = parseExternalCatalogCsv(text);
      setCatalogCache((prev) => ({
        ...prev,
        [activeCatalog.id]: {
          items: parsed,
          source: 'csv_local',
          sheetName: file.name,
          spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${activeCatalog.spreadsheetId}/edit`,
          error: null,
          needsAccess: false,
        },
      }));
    } catch (err) {
      alert('No se pudo leer el CSV: ' + (err?.message || 'Error'));
    }
  };

  const resolveStoredPhotoUrl = async (photoUrl, sku) => {
    if (!photoUrl) return null;
    try {
      const { data, error } = await supabase.functions.invoke('sheets-sync', {
        body: {
          action: 'upload_external_photo',
          photoUrl,
          sku: sku || '',
        },
      });
      if (!error && data?.ok && data?.publicUrl) {
        return data.publicUrl;
      }
      if (data?.fallbackUrl) return data.fallbackUrl;
    } catch {
      // Respaldo seguro: guardar la photo_url normalizada si falla la descarga remota
    }
    return photoUrl;
  };

  const handleConfirmImport = async () => {
    if (importing || selectedEntries.length === 0) return;
    setImporting(true);
    setImportProgress('');
    setImportResult(null);

    try {
      let createdCount = 0;
      let updatedCount = 0;

      // 0. Descargar y subir a Supabase Storage las fotos de los artículos que lo requieran (en lotes de 4)
      const photoTargets = selectedEntries.filter((entry) => {
        if (!entry.row?.photo_url || entry.edit?.includePhoto === false) return false;
        if (entry.mode === 'update' && entry.existingImageUrl) return false; // Respetar foto existente
        return true;
      });

      const resolvedPhotoMap = new Map();
      if (photoTargets.length > 0) {
        const CONCURRENCY = 4;
        for (let i = 0; i < photoTargets.length; i += CONCURRENCY) {
          const chunk = photoTargets.slice(i, i + CONCURRENCY);
          setImportProgress(
            `Guardando fotos (${Math.min(i + chunk.length, photoTargets.length)}/${photoTargets.length})...`
          );
          const results = await Promise.all(
            chunk.map(async (entry) => {
              const storedUrl = await resolveStoredPhotoUrl(entry.row.photo_url, entry.row.supplierSku);
              return [entry.rowKey, storedUrl];
            })
          );
          for (const [k, url] of results) {
            if (url) resolvedPhotoMap.set(k, url);
          }
        }
      }

      setImportProgress('Guardando artículos...');

      // 1. Preparar inserciones en lote (nuevos artículos) y actualizaciones
      const toInsert = [];
      const toUpdate = [];

      for (const entry of selectedEntries) {
        const cleanName = (entry.edit.name || '').trim();
        if (!cleanName) continue;

        const priceNum = Math.max(0, parseFloat(String(entry.edit.purchasePrice || '0').replace(',', '.')) || 0);
        const qtyNum = Math.max(0.001, parseFloat(String(entry.edit.qty || '1').replace(',', '.')) || 1);
        const wasteNum = parseFloat(String(entry.edit.wastePct || '0').replace(',', '.')) || 0;
        const unitFields = toDbIngredientUnits(entry.edit.unit, qtyNum);
        const netCost = computeCatalogPreviewNetCost(priceNum, qtyNum, wasteNum);
        const sku = (entry.row.supplierSku || '').trim() || null;
        const jpName = (entry.row.nameJp || '').trim() || null;
        const storedImageUrl = resolvedPhotoMap.get(entry.rowKey) || null;

        if (entry.mode === 'update' && entry.existingId) {
          const shouldSetPhoto = !entry.existingImageUrl && Boolean(storedImageUrl);
          toUpdate.push({
            id: entry.existingId,
            patch: {
              purchase_price: priceNum,
              purchase_format: unitFields.purchase_format,
              calculation_type: unitFields.calculation_type,
              unit_id: unitFields.unit_id,
              waste_percentage: wasteNum,
              net_cost_per_unit: Math.round(netCost * 100000) / 100000,
              ...(sku ? { supplier_sku: sku, provider_product_code: sku } : {}),
              ...(jpName ? { japanese_name: jpName } : {}),
              ...(shouldSetPhoto ? { image_url: storedImageUrl } : {}),
              ...(entry.edit.category_id ? { category_id: entry.edit.category_id } : {}),
              ...(entry.edit.storage_location ? { storage_location: entry.edit.storage_location } : {}),
              ...(entry.providerId ? { provider_id: entry.providerId, provider: entry.providerName } : {}),
            },
          });
        } else {
          toInsert.push({
            name: cleanName,
            category_id: entry.edit.category_id || null,
            storage_location: entry.edit.storage_location || null,
            provider_id: entry.providerId || null,
            provider: entry.providerName || null,
            supplier_sku: sku,
            provider_product_code: sku,
            japanese_name: jpName,
            image_url: storedImageUrl,
            purchase_price: priceNum,
            purchase_format: unitFields.purchase_format,
            calculation_type: unitFields.calculation_type,
            unit_id: unitFields.unit_id,
            waste_percentage: wasteNum,
            net_cost_per_unit: Math.round(netCost * 100000) / 100000,
            stock: 0,
            min_stock: 0,
            max_stock: 0,
            stock_mode: 'auto',
            allergens: [],
            allergens_reviewed: false,
          });
        }
      }

      if (toInsert.length > 0) {
        const { error: insErr } = await supabase.from('ingredients').insert(toInsert);
        if (insErr) throw insErr;
        createdCount = toInsert.length;
      }

      for (const upd of toUpdate) {
        const { error: updErr } = await supabase
          .from('ingredients')
          .update(upd.patch)
          .eq('id', upd.id);
        if (updErr) throw updErr;
        updatedCount += 1;
      }

      // Disparar drenaje asíncrono hacia Google Sheets ("Bachan Escandallos") vía RPC seguro
      Promise.resolve(supabase.rpc('trigger_manual_sheets_sync', { p_mode: 'drain' })).catch(() => {});

      setImportResult({
        ok: true,
        createdCount,
        updatedCount,
      });
      setSelectedMap({});
      await onImported?.();
    } catch (err) {
      setImportResult({
        ok: false,
        error: err?.message || 'Error al importar los artículos seleccionados.',
      });
    } finally {
      setImporting(false);
      setImportProgress('');
    }
  };

  return createPortal(
    <div
      className="iec-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Importar Catálogo de Proveedores"
      onClick={() => !importing && onClose?.()}
    >
      <div className="iec-dialog" onClick={(e) => e.stopPropagation()}>
        {/* Cabecera */}
        <header className="iec-header">
          <div className="iec-header-left">
            <div className="iec-header-icon">
              <Download size={20} />
            </div>
            <div>
              <h2 className="iec-title">{t('warehouse.importModal.title')}</h2>
              <p className="iec-subtitle">
                {isJa
                  ? 'Comminport・Tokio Ya・Exclusivas Ramírez・Disbesa・Mahouの価格表から選択取込 · 重複自動検出・単価更新対応'
                  : 'Selecciona referencias de Comminport, Tokio Ya, Exclusivas Ramírez, Disbesa o Mahou · Detección automática de duplicados y actualización de tarifas'}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="iec-close-btn"
            onClick={() => !importing && onClose?.()}
            disabled={importing}
            aria-label="Cerrar"
          >
            <X size={20} />
          </button>
        </header>

        {/* Barra de proveedor + acciones */}
        <div className="iec-topbar">
          <div className="iec-provider-tabs" role="tablist">
            {catalogs.map((cat) => (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={activeCatalogId === cat.id}
                className={`iec-provider-tab ${activeCatalogId === cat.id ? 'is-active' : ''}`}
                onClick={() => setActiveCatalogId(cat.id)}
                disabled={importing}
              >
                <span>{cat.providerName}</span>
                {catalogCache[cat.id]?.items?.length > 0 && (
                  <span className="iec-tab-count">{catalogCache[cat.id].items.length}</span>
                )}
              </button>
            ))}
          </div>

          <div className="iec-topbar-actions">
            <button
              type="button"
              className="iec-refresh-btn"
              onClick={() => activeCatalog && fetchCatalog(activeCatalog, true)}
              disabled={loading || importing}
              title="Recargar tarifas en vivo desde Google Sheets"
            >
              <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
              <span>Actualizar tarifas</span>
            </button>
            <label className="iec-csv-btn" title="Alternativa: cargar exportación CSV de la hoja">
              <Upload size={14} />
              <span>Cargar CSV</span>
              <input
                type="file"
                accept=".csv,text/csv"
                style={{ display: 'none' }}
                onChange={handleManualCsvUpload}
              />
            </label>
          </div>
        </div>

        {/* Resultado tras importar */}
        {importResult && (
          <div className={`iec-result-banner ${importResult.ok ? 'is-ok' : 'is-err'}`}>
            {importResult.ok ? (
              <>
                <CheckCircle2 size={18} />
                <span>
                  Importación completada: <strong>{importResult.createdCount} nuevos</strong> y{' '}
                  <strong>{importResult.updatedCount} tarifas actualizadas</strong>. Sincronización con Google Sheets en cola.
                </span>
              </>
            ) : (
              <>
                <AlertTriangle size={18} />
                <span>{importResult.error}</span>
              </>
            )}
          </div>
        )}

        {/* Cuerpo */}
        <div className="iec-body">
          {step === 'browse' ? (
            <>
              {/* Filtros del explorador */}
              <div className="iec-filters-row">
                <div className="iec-search-box">
                  <Search size={16} />
                  <input
                    type="text"
                    placeholder="Buscar por nombre español, japonés, código o sección..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                  />
                </div>
                <select
                  className="iec-section-select"
                  value={sectionFilter}
                  onChange={(e) => setSectionFilter(e.target.value)}
                >
                  <option value="ALL">Todas las secciones ({sections.length})</option>
                  {sections.map((sec) => (
                    <option key={sec} value={sec}>
                      {sec}
                    </option>
                  ))}
                </select>
                <label className="iec-only-new-toggle">
                  <input
                    type="checkbox"
                    checked={showOnlyNew}
                    onChange={(e) => setShowOnlyNew(e.target.checked)}
                  />
                  <span>Solo nuevos</span>
                </label>
                <button
                  type="button"
                  className={`iec-filter-chip ${showOnlyWithPhoto ? 'is-active' : ''}`}
                  onClick={() => setShowOnlyWithPhoto((v) => !v)}
                  title="Mostrar solo artículos con imagen en columna G"
                >
                  <Camera size={13} />
                  <span>Con foto ({withPhotoCount})</span>
                </button>
              </div>

              {loading ? (
                <div className="iec-state-box">
                  <Loader2 size={28} className="animate-spin text-sky-600" />
                  <strong>Leyendo catálogo en vivo desde Google Sheets...</strong>
                  <span>{activeCatalog?.label}</span>
                </div>
              ) : activeData.error ? (
                <div className="iec-access-card">
                  <AlertTriangle size={28} color="#b45309" />
                  <h3>No se pudo leer el catálogo automáticamente</h3>
                  <p>{activeData.error}</p>
                  <div className="iec-access-steps">
                    <div>
                      <strong>Permiso de lectura en Google Drive:</strong> Abre la hoja desde el botón inferior, pulsa{' '}
                      <em>Compartir</em> y selecciona <code>Cualquier persona con el enlace → Lector</code>; después pulsa{' '}
                      <strong>Reintentar lectura</strong>.
                    </div>
                    <div>
                      <strong>Alternativa sin conexión a Drive:</strong> Descarga la hoja en formato CSV desde Google Sheets y
                      pulsa <strong>Cargar CSV</strong> en la barra superior.
                    </div>
                  </div>
                  <div className="iec-access-actions">
                    {activeData.spreadsheetUrl && (
                      <a
                        href={activeData.spreadsheetUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="iec-link-btn"
                      >
                        <ExternalLink size={14} />
                        <span>Abrir hoja en Google Drive</span>
                      </a>
                    )}
                    <button
                      type="button"
                      className="iec-retry-btn"
                      onClick={() => activeCatalog && fetchCatalog(activeCatalog, true)}
                    >
                      <RefreshCw size={14} />
                      <span>Reintentar lectura</span>
                    </button>
                  </div>
                </div>
              ) : filteredItems.length === 0 ? (
                <div className="iec-state-box">
                  <strong>No hay artículos que coincidan con el filtro</strong>
                  <span>Prueba a limpiar el buscador o cambiar de sección.</span>
                </div>
              ) : (
                <div className="iec-catalog-list">
                  {filteredItems.slice(0, 250).map((item) => {
                    const isChecked = Boolean(selectedMap[item.rowKey]);
                    const exists = Boolean(item.existingMatch);
                    const hasPhoto = Boolean(item.photo_url) && !brokenPhotos[item.rowKey];
                    return (
                      <div
                        key={item.rowKey}
                        className={`iec-row ${isChecked ? 'is-selected' : ''} ${exists ? 'is-existing' : ''}`}
                        onClick={() => toggleItemSelection(item)}
                      >
                        <div className={`iec-check ${isChecked ? 'is-checked' : ''}`}>
                          {isChecked && <Check size={14} />}
                        </div>

                        {hasPhoto ? (
                          <button
                            type="button"
                            className="iec-thumb-btn"
                            title="Ver imagen del envase"
                            onClick={(e) => {
                              e.stopPropagation();
                              setLightboxPhoto({
                                url: item.photo_url,
                                title: item.nameEs || item.supplierSku || 'Foto del producto',
                              });
                            }}
                          >
                            <img
                              src={item.photo_url}
                              alt={item.nameEs || ''}
                              className="iec-thumb-img"
                              loading="lazy"
                              onError={() =>
                                setBrokenPhotos((prev) => ({ ...prev, [item.rowKey]: true }))
                              }
                            />
                          </button>
                        ) : (
                          <div className="iec-thumb-placeholder" aria-hidden="true">
                            <ImageIcon size={16} />
                          </div>
                        )}

                        <div className="iec-row-main">
                          <div className="iec-row-title-line">
                            <strong>{item.nameEs || '(Sin nombre)'}</strong>
                            {item.nameJp && <span className="iec-jp-name">{item.nameJp}</span>}
                          </div>
                          <div className="iec-row-meta">
                            {item.supplierSku && <span className="iec-sku-chip">#{item.supplierSku}</span>}
                            {item.section && <span>{item.section}</span>}
                            {item.formatRaw && <span>· {item.formatRaw}</span>}
                            <span className="iec-parsed-hint">
                              → {item.parsedQty} {item.parsedUnit}
                            </span>
                          </div>
                          {exists && (
                            <div className="iec-existing-badge">
                              <CheckCircle2 size={12} />
                              <span>
                                Ya en almacén: <strong>{item.existingMatch.name}</strong> (
                                {fmtEur(item.existingMatch.purchase_price)})
                                {isChecked
                                  ? ' · Se actualizará tarifa/formato'
                                  : ' · Marca para actualizar precio/formato'}
                              </span>
                            </div>
                          )}
                        </div>

                        <div className="iec-row-price">
                          <div className="iec-price-val">
                            {item.purchasePrice !== null && item.purchasePrice > 0
                              ? fmtEur(item.purchasePrice)
                              : 'Sin precio'}
                          </div>
                          <div className="iec-price-sub">
                            {item.pdfPage ? `Pág. ${item.pdfPage}` : activeCatalog?.providerName}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                  {filteredItems.length > 250 && (
                    <div className="iec-more-note">
                      Mostrando los primeros 250 de {filteredItems.length} resultados. Usa el buscador o el filtro de sección para acotar.
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            /* Paso 2: Tabla previa editable antes de guardar */
            <div className="iec-review-wrap">
              <div className="iec-review-intro">
                <Sparkles size={16} color="#0284c7" />
                <span>
                  Revisa y ajusta formato, categoría o precio antes de guardar. Los artículos ya existentes actualizarán su tarifa sin crear duplicados.
                </span>
              </div>

              <div className="iec-review-table-scroll">
                <table className="iec-review-table">
                  <thead>
                    <tr>
                      <th>Foto</th>
                      <th>Acción</th>
                      <th>Nombre Español</th>
                      <th>Categoría</th>
                      <th>Ubicación</th>
                      <th>Formato</th>
                      <th>Precio (€)</th>
                      <th>Unidad</th>
                      <th>Cantidad</th>
                      <th>Merma %</th>
                      <th>Coste Neto</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {selectedEntries.map((entry) => {
                      const netPreview = computeCatalogPreviewNetCost(
                        entry.edit.purchasePrice,
                        entry.edit.qty,
                        entry.edit.wastePct
                      );
                      const hasPhoto = Boolean(entry.row.photo_url) && !brokenPhotos[entry.rowKey];
                      const includePhoto = entry.edit.includePhoto !== false;
                      const keepExistingPhoto = entry.mode === 'update' && Boolean(entry.existingImageUrl);
                      return (
                        <tr key={entry.rowKey}>
                          <td>
                            {keepExistingPhoto ? (
                              <div className="iec-review-thumb-wrap" title="Se mantiene la foto actual del almacén">
                                <img
                                  src={entry.existingImageUrl}
                                  alt={entry.edit.name || ''}
                                  className="iec-thumb-btn iec-thumb-img"
                                  style={{ cursor: 'default' }}
                                />
                              </div>
                            ) : hasPhoto ? (
                              includePhoto ? (
                                <div className="iec-review-thumb-wrap">
                                  <button
                                    type="button"
                                    className="iec-thumb-btn"
                                    title="Ampliar foto"
                                    onClick={() =>
                                      setLightboxPhoto({
                                        url: entry.row.photo_url,
                                        title: entry.edit.name || entry.row.nameEs || 'Foto',
                                      })
                                    }
                                  >
                                    <img
                                      src={entry.row.photo_url}
                                      alt={entry.edit.name || ''}
                                      className="iec-thumb-img"
                                      onError={() =>
                                        setBrokenPhotos((prev) => ({ ...prev, [entry.rowKey]: true }))
                                      }
                                    />
                                  </button>
                                  <button
                                    type="button"
                                    className="iec-review-thumb-toggle"
                                    title="No importar esta foto"
                                    onClick={() =>
                                      updateSelectedEditField(entry.rowKey, 'includePhoto', false)
                                    }
                                  >
                                    <X size={11} />
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  className="iec-review-thumb-restore"
                                  title="Volver a incluir foto"
                                  onClick={() =>
                                    updateSelectedEditField(entry.rowKey, 'includePhoto', true)
                                  }
                                >
                                  <RotateCcw size={11} /> Foto
                                </button>
                              )
                            ) : (
                              <div className="iec-thumb-placeholder" style={{ width: '40px', height: '40px' }}>
                                <ImageIcon size={14} />
                              </div>
                            )}
                          </td>
                          <td>
                            <span
                              className={`iec-mode-pill ${
                                entry.mode === 'update' ? 'is-update' : 'is-create'
                              }`}
                            >
                              {entry.mode === 'update' ? 'Actualizar' : 'Nuevo'}
                            </span>
                          </td>
                          <td>
                            <input
                              type="text"
                              className="iec-cell-input is-wide"
                              value={entry.edit.name}
                              onChange={(e) =>
                                updateSelectedEditField(entry.rowKey, 'name', e.target.value)
                              }
                            />
                            {entry.row.nameJp && (
                              <div className="iec-cell-sub">{entry.row.nameJp}</div>
                            )}
                          </td>
                          <td>
                            <select
                              className="iec-cell-select"
                              value={entry.edit.category_id}
                              onChange={(e) =>
                                updateSelectedEditField(entry.rowKey, 'category_id', e.target.value)
                              }
                            >
                              <option value="">Sin categoría</option>
                              {categories.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.name}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td>
                            <select
                              className="iec-cell-select"
                              value={entry.edit.storage_location || ''}
                              onChange={(e) =>
                                updateSelectedEditField(entry.rowKey, 'storage_location', e.target.value)
                              }
                            >
                              <option value="">Sin ubicación</option>
                              <option value="Barra">Barra</option>
                              <option value="Cámara Frío">Cámara Frío</option>
                              <option value="Secos">Secos</option>
                              <option value="Congelador">Congelador</option>
                              <option value="Despensa Asiática">Despensa Asiática</option>
                            </select>
                          </td>
                          <td className="iec-cell-fmt">{entry.edit.formatRaw || '—'}</td>
                          <td>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              className="iec-cell-input is-num"
                              value={entry.edit.purchasePrice}
                              placeholder="0.00"
                              onChange={(e) =>
                                updateSelectedEditField(
                                  entry.rowKey,
                                  'purchasePrice',
                                  e.target.value
                                )
                              }
                            />
                          </td>
                          <td>
                            <select
                              className="iec-cell-select is-unit"
                              value={entry.edit.unit}
                              onChange={(e) =>
                                updateSelectedEditField(entry.rowKey, 'unit', e.target.value)
                              }
                            >
                              <option value="KG">KG</option>
                              <option value="L">L</option>
                              <option value="UD">UD</option>
                            </select>
                          </td>
                          <td>
                            <input
                              type="number"
                              step="any"
                              min="0.001"
                              className="iec-cell-input is-num"
                              value={entry.edit.qty}
                              onChange={(e) =>
                                updateSelectedEditField(entry.rowKey, 'qty', e.target.value)
                              }
                            />
                          </td>
                          <td>
                            <input
                              type="number"
                              step="1"
                              min="-100"
                              max="95"
                              className="iec-cell-input is-num-sm"
                              value={entry.edit.wastePct}
                              onChange={(e) =>
                                updateSelectedEditField(entry.rowKey, 'wastePct', e.target.value)
                              }
                            />
                          </td>
                          <td className="iec-cell-net">
                            {netPreview > 0
                              ? `${fmtEur(netPreview)}/${entry.edit.unit}`
                              : '—'}
                          </td>
                          <td>
                            <button
                              type="button"
                              className="iec-remove-row-btn"
                              onClick={() => toggleItemSelection(entry.row)}
                              title="Quitar de la importación"
                            >
                              <X size={14} />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <footer className="iec-footer">
          <div className="iec-footer-summary">
            <strong>{selectedEntries.length}</strong> seleccionados
            {selectedEntries.length > 0 && (
              <span>
                {' '}
                ({selectedNewCount} nuevos · {selectedUpdateCount} actualizaciones)
              </span>
            )}
          </div>

          <div className="iec-footer-actions">
            {step === 'review' ? (
              <>
                <button
                  type="button"
                  className="iec-btn-secondary"
                  onClick={() => setStep('browse')}
                  disabled={importing}
                >
                  <ArrowLeft size={15} />
                  <span>Seguir eligiendo</span>
                </button>
                <button
                  type="button"
                  className="iec-btn-primary"
                  onClick={handleConfirmImport}
                  disabled={importing || selectedEntries.length === 0}
                >
                  {importing ? (
                    <>
                      <Loader2 size={16} className="animate-spin" />
                      <span>{importProgress || 'Importando...'}</span>
                    </>
                  ) : (
                    <>
                      <Download size={16} />
                      <span>
                        Importar {selectedEntries.length}{' '}
                        {selectedEntries.length === 1 ? 'artículo' : 'artículos'}
                      </span>
                    </>
                  )}
                </button>
              </>
            ) : (
              <>
                <button type="button" className="iec-btn-secondary" onClick={onClose}>
                  Cerrar
                </button>
                <button
                  type="button"
                  className="iec-btn-primary"
                  disabled={selectedEntries.length === 0}
                  onClick={() => setStep('review')}
                >
                  <span>Revisar y Editar ({selectedEntries.length})</span>
                  <ArrowRight size={15} />
                </button>
              </>
            )}
          </div>
        </footer>
      </div>

      {/* Lightbox rápido para ver foto ampliada */}
      {lightboxPhoto && (
        <div
          className="iec-lightbox-backdrop"
          onClick={() => setLightboxPhoto(null)}
          role="dialog"
          aria-modal="true"
          aria-label="Vista ampliada de producto"
        >
          <div className="iec-lightbox-card" onClick={(e) => e.stopPropagation()}>
            <div className="iec-lightbox-header">
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {lightboxPhoto.title}
              </span>
              <button
                type="button"
                className="iec-close-btn"
                style={{ width: '30px', height: '30px' }}
                onClick={() => setLightboxPhoto(null)}
                aria-label="Cerrar vista previa"
              >
                <X size={16} />
              </button>
            </div>
            <img src={lightboxPhoto.url} alt={lightboxPhoto.title} className="iec-lightbox-img" />
          </div>
        </div>
      )}
    </div>,
    document.body
  );
}
