import React, { useState, useMemo, useRef } from 'react';
import { Package, Plus, Save, ChevronRight, ChevronDown, LayoutGrid, Trash2, TrendingUp, TrendingDown, DollarSign, Target, Info, Carrot, CookingPot, CheckCircle2, Loader2, Clock, Calculator, BookOpen, Copy, Sparkles } from 'lucide-react';
import { translateRecipeToJapanese } from '../../lib/geminiClient';
import { canUseNana } from '../../lib/staffPermissions';
import PhotoSelector from '../Common/PhotoSelector';
import SequentialSelector from '../Common/SequentialSelector';
import NumPad from '../Common/NumPad';
import AllergenSelector from '../Common/AllergenSelector';
import { computeRecipeAllergens } from '../../lib/allergens';
import { isBentoFamilyCategory, formatPrepTime } from '../../lib/cookingMeta';
import useBentoMaker, { normalizeUnit } from '../../hooks/useBentoMaker';
import { useAppSettings } from '../../hooks/useAppSettings';
import { supabase } from '../../lib/supabaseClient';
import { useStaffSession } from '../../hooks/useStaffSession';
import { useLanguage } from '../../i18n/LanguageContext';
import { usePrepCategories } from '../../hooks/usePrepCategories';
import { useMenuCategories } from '../../hooks/useMenuCategories';
import { useIngredients } from '../../hooks/useIngredients';
import { useRecipes } from '../../hooks/useRecipes';
import { useUnits } from '../../hooks/useUnits';
import { prepareImageForUpload, uploadImage, deleteImageByUrl } from '../../lib/imageUtils';
import './BentoMaker.css';

export default function BentoMaker({ recipe = null, onClose, onDuplicate = null }) {
  const { 
    bentoName, setBentoName, 
    nameJa, setNameJa,
    descriptionJa, setDescriptionJa,
    salePrice, setSalePrice, 
    portions, setPortions,
    unitId, setUnitId,
    prepCategoryId, setPrepCategoryId,
    items, addItem, updateItemQuantity, removeItem,
    totals, saveBento, loadRecipeItems, initialCost, setInitialCost,
    imageUrl, setImageUrl,
    menuCategoryId, setMenuCategoryId,
    notes, setNotes,
    prepTimeMinutes, setPrepTimeMinutes,
    allergensAdded, setAllergensAdded,
    allergensRemoved, setAllergensRemoved
  } = useBentoMaker(recipe, 'bento');
  
  const { categories: prepCats } = usePrepCategories();
  const { activeStaff, permissions } = useStaffSession();
  const { costingConfig, businessConfig } = useAppSettings();
  const priceSurgeThresholdPct = Number(businessConfig?.priceSurgeThresholdPct ?? 5);
  const [updatingRefCost, setUpdatingRefCost] = useState(false);

  const costDeltaPct =
    initialCost > 0 ? ((totals.costPerPortion - initialCost) / initialCost) * 100 : 0;
  const showCostAlertPill = initialCost > 0 && costDeltaPct > priceSurgeThresholdPct;

  const handleUpdateRefCost = async () => {
    if (!recipe?.id || updatingRefCost) return;
    setUpdatingRefCost(true);
    try {
      const nextVal = Number(totals.costPerPortion.toFixed(3));
      const { error } = await supabase
        .from('recipes')
        .update({ cost_per_portion: nextVal })
        .eq('id', recipe.id);
      if (!error) setInitialCost(nextVal);
    } finally {
      setUpdatingRefCost(false);
    }
  };
  const { t, isJa, getLocalizedName } = useLanguage();
  const canViewCosts = Boolean(permissions?.can_view_costs);
  const canEditRecipes = Boolean(permissions?.can_edit_recipes);
  const nanaAllowed = canUseNana(activeStaff);
  const [translatingJa, setTranslatingJa] = useState(false);

  const handleTranslateWithNana = async () => {
    if (!nanaAllowed || !bentoName?.trim() || translatingJa) return;
    setTranslatingJa(true);
    try {
      const res = await translateRecipeToJapanese({
        staffId: activeStaff?.id,
        name: bentoName,
        notes,
      });
      if (res?.name_ja) setNameJa(res.name_ja);
      if (res?.description_ja && !descriptionJa) setDescriptionJa(res.description_ja);
    } catch (err) {
      alert(err.message || 'Error al traducir con Nana');
    } finally {
      setTranslatingJa(false);
    }
  };
  const bentoFamilyCats = useMemo(() => {
    const order = ['bentos', 'e-bentos', 'teishoku'];
    return (prepCats || [])
      .filter(isBentoFamilyCategory)
      .sort((a, b) => {
        const ia = order.indexOf((a?.Name || '').trim().toLowerCase());
        const ib = order.indexOf((b?.Name || '').trim().toLowerCase());
        return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
      });
  }, [prepCats]);
  const { categories: menuCategories } = useMenuCategories();
  const { units } = useUnits();
  const [isSaving, setIsSaving] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const [showSelector, setShowSelector] = useState(false);
  const { ingredients } = useIngredients();
  const { recipes } = useRecipes('elaboracion');
  const ingredientsById = useMemo(
    () => Object.fromEntries((ingredients || []).map(i => [i.id, i])),
    [ingredients]
  );
  const recipesById = useMemo(
    () => Object.fromEntries((recipes || []).map(r => [r.id, r])),
    [recipes]
  );
  const liveAllergens = useMemo(
    () => computeRecipeAllergens({
      items,
      ingredientsById,
      recipesById,
      added: allergensAdded,
      removed: allergensRemoved,
    }),
    [items, ingredientsById, recipesById, allergensAdded, allergensRemoved]
  );
  const [numPad, setNumPad] = useState(null); // { field: 'salePrice' | 'portions' | itemKey, label: string }
  const [isCatDropdownOpen, setIsCatDropdownOpen] = useState(false);
  const [openSections, setOpenSections] = useState({
    components: true,
    preparation: true,
  });
  const toggleSection = (sectionKey) => {
    setOpenSections(prev => ({ ...prev, [sectionKey]: !prev[sectionKey] }));
  };
  // (costingConfig y businessConfig vienen del hook superior)
  const laborCostPerHour = Number(costingConfig?.laborCostPerHour ?? 6);
  const laborCostPerMin = laborCostPerHour / 60;
  const targetMarginPct = Number(costingConfig?.targetMarginPct ?? 70);
  const costDivisor = Math.max(1 - targetMarginPct / 100, 0.05);
  const defaultPrepTimeMin = Number(costingConfig?.defaultPrepTimeMin ?? 15);
  const currency = businessConfig?.currencySymbol || '€';

  const prepTime = Number(prepTimeMinutes) > 0 ? Number(prepTimeMinutes) : defaultPrepTimeMin;
  const setPrepTime = (val) => setPrepTimeMinutes(val ? String(val) : '');
  const timePresetOptions = useMemo(() => {
    const base = Array.isArray(costingConfig?.timePresets) && costingConfig.timePresets.length > 0
      ? costingConfig.timePresets
      : [5, 10, 15, 20, 25, 30, 45, 60];
    return Array.from(new Set([...base, prepTime])).sort((a, b) => a - b);
  }, [costingConfig?.timePresets, prepTime]);
  const laborCostEst = prepTime * laborCostPerMin;
  const totalEstimatedCost = totals.totalCost + laborCostEst;
  const recommendedPvp = totalEstimatedCost / costDivisor;

  const openNumPad = (field, label) => setNumPad({ field, label });
  const closeNumPad = () => setNumPad(null);

  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const originalSavedImageRef = useRef(recipe?.image_url || '');
  const sessionUploadedUrlsRef = useRef([]);

  const handleUpload = async (file) => {
    if (!canEditRecipes) return;
    setIsUploadingPhoto(true);
    try {
      const readyBlob = await prepareImageForUpload(file);
      const url = await uploadImage(readyBlob, 'images', 'plating');
      sessionUploadedUrlsRef.current.push(url);
      setImageUrl(url);
      return url;
    } finally {
      setIsUploadingPhoto(false);
    }
  };

  const handleRemoveImage = () => {
    if (!canEditRecipes || isUploadingPhoto) return;
    setImageUrl('');
  };

  const handleCloseEditor = () => {
    if (isUploadingPhoto) return;
    const unsavedUrls = sessionUploadedUrlsRef.current.filter(
      (u) => u && u !== originalSavedImageRef.current
    );
    sessionUploadedUrlsRef.current = [];
    unsavedUrls.forEach((u) => {
      deleteImageByUrl(u, 'images');
    });
    if (onClose) onClose();
  };

  const handleNumPadChange = (val) => {
    if (!numPad) return;
    if (numPad.field === 'salePrice') {
      setSalePrice(val === '' ? '' : val);
    } else if (numPad.field === 'portions') {
      setPortions(val === '' ? '' : val);
    } else {
      updateItemQuantity(numPad.field, val);
    }
  };

  const getNumPadValue = () => {
    if (!numPad) return '0';
    if (numPad.field === 'salePrice') return String(salePrice || '');
    if (numPad.field === 'portions') return String(portions || '');
    const item = items.find(i => i._key === numPad.field);
    return String(item?.quantity || '');
  };

  React.useEffect(() => {
    if (recipe?.id) {
      loadRecipeItems(recipe.id);
    }
  }, [recipe?.id, loadRecipeItems]);

  const handleSelectComponent = (item) => {
    let normalized = 'ud';
    let baseCost = 0;
    
    if (item.type === 'ingredient') {
      normalized = normalizeUnit(item.unit_name || 'g');
      // MASTER RULE: Prioritize net_cost_per_unit from DB (Calculated in DB)
      baseCost = parseFloat(item.net_cost_per_unit || item.cost_per_unit || 0);
    } else {
      // LÓGICA DUAL PARA ELABORACIONES
      normalized = item.yield_scenario === 'weight' ? 'g' : 'ud'
      baseCost = parseFloat(item.cost_per_portion || 0);
    }

    addItem({
      type: item.type,
      id: item.id,
      name: item.name,
      costPerUnit: baseCost,
      unit: normalized,
      quantity: '',
      category_name: item.category_name || item.preparation_category || 'General',
      allergens: Array.isArray(item.allergens) ? item.allergens : []
    });
    setShowSelector(false);
  };

  const handleSave = async () => {
    if (isUploadingPhoto) return;
    if (!bentoName) return alert("⚠️ Indica un nombre para el Producto.");
    if (!menuCategoryId) return alert("⚠️ Selecciona una Categoría de Menú obligatoria.");
    if (items.length === 0) return alert("⚠️ Añade al menos un componente al Bento.");
    
    setIsSaving(true);
    try {
      await saveBento();
      const finalUrl = imageUrl || '';
      const toCleanup = new Set(
        sessionUploadedUrlsRef.current.filter((u) => u && u !== finalUrl)
      );
      if (originalSavedImageRef.current && originalSavedImageRef.current !== finalUrl) {
        toCleanup.add(originalSavedImageRef.current);
      }
      originalSavedImageRef.current = finalUrl;
      sessionUploadedUrlsRef.current = [];
      toCleanup.forEach((u) => {
        deleteImageByUrl(u, 'images');
      });

      setIsSaving(false);
      setIsSaved(true);
      setTimeout(() => {
        if (onClose) {
          onClose();
        } else {
          setIsSaved(false);
        }
      }, 1500);
    } catch (error) {
      alert('❌ Error: ' + (error?.message || 'Error desconocido'));
      setIsSaving(false);
    }
  };

  return (
    <div className="page-container recipe-editor-wide fade-in">
      <div className="bento-header-actions cockpit-topbar">
        {onClose && (
          <button onClick={handleCloseEditor} disabled={isUploadingPhoto} className="bento-back-btn flex items-center gap-2">
            <ChevronRight className="rotate-180" size={18} /> {isJa ? t('common.back') : 'Volver al listado'}
          </button>
        )}

        <h2 className="cockpit-topbar-title" title={bentoName || (isJa ? t('kitchen.newBento') : 'Nuevo Producto')}>
          {(isJa && nameJa) ? nameJa : (bentoName || (isJa ? t('kitchen.newBento') : 'Nuevo Producto'))}
        </h2>
        
        {canEditRecipes && (
          <div className="editor-topbar-actions">
            {recipe?.id && onDuplicate && (
              <button
                type="button"
                disabled={isSaving || isUploadingPhoto}
                onClick={onDuplicate}
                className="editor-duplicate-btn"
                title="Duplicar este producto como borrador"
              >
                <Copy size={16} />
                <span>Duplicar</span>
              </button>
            )}
            <button 
              className={`btn-primary bento-save-btn-top shadow-lg transition-all ${isSaved ? 'bg-emerald-500 hover:bg-emerald-600' : ''}`} 
              onClick={handleSave}
              disabled={isSaving || isSaved || isUploadingPhoto}
              style={{ opacity: (isSaving || isSaved || isUploadingPhoto) ? 0.8 : 1 }}
            >
              {isUploadingPhoto ? (
                <span className="flex items-center gap-2"><Loader2 className="animate-spin" size={20} /> Subiendo foto...</span>
              ) : isSaving ? (
                <span className="flex items-center gap-2"><Loader2 className="animate-spin" size={20} /> Guardando...</span>
              ) : isSaved ? (
                <span className="flex items-center gap-2"><CheckCircle2 size={20} /> ¡Guardado!</span>
              ) : (
                <span className="flex items-center gap-2"><Save size={20} /> Guardar Producto</span>
              )}
            </button>
          </div>
        )}
      </div>

      <div className="cockpit-grid bento-cockpit">
        {/* ZONA DERECHA (Desktop sticky 320px) / TOP+DERECHA (Tablet) / TOP (Móvil) */}
        <aside className="cockpit-right-rail">
          {/* Dynamic Análisis de Costes (oculto para Cocinero / Camarero) */}
          {canViewCosts && (
          <div className="cockpit-zone-costs">
            <div className="bento-horizontal-analysis">
              <h3 className="section-title mb-3 flex items-center gap-2">
                <Calculator size={18} /> Análisis de Costes
              </h3>

              {showCostAlertPill && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '6px',
                    marginBottom: '10px',
                    padding: '7px 10px',
                    borderRadius: '10px',
                    background: 'rgba(245, 158, 11, 0.14)',
                    border: '1px solid rgba(251, 191, 36, 0.32)',
                    color: '#fde68a',
                    fontSize: '0.7rem',
                    fontWeight: 700,
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                    <TrendingUp size={13} color="#fbbf24" />
                    Ref. anterior:{' '}
                    {initialCost.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} € (+
                    {costDeltaPct.toLocaleString('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %)
                  </span>
                  {recipe?.id && canEditRecipes && (
                    <button
                      type="button"
                      disabled={updatingRefCost}
                      onClick={handleUpdateRefCost}
                      style={{
                        border: '1px solid rgba(251, 191, 36, 0.45)',
                        background: 'rgba(245, 158, 11, 0.22)',
                        color: '#fef3c7',
                        borderRadius: '7px',
                        padding: '3px 7px',
                        fontSize: '0.67rem',
                        fontWeight: 800,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {updatingRefCost ? '...' : '✓ Actualizar ref.'}
                    </button>
                  )}
                </div>
              )}
              
              <div className="analysis-pills-container">
                {/* Column 1: Inversión Materia Prima */}
                <div className="analysis-pill-column">
                  <div className="bento-analysis-label-row">
                    <span className="text-[10px] text-white/50">Materia Prima</span>
                    <DollarSign size={12} className="opacity-50" />
                  </div>
                  <div className="bento-analysis-value-large mt-1">
                    {totals.totalCost.toFixed(2)}<span>{currency}</span>
                  </div>
                </div>

                {/* Column 2: Factor Tiempo */}
                <div className="analysis-pill-column">
                  <div className="bento-analysis-label-row">
                    <span className="text-[10px] text-white/50">Factor Tiempo</span>
                    <select
                      value={prepTime}
                      onChange={(e) => setPrepTime(Number(e.target.value))}
                      className="bento-prep-time-select-horizontal text-[9px] font-bold"
                      style={{ padding: '2px 4px', minWidth: '60px', height: '18px', border: '1px solid rgba(255,255,255,0.1)', background: 'rgba(255,255,255,0.05)', borderRadius: '6px', color: '#fff' }}
                    >
                      {timePresetOptions.map(mins => (
                        <option key={mins} value={mins}>{mins} min</option>
                      ))}
                    </select>
                  </div>
                  <div className="bento-analysis-value-large mt-1 text-slate-300">
                    {laborCostEst.toFixed(2)}<span>{currency}</span>
                  </div>
                </div>

                {/* Column 3: Costo Total Estimado */}
                <div className="analysis-pill-column">
                  <div className="bento-analysis-label-row">
                    <span className="text-[10px] text-white/50">Costo Total Est.</span>
                    <DollarSign size={12} className="opacity-50" />
                  </div>
                  <div className="bento-analysis-value-large mt-1 text-sky-400">
                    {totalEstimatedCost.toFixed(2)}<span>{currency}</span>
                  </div>
                </div>

                {/* Column 4: PVP Recomendado */}
                <div className="analysis-pill-column">
                  <div className="bento-analysis-label-row">
                    <span className="text-[10px] text-white/50">PVP Recomendado</span>
                    <span className="bento-info-icon cursor-pointer">
                      <Info size={12} className="text-emerald-400/80 hover:text-emerald-400 transition-colors" />
                      <span className="bento-tooltip-text">
                        El PVP recomendado suma Materia Prima + Tiempo de Elaboración ({laborCostPerHour.toFixed(2)} {currency}/h), aplicando el margen objetivo configurado del {targetMarginPct}%.
                      </span>
                    </span>
                  </div>
                  <div className="bento-analysis-value-large mt-1 text-emerald-400">
                    {recommendedPvp.toFixed(2)}<span>{currency}</span>
                  </div>
                </div>

                {/* Column 5: Margen Real */}
                <div className="analysis-pill-column">
                  <div className="bento-analysis-label-row">
                    <span className="text-[10px] text-white/50">Margen Real</span>
                    <span className="bento-info-icon cursor-pointer">
                      <Info size={12} className="text-sky-400/80 hover:text-sky-400 transition-colors" />
                      <span className="bento-tooltip-text">
                        Objetivo actual configurado: {targetMarginPct}% de margen comercial. Puedes ajustarlo en Ajustes → Escandallos.
                      </span>
                    </span>
                  </div>
                  <div className="flex justify-between items-center mt-1">
                    <div className="bento-analysis-value-large">{totals.margin.toFixed(1)}<span>%</span></div>
                    <div className={`margin-indicator-horizontal ${totals.margin >= targetMarginPct ? 'good' : 'warning'}`}>
                      {totals.margin >= targetMarginPct ? <TrendingUp size={16} /> : <TrendingDown size={16} />}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
          )}

          {/* ALÉRGENOS DEL BENTO (HERENCIA AUTOMÁTICA + AJUSTE MANUAL) */}
          <div className="cockpit-zone-allergens">
            <AllergenSelector
              mode="recipe"
              inherited={liveAllergens.inherited}
              added={allergensAdded}
              removed={allergensRemoved}
              origins={liveAllergens.origins}
              onChangeOverrides={({ added, removed }) => {
                setAllergensAdded(added);
                setAllergensRemoved(removed);
              }}
            />
          </div>

          {/* PREPARACIÓN / MONTAJE Y TIEMPO DE PASE (en columna derecha en >= 1200px, flujo natural en tablet/móvil) */}
          <div className="cockpit-zone-prep prep-kitchen-sheet">
            <div
              className="tech-collapsible-header"
              onClick={() => toggleSection('preparation')}
            >
              <button
                type="button"
                className="tech-collapsible-trigger"
                aria-expanded={openSections.preparation}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleSection('preparation');
                }}
              >
                <span className="prep-kitchen-sheet-header" style={{ marginBottom: 0 }}>
                  <BookOpen size={17} className="text-sky-600" />
                  <h4>Preparación / Montaje y Tiempo de Pase</h4>
                </span>
                {!openSections.preparation && (
                  <>
                    {formatPrepTime(prepTimeMinutes) && (
                      <span className="prep-time-preview-pill">
                        {formatPrepTime(prepTimeMinutes)}
                      </span>
                    )}
                    {(notes || '').trim() ? (
                      <span className="tech-collapsible-pill status-done">Completada</span>
                    ) : !formatPrepTime(prepTimeMinutes) ? (
                      <span className="tech-collapsible-pill status-muted">Sin notas</span>
                    ) : null}
                  </>
                )}
              </button>
              <span
                className={`tech-collapsible-chevron ${openSections.preparation ? 'is-open' : ''}`}
                aria-hidden="true"
              >
                <ChevronDown size={17} />
              </span>
            </div>

            {!openSections.preparation && (notes || '').trim() && (
              <div className="tech-collapsible-summary-row">
                <p className="tech-collapsible-summary-note">{notes.trim()}</p>
              </div>
            )}

            <div
              className={`tech-collapsible-body ${openSections.preparation ? 'is-open' : ''}`}
              aria-hidden={!openSections.preparation}
              inert={!openSections.preparation}
            >
              <div className="tech-collapsible-inner">
                <div className="tech-collapsible-inner-pad-lg">
                  <div className="form-group mb-3">
                    <label className="form-label prep-label-between">
                      <span className="prep-field-label-inline">
                        <Clock size={13} className="text-sky-600" />
                        Tiempo de montaje / pase (min)
                      </span>
                      {formatPrepTime(prepTimeMinutes) && (
                        <span className="prep-time-preview-pill">
                          {formatPrepTime(prepTimeMinutes)}
                        </span>
                      )}
                    </label>
                    <div className="flex items-center gap-2 flex-wrap">
                      <input
                        type="number"
                        min="0"
                        max="10080"
                        step="5"
                        value={prepTimeMinutes}
                        onChange={e => setPrepTimeMinutes(e.target.value)}
                        className="form-input-premium"
                        style={{ maxWidth: '100px' }}
                        placeholder="Ej: 15"
                      />
                      {[5, 10, 15, 20, 30].map(m => (
                        <button
                          key={m}
                          type="button"
                          className={`prep-time-quick-btn ${Number(prepTimeMinutes) === m ? 'active-preset' : ''}`}
                          onClick={() => setPrepTimeMinutes(String(m))}
                        >
                          {m}m
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="form-group">
                    <label className="form-label">Notas de montaje / emplatado</label>
                    <textarea
                      rows={4}
                      value={notes}
                      onChange={e => setNotes(e.target.value)}
                      className="form-input-premium prep-notes-textarea"
                      placeholder="Orden de montaje en bandeja/bento, guarniciones finales, salsa aparte, temperatura de pase..."
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </aside>

        {/* ZONA IZQUIERDA (Sticky 310px desktop / 320px tablet): Emplatado Final */}
        <div className="cockpit-zone-identity bento-left-column premium-form-card">
          <h3 className="section-title mb-4">
            <CookingPot size={20} className="text-sky-500" /> Emplatado Final
          </h3>
          <div className="space-y-6">
            <PhotoSelector 
              imageUrl={imageUrl}
              onUpload={handleUpload}
              onRemove={handleRemoveImage}
              disabled={!canEditRecipes}
              uploading={isUploadingPhoto}
              aspectRatio={16 / 10}
              label="Emplatado Final"
              placeholder="Subir foto del plato"
            />
            
            <div>
              <label className="form-label">{isJa ? '商品名（スペイン語・管理用）' : 'Nombre del Producto'}</label>
              <input 
                type="text" 
                value={bentoName} 
                onChange={e => setBentoName(e.target.value)}
                className="form-input-premium"
                placeholder="Ej: Bandeja Premium..."
              />
            </div>

            <div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                <label className="form-label" style={{ marginBottom: 0 }}>🇯🇵 {t('common.japaneseNameLabel')} <span className="text-slate-400 font-normal">({t('common.optional')})</span></label>
                {nanaAllowed && canEditRecipes && (
                  <button
                    type="button"
                    onClick={handleTranslateWithNana}
                    disabled={translatingJa || !bentoName?.trim()}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      padding: '3px 9px',
                      borderRadius: '999px',
                      border: '1px solid #38bdf8',
                      background: '#f0f9ff',
                      color: '#0369a1',
                      fontSize: '0.72rem',
                      fontWeight: 800,
                      cursor: translatingJa ? 'wait' : 'pointer',
                    }}
                  >
                    {translatingJa ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
                    <span>{t('nana.translateWithNana')}</span>
                  </button>
                )}
              </div>
              <input
                type="text"
                value={nameJa}
                onChange={e => setNameJa(e.target.value)}
                className="form-input-premium"
                placeholder={t('common.japaneseNamePlaceholder')}
                disabled={!canEditRecipes}
              />
            </div>

            <div>
              <label className="form-label">🇯🇵 {t('common.japaneseDescLabel')} <span className="text-slate-400 font-normal">({t('common.optional')})</span></label>
              <input
                type="text"
                value={descriptionJa}
                onChange={e => setDescriptionJa(e.target.value)}
                className="form-input-premium"
                placeholder={t('common.japaneseDescPlaceholder')}
                disabled={!canEditRecipes}
              />
            </div>

            <div>
              <label className="form-label">Familia (Bento &amp; Teishoku)</label>
              <select
                value={prepCategoryId}
                onChange={e => setPrepCategoryId(e.target.value)}
                className="form-input-premium form-select-premium"
              >
                {bentoFamilyCats.map(c => (
                  <option key={c.id} value={c.id}>{c.Name}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="form-label">Categoría del Menú (TPV)</label>
              <div className="custom-dropdown-container">
                <button
                  type="button"
                  className="custom-dropdown-trigger"
                  onClick={() => setIsCatDropdownOpen(!isCatDropdownOpen)}
                >
                  <span>
                    {menuCategories.find(c => c.id === menuCategoryId)?.name || 'Selecciona categoría'}
                  </span>
                  <ChevronDown className={`dropdown-arrow ${isCatDropdownOpen ? 'open' : ''}`} size={16} />
                </button>
                {isCatDropdownOpen && (
                  <div className="custom-dropdown-menu">
                    <div 
                      className={`custom-dropdown-item ${!menuCategoryId ? 'active' : ''}`}
                      onClick={() => { setMenuCategoryId(''); setIsCatDropdownOpen(false); }}
                    >
                      Ninguna
                    </div>
                    {menuCategories.filter(c => c.is_active).map(c => (
                      <div
                        key={c.id}
                        className={`custom-dropdown-item ${menuCategoryId === c.id ? 'active' : ''}`}
                        onClick={() => { setMenuCategoryId(c.id); setIsCatDropdownOpen(false); }}
                      >
                        {c.name}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="form-label">PVP Sugerido</label>
                <div 
                  className="numpad-control bg-white pr-10 relative"
                  data-keypad-trigger="true"
                  tabIndex={0}
                  onClick={() => openNumPad('salePrice', 'PVP Sugerido (€)')}
                >
                  {salePrice || <span className="numpad-placeholder">0.00</span>}
                  <span className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 font-bold">€</span>
                </div>
              </div>
              <div>
                <label className="form-label">Rinde (Unid/Porciones)</label>
                <div className="flex gap-2">
                  <div 
                    className="numpad-control bg-white flex-1"
                    data-keypad-trigger="true"
                    tabIndex={0}
                    onClick={() => openNumPad('portions', 'Rinde (Unid/Porciones)')}
                  >
                    {portions || <span className="numpad-placeholder">1</span>}
                  </div>
                  <select
                    value={unitId}
                    onChange={e => setUnitId(e.target.value)}
                    className="form-input-premium form-select-premium"
                    style={{ minWidth: '80px' }}
                  >
                    <option value="">...</option>
                    {units.map(u => (
                      <option key={u.id} value={u.id}>{u.name}</option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* ZONA CENTRAL (Protagonista 1fr): Componentes del Bento */}
        <div className="cockpit-zone-components bento-right-column bg-white rounded-3xl shadow-sm border border-slate-100 overflow-hidden">
          <div
            className="section-header tech-collapsible-header in-card-padded mb-0 border-none"
            onClick={() => toggleSection('components')}
          >
            <button
              type="button"
              className="tech-collapsible-trigger"
              aria-expanded={openSections.components}
              onClick={(e) => {
                e.stopPropagation();
                toggleSection('components');
              }}
            >
              <h3 className="section-title">
                <LayoutGrid size={20} className="text-sky-500" /> Componentes del Bento
              </h3>
              <span className={`tech-collapsible-pill ${items.length === 0 ? 'status-muted' : ''}`}>
                {items.length} {items.length === 1 ? 'ítem' : 'ítems'}
              </span>
            </button>

            <div className="tech-collapsible-actions">
              {canEditRecipes && (
                <button
                  type="button"
                  className="btn-add-item-small"
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpenSections(prev => ({ ...prev, components: true }));
                    setShowSelector(true);
                  }}
                >
                  <Plus size={14} /> Añadir
                </button>
              )}
              <span
                className={`tech-collapsible-chevron ${openSections.components ? 'is-open' : ''}`}
                aria-hidden="true"
              >
                <ChevronDown size={17} />
              </span>
            </div>
          </div>

          <div className="px-6 pb-6 pt-1">
            <div
              className={`tech-collapsible-body ${openSections.components ? 'is-open' : ''}`}
              aria-hidden={!openSections.components}
              inert={!openSections.components}
            >
              <div className="tech-collapsible-inner">
                <div className="tech-collapsible-inner-pad-lg">
                  {items.length === 0 ? (
                    <div className="text-center py-12">
                      <Carrot className="mx-auto text-slate-100 mb-2" size={48} />
                      <p className="text-slate-400 text-sm italic">Configura los componentes de este producto</p>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {items.map(item => {
                        const normUnit = normalizeUnit(item.unit);
                        const isWeight = normUnit === 'g' || normUnit === 'ml';
                        const qty = parseFloat(item.quantity || 0) || 0;
                        const unitCost = parseFloat(item.costPerUnit || 0) || 0;
                        const lineTotal = isWeight ? (qty / 1000) * unitCost : qty * unitCost;
                        const unitPriceSuffix = isWeight ? (normUnit === 'ml' ? 'L' : 'kg') : 'ud';

                        return (
                        <div key={item._key} className="bento-component-row">
                          {/* Lado Izquierdo */}
                          <div className="bento-component-left">
                            <span className="bento-component-name text-sm font-semibold" title={item.name}>{item.name}</span>
                            {item.category_name && (
                              <span className="bento-component-category text-xs text-slate-400">
                                {item.category_name}
                              </span>
                            )}
                          </div>

                          {/* Centro */}
                          <div className="bento-component-center">
                            <div className="bento-qty-input-wrapper" data-keypad-trigger="true" tabIndex={0} onClick={() => openNumPad(item._key, `${item.name} (${item.unit || 'g/ml'})`)}>
                              <input 
                                type="text" 
                                readOnly 
                                value={item.quantity}
                                className="bento-qty-input"
                                placeholder="0"
                              />
                              <span className="bento-qty-unit-label">{item.unit || 'g'}</span>
                            </div>
                          </div>

                          {/* Lado Derecho */}
                          {(canViewCosts || canEditRecipes) && (
                            <div className="bento-component-right">
                              {canViewCosts && (
                                <div className="bento-component-pricing text-right">
                                  <div className="bento-component-total-price text-slate-900 font-extrabold text-sm">
                                    {lineTotal.toFixed(2)}€
                                  </div>
                                  <div className="bento-component-unit-price text-slate-400 text-[10px] font-semibold mt-0.5">
                                    {unitCost.toFixed(2)}€/{unitPriceSuffix}
                                  </div>
                                </div>
                              )}
                              {canEditRecipes && (
                                <button 
                                  onClick={() => removeItem(item._key)}
                                  className="bento-component-delete-btn"
                                  title="Eliminar ingrediente"
                                >
                                  <Trash2 size={16} />
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {showSelector && (
        <SequentialSelector 
          ingredients={ingredients}
          recipes={recipes}
          onSelect={handleSelectComponent}
          onClose={() => setShowSelector(false)}
        />
      )}

      {/* CUSTOM NUMPAD */}
      {numPad && (
        <NumPad
          value={getNumPadValue()}
          onChange={handleNumPadChange}
          onClose={closeNumPad}
          label={numPad.label}
        />
      )}
    </div>
  );
}
