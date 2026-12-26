import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { supabase } from '../lib/supabaseClient';
import { useRecipes } from '../hooks/useRecipes';
import useBentoMaker, { normalizeUnit } from '../hooks/useBentoMaker';
import { useIngredients } from '../hooks/useIngredients';
import { useUnits } from '../hooks/useUnits';
import { usePrepCategories } from '../hooks/usePrepCategories';
import { useMenuCategories } from '../hooks/useMenuCategories';
import { useAppSettings } from '../hooks/useAppSettings';
import { useStaffSession } from '../hooks/useStaffSession';
import { useLanguage } from '../i18n/LanguageContext';
import { Utensils, Package, Plus, X, Save, ArrowLeft, ChevronRight, ChevronDown, LayoutGrid, List, Scale, Trash2, Search, AlertCircle, ChefHat, CheckCircle2, Camera, CookingPot, Loader2, Store, TrendingUp, TrendingDown, Tag, Eye, EyeOff, ArrowUpDown, Maximize2, Clock, Flame, Wrench, BookOpen, Copy, Sparkles } from 'lucide-react';
import { translateRecipeToJapanese } from '../lib/geminiClient';
import { canUseNana } from '../lib/staffPermissions';
import SequentialSelector from '../components/Common/SequentialSelector';
import PhotoSelector from '../components/Common/PhotoSelector';
import ConfirmationModal from '../components/Common/ConfirmationModal';
import DuplicateRecipeModal from '../components/Common/DuplicateRecipeModal';
import CategoryOrderModal from '../components/Common/CategoryOrderModal';
import Lightbox from '../components/Common/Lightbox';
import NumPad from '../components/Common/NumPad';
import AllergenSelector from '../components/Common/AllergenSelector';
import { AllergenBadges } from '../components/Common/AllergenBadges';
import { computeRecipeAllergens } from '../lib/allergens';
import { COOKING_TYPES, COOKING_TYPE_MAP, SUGGESTED_UTENSILS, isBentoFamilyCategory, formatPrepTime, normalizeUtensilsList, normalizeCookingTypes, computeRecipeSaleCost, computePlatosPerBatch } from '../lib/cookingMeta';
import BentoMaker from '../components/BentoMaker/BentoMaker';
import { prepareImageForUpload, uploadImage, deleteImageByUrl } from '../lib/imageUtils';
import '../styles/Common.css';
import './Ingredients.css'; 
import './Preparations.css';

const VIEW_MODE_STORAGE_KEY = 'bachan_preparations_view_mode';

const RECIPE_STATUS_META = {
  borrador: {
    label: 'Borrador',
    color: '#475569',
    bg: '#f1f5f9',
    border: '#cbd5e1',
    dot: '#64748b',
    next: 'en_pruebas',
  },
  en_pruebas: {
    label: 'En pruebas',
    color: '#b45309',
    bg: '#fef3c7',
    border: '#fde68a',
    dot: '#f59e0b',
    next: 'validada',
  },
  validada: {
    label: 'Validada',
    color: '#047857',
    bg: '#d1fae5',
    border: '#a7f3d0',
    dot: '#10b981',
    next: 'borrador',
  },
};

const normalizeSearchText = (text) =>
  (text || '')
    .toString()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

const getInitialViewMode = (preferredDefault = 'auto') => {
  try {
    const saved = localStorage.getItem(VIEW_MODE_STORAGE_KEY);
    if (saved === 'grid' || saved === 'list') return saved;
  } catch {
    // ignore storage errors
  }
  if (preferredDefault === 'grid' || preferredDefault === 'list') {
    return preferredDefault;
  }
  if (typeof window !== 'undefined' && window.innerWidth >= 768) {
    return 'grid';
  }
  return 'list';
};

const getRecipePhotoUrl = (recipe) => {
  const main = typeof recipe?.image_url === 'string' ? recipe.image_url.trim() : '';
  if (main) return main;
  const ref = typeof recipe?.reference_image_url === 'string' ? recipe.reference_image_url.trim() : '';
  return ref || null;
};

const getRecipeInitials = (name) => {
  const words = (name || '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'BC';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
};

function RecipeMedia({ recipe, mode, isPublished, pvp, categoryBadge, onOpenLightbox }) {
  const photoUrl = getRecipePhotoUrl(recipe);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [photoUrl]);

  const hasValidPhoto = Boolean(photoUrl) && !imgFailed;
  const isBento = recipe?.recipe_type === 'bento';

  if (mode === 'grid') {
    return (
      <div className={`prep-card-media ${hasValidPhoto ? 'has-photo' : 'no-photo'}`}>
        {hasValidPhoto ? (
          <>
            <img
              src={photoUrl}
              alt={recipe?.name || 'Elaboración'}
              className="prep-card-img"
              loading="lazy"
              decoding="async"
              onError={() => setImgFailed(true)}
            />
            <button
              type="button"
              className="prep-zoom-btn"
              onClick={(e) => {
                e.stopPropagation();
                onOpenLightbox(photoUrl, recipe?.name || 'Elaboración');
              }}
              aria-label={`Ampliar foto de ${recipe?.name || 'elaboración'}`}
              title="Ver foto ampliada"
            >
              <Maximize2 size={14} />
            </button>
          </>
        ) : (
          <div className="prep-media-placeholder">
            <div className="prep-placeholder-emblem">
              {isBento ? <ChefHat size={24} /> : <CookingPot size={24} />}
            </div>
            <span className="prep-placeholder-tag">Sin foto</span>
          </div>
        )}

        <div className="prep-media-badges">
          {!isBento && (() => {
            const st = RECIPE_STATUS_META[recipe?.recipe_status] || RECIPE_STATUS_META.borrador;
            return (
              <span
                className="prep-media-badge"
                style={{ backgroundColor: st.bg, color: st.color, border: `1px solid ${st.border}` }}
                title={`Estado: ${st.label}`}
              >
                <span style={{ width: 6, height: 6, borderRadius: '50%', backgroundColor: st.dot, display: 'inline-block', marginRight: 4 }} />
                {st.label}
              </span>
            );
          })()}
          {isPublished && (
            <span className="prep-media-badge tpv">
              <Store size={11} />
              {pvp > 0 ? `TPV · ${pvp.toFixed(2)}€` : 'EN TPV'}
            </span>
          )}
          {categoryBadge && (
            <span className="prep-media-badge cat">{categoryBadge}</span>
          )}
        </div>
      </div>
    );
  }

  // Modo Lista Enriquecida: miniatura protagonista cuadrada
  return (
    <div
      className={`prep-list-thumb ${hasValidPhoto ? 'has-photo' : 'no-photo'}`}
      onClick={(e) => {
        if (!hasValidPhoto) return;
        e.stopPropagation();
        onOpenLightbox(photoUrl, recipe?.name || 'Elaboración');
      }}
      title={hasValidPhoto ? 'Ver foto ampliada' : undefined}
    >
      {hasValidPhoto ? (
        <>
          <img
            src={photoUrl}
            alt={recipe?.name || 'Elaboración'}
            className="prep-list-thumb-img"
            loading="lazy"
            decoding="async"
            onError={() => setImgFailed(true)}
          />
          <span className="prep-thumb-zoom-indicator" aria-hidden="true">
            <Maximize2 size={10} />
          </span>
        </>
      ) : (
        <div className="prep-thumb-placeholder">
          {isBento ? <ChefHat size={18} /> : <CookingPot size={18} />}
          <span className="prep-thumb-initials">{getRecipeInitials(recipe?.name)}</span>
        </div>
      )}
      {!isBento && (() => {
        const st = RECIPE_STATUS_META[recipe?.recipe_status] || RECIPE_STATUS_META.borrador;
        return (
          <span
            style={{
              position: 'absolute',
              top: 4,
              left: 4,
              width: 9,
              height: 9,
              borderRadius: '50%',
              backgroundColor: st.dot,
              border: '1.5px solid #ffffff',
              boxShadow: '0 1px 2px rgba(0,0,0,0.25)',
            }}
            title={`Estado: ${st.label}`}
          />
        );
      })()}
    </div>
  );
}

export function Preparations({ mode = 'elaboraciones' }) {
  const isBentoMode = mode === 'bento_teishoku';
  const { recipes, loading, deleteRecipe, duplicateRecipe, fetchRecipes, togglePublish } = useRecipes(
    isBentoMode ? 'bento' : 'elaboracion'
  );
  const { categories: prepCats, reorderCategories: reorderPrepCategories } = usePrepCategories();
  const { categories: menuCats } = useMenuCategories();
  const { operationsUxConfig } = useAppSettings();
  const { activeStaff, permissions } = useStaffSession();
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
  const { t, isJa, getLocalizedName, translateCategory } = useLanguage();
  const canViewCosts = Boolean(permissions?.can_view_costs);
  const canEditRecipes = Boolean(permissions?.can_edit_recipes);
  const [editingRecipe, setEditingRecipe] = useState(null);
  const [activeTabId, setActiveTabId] = useState(isBentoMode ? 'ALL' : null);
  const [searchTerm, setSearchTerm] = useState('');
  const [viewMode, setViewMode] = useState(() => getInitialViewMode(operationsUxConfig?.defaultListView));
  const [orderModalOpen, setOrderModalOpen] = useState(false);

  const visibleCats = useMemo(() => {
    const all = prepCats || [];
    if (isBentoMode) {
      const order = ['bentos', 'e-bentos', 'teishoku'];
      return all
        .filter(isBentoFamilyCategory)
        .sort((a, b) => {
          const ia = order.indexOf((a?.Name || '').trim().toLowerCase());
          const ib = order.indexOf((b?.Name || '').trim().toLowerCase());
          return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
        });
    }
    return all.filter(c => !isBentoFamilyCategory(c));
  }, [prepCats, isBentoMode]);

  useEffect(() => {
    setEditingRecipe(null);
    setSearchTerm('');
    setActiveTabId(isBentoMode ? 'ALL' : null);
  }, [isBentoMode]);

  const handleViewModeChange = useCallback((nextViewMode) => {
    setViewMode(nextViewMode);
    try {
      localStorage.setItem(VIEW_MODE_STORAGE_KEY, nextViewMode);
    } catch {
      // ignore storage errors
    }
  }, []);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [duplicateTarget, setDuplicateTarget] = useState(null);
  const [lightbox, setLightbox] = useState({ isOpen: false, imageUrl: '', title: '' });
  // publishAction: { id, price, cost, name, menuCategoryId }
  const [publishAction, setPublishAction] = useState(null);
  const [saving, setSaving] = useState(false);
  const [pvpModalOpen, setPvpModalOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState('all');
  
  const activeTabName = useMemo(() => {
    if (activeTabId === 'ALL') return 'Todos';
    return (visibleCats || []).find(c => c.id === activeTabId)?.Name || '';
  }, [visibleCats, activeTabId]);

  const prepCatNameById = useMemo(() => {
    const map = {};
    (prepCats || []).forEach(c => {
      if (c?.id) map[c.id] = c.Name || '';
    });
    return map;
  }, [prepCats]);

  const normalizedQuery = useMemo(() => normalizeSearchText(searchTerm), [searchTerm]);
  const isSearching = normalizedQuery.length > 0;

  useEffect(() => {
    if (isBentoMode) {
      if (!activeTabId) setActiveTabId('ALL');
      return;
    }
    if (visibleCats && visibleCats.length > 0) {
      const stillValid = visibleCats.some(c => c.id === activeTabId);
      if (!activeTabId || !stillValid) {
        setTimeout(() => setActiveTabId(visibleCats[0].id), 0);
      }
    }
  }, [visibleCats, activeTabId, isBentoMode]);

  const handleEditClose = useCallback(() => {
    setEditingRecipe(null);
    fetchRecipes();
  }, [fetchRecipes]);

  const handleOpenEditor = useCallback((recipe = null) => {
    if (!recipe) {
      const defaultCatId = isBentoMode
        ? (activeTabId && activeTabId !== 'ALL' ? activeTabId : (visibleCats[0]?.id || ''))
        : activeTabId;
      setEditingRecipe({ name: '', portions: 1, items: [], preparation_category_Id: defaultCatId });
    } else {
      setEditingRecipe(recipe);
    }
  }, [activeTabId, isBentoMode, visibleCats]);

  const filteredRecipes = useMemo(() => {
    if (!recipes || !Array.isArray(recipes)) return [];

    if (isSearching) {
      const startsWithMatches = [];
      const containsMatches = [];

      for (const r of recipes) {
        const normName = normalizeSearchText(r?.name);
        if (!normName) continue;
        if (normName.startsWith(normalizedQuery)) {
          startsWithMatches.push(r);
        } else if (normName.includes(normalizedQuery)) {
          containsMatches.push(r);
        }
      }

      const byAlphaAsc = (a, b) =>
        (a?.name || '').localeCompare(b?.name || '', 'es', { sensitivity: 'base' });

      startsWithMatches.sort(byAlphaAsc);
      containsMatches.sort(byAlphaAsc);

      return [...startsWithMatches, ...containsMatches];
    }

    let baseList = recipes;
    if (!isBentoMode && statusFilter !== 'all') {
      baseList = recipes.filter(r => (r.recipe_status || 'borrador') === statusFilter);
    }

    if (isBentoMode && activeTabId === 'ALL') {
      return baseList;
    }

    return baseList.filter(r => r.preparation_category_Id === activeTabId);
  }, [recipes, activeTabId, isBentoMode, isSearching, normalizedQuery, statusFilter]);

  const handleRequestDelete = useCallback(async (id) => {
    if (operationsUxConfig?.confirmBeforeDelete === false) {
      const result = await deleteRecipe(id);
      if (!result.success) alert('Error al eliminar: ' + result.error);
      return;
    }
    setConfirmDelete(id);
  }, [operationsUxConfig?.confirmBeforeDelete, deleteRecipe]);

  const handleDelete = useCallback(async () => {
    if (!confirmDelete) return;
    const result = await deleteRecipe(confirmDelete);
    if (!result.success) {
      alert('Error al eliminar: ' + result.error);
    }
    setConfirmDelete(null);
  }, [confirmDelete, deleteRecipe]);

  const handleToggleStore = async (recipe) => {
    if (!recipe.is_published) {
      // Open rich PVP modal before publishing
      const defaultServingW =
        recipe.yield_scenario === 'weight'
          ? (Number(recipe.serving_weight_g) > 0
              ? String(recipe.serving_weight_g)
              : Number(recipe.net_yield) > 0
                ? String(Math.round(Number(recipe.net_yield)))
                : '')
          : '';
      setPublishAction({
        id: recipe.id,
        price: recipe.sale_price?.toString() || '0',
        cost: computeRecipeSaleCost(recipe),
        costPerKg: Number(recipe.cost_per_portion || 0),
        yieldScenario: recipe.yield_scenario || 'units',
        netYield: Number(recipe.net_yield || 0),
        servingWeightG: defaultServingW,
        name: recipe.name,
        menuCategoryId: recipe.menu_category_id || ''
      });
      setPvpModalOpen(true);
    } else {
      // Unpublish directly
      setSaving(true);
      const res = await togglePublish(recipe.id, true, recipe.sale_price);
      await fetchRecipes();
      setSaving(false);
      if (!res.success) alert(res.error);
    }
  };

  const handleConfirmPublish = async () => {
    if (!publishAction) return;
    setSaving(true);
    const servingArg =
      publishAction.yieldScenario === 'weight'
        ? publishAction.servingWeightG
        : undefined;
    const res = await togglePublish(
      publishAction.id,
      false,
      publishAction.price,
      publishAction.menuCategoryId,
      servingArg
    );
    await fetchRecipes();
    setSaving(false);
    if (!res.success) {
      alert(res.error || 'No se pudo publicar en el TPV');
      return;
    }
    setPvpModalOpen(false);
    setPublishAction(null);
  };

  const existingRecipeNames = useMemo(
    () => (recipes || []).map((r) => r?.name).filter(Boolean),
    [recipes]
  );

  const handleConfirmDuplicate = useCallback(async (newName) => {
    if (!duplicateTarget?.id) return;
    const res = await duplicateRecipe(duplicateTarget.id, newName);
    if (!res.success) {
      throw new Error(res.error || 'No se pudo duplicar la ficha.');
    }
    setDuplicateTarget(null);
    setEditingRecipe(res.recipe);
  }, [duplicateTarget, duplicateRecipe]);

  const duplicateModalNode = (
    <DuplicateRecipeModal
      isOpen={Boolean(duplicateTarget)}
      sourceRecipe={duplicateTarget}
      existingNames={existingRecipeNames}
      onClose={() => setDuplicateTarget(null)}
      onConfirm={handleConfirmDuplicate}
    />
  );

  if (editingRecipe) {
    if (isBentoMode || editingRecipe.recipe_type === 'bento') {
      return (
        <>
          <BentoMaker 
            key={editingRecipe.id || 'new-bento'}
            recipe={editingRecipe} 
            onClose={handleEditClose}
            onDuplicate={canEditRecipes && editingRecipe.id ? () => setDuplicateTarget(editingRecipe) : null}
          />
          {duplicateModalNode}
        </>
      );
    }

    return (
      <>
        <PreparationEditor 
          key={editingRecipe.id || 'new-prep'}
          recipe={editingRecipe} 
          onClose={handleEditClose} 
          prepCats={visibleCats}
          onDuplicate={canEditRecipes && editingRecipe.id ? () => setDuplicateTarget(editingRecipe) : null}
        />
        {duplicateModalNode}
      </>
    );
  }

  // SECURITY CHECK (Prioridad 911): Prevent white screen if recipes or prepCats are null/undefined
  if (!recipes || !Array.isArray(recipes) || !prepCats) {
    return (
      <div className="page-container flex justify-center items-center h-64 text-slate-400">
        <div className="text-center">
          <Loader2 className="animate-spin mx-auto mb-4 text-slate-300" size={32} />
          <p>Cargando datos o sincronizando...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="page-container prep-page fade-in">
      <div className="page-header prep-page-header">
        <div>
          <h1 className="page-title">{isBentoMode ? t('kitchen.bentoTitle') : t('kitchen.preparationsTitle')}</h1>
          <p className="page-subtitle">
            {isBentoMode
              ? (isJa ? '弁当・E-弁当・定食の構成、原価率、粗利およびPOSメニュー管理' : 'Ensamblaje de bentos, e-bentos y teishoku, escandallos, márgenes y carta TPV')
              : (isJa ? '仕込み・ベースレシピ・調理手順カードおよび売価管理' : 'Gestiona la mise en place, recetas base, fichas de cocina y precios de venta')}
          </p>
        </div>
        <div className="prep-header-actions">
          <div className="prep-view-toggle" role="group" aria-label="Modo de visualización">
            <button
              type="button"
              className={`prep-view-btn ${viewMode === 'list' ? 'active' : ''}`}
              onClick={() => handleViewModeChange('list')}
              aria-pressed={viewMode === 'list'}
              title="Vista lista compacta con miniaturas"
            >
              <List size={17} />
            </button>
            <button
              type="button"
              className={`prep-view-btn ${viewMode === 'grid' ? 'active' : ''}`}
              onClick={() => handleViewModeChange('grid')}
              aria-pressed={viewMode === 'grid'}
              title="Vista cuadrícula con fotos protagonistas"
            >
              <LayoutGrid size={17} />
            </button>
          </div>
          {!isBentoMode && canEditRecipes && (
            <button
              type="button"
              className="btn-reorder-categories"
              onClick={() => setOrderModalOpen(true)}
              title="Ordenar categorías de elaboraciones"
            >
              <ArrowUpDown size={18} />
              <span>Ordenar</span>
            </button>
          )}
          {canEditRecipes && (
            <button
              className="btn-icon-main"
              onClick={() => handleOpenEditor()}
              title={isBentoMode ? 'Nuevo Bento / Teishoku' : 'Nueva elaboración'}
            >
              <Plus size={24} />
            </button>
          )}
        </div>
      </div>

      <div className="preparations-search-section">
        <div className="search-wrapper preparations-search-wrapper">
          <Search
            className="preparations-search-icon"
            size={18}
            aria-hidden="true"
          />
          <input
            type="search"
            placeholder={
              isJa
                ? t('kitchen.searchRecipes')
                : isBentoMode
                  ? 'Buscar bento o teishoku por nombre...'
                  : 'Buscar elaboración por nombre...'
            }
            aria-label={isBentoMode ? 'Buscar bento o teishoku por nombre' : 'Buscar elaboración por nombre'}
            className="search-input preparations-search-input"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
          {searchTerm && (
            <button
              type="button"
              className="preparations-search-clear"
              onClick={() => setSearchTerm('')}
              aria-label="Limpiar búsqueda"
              title="Limpiar búsqueda"
            >
              <X size={16} />
            </button>
          )}
        </div>
        {isSearching && (
          <p className="preparations-search-meta" role="status" aria-live="polite">
            Buscando en {isBentoMode ? 'Bento&Teishoku' : 'todas las categorías'} · {filteredRecipes.length}{' '}
            {filteredRecipes.length === 1 ? 'resultado' : 'resultados'}
          </p>
        )}
      </div>

      {!isBentoMode && (
        <div className="prep-status-filters" role="group" aria-label="Filtrar por estado de elaboración">
          {[
            { id: 'all', label: 'Todos' },
            { id: 'borrador', label: 'Borrador', dot: RECIPE_STATUS_META.borrador.dot },
            { id: 'en_pruebas', label: 'En pruebas', dot: RECIPE_STATUS_META.en_pruebas.dot },
            { id: 'validada', label: 'Validada', dot: RECIPE_STATUS_META.validada.dot },
          ].map((opt) => {
            const active = statusFilter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setStatusFilter(opt.id)}
                className={`prep-status-pill ${active ? 'is-active' : ''}`}
              >
                {opt.dot && (
                  <span
                    className="prep-status-dot"
                    style={{ backgroundColor: opt.dot }}
                    aria-hidden="true"
                  />
                )}
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>
      )}

      <div className={`category-tabs-wrapper ${isSearching ? 'preparations-tabs-dimmed' : ''}`}>
        <div className="category-tabs">
          {isBentoMode && (
            <button
              type="button"
              className={`category-tab ${!isSearching && activeTabId === 'ALL' ? 'active' : ''}`}
              onClick={() => {
                setActiveTabId('ALL');
                if (isSearching) setSearchTerm('');
              }}
            >
              {t('common.all')}
            </button>
          )}
          {(visibleCats || []).map((cat, index) => (
            <button 
              key={cat?.id || index} 
              className={`category-tab ${!isSearching && activeTabId === cat?.id ? 'active' : ''}`}
              onClick={() => {
                setActiveTabId(cat?.id);
                if (isSearching) setSearchTerm('');
              }}
            >
              {translateCategory(cat?.Name) || (isJa ? '名称未設定' : 'Sin Nombre')}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className={viewMode === 'grid' ? 'prep-grid' : 'prep-list'}>
          {[1, 2, 3, 4, 5, 6].map(i => (
            <div key={i} className={viewMode === 'grid' ? 'prep-skeleton-grid-card' : 'skeleton-card'}>
              {viewMode === 'grid' ? (
                <>
                  <div className="prep-skeleton-media shimmer" />
                  <div className="prep-skeleton-body">
                    <div className="skeleton-text-main shimmer" />
                    <div className="skeleton-text-sub shimmer" />
                  </div>
                </>
              ) : (
                <>
                  <div className="skeleton-icon shimmer" />
                  <div>
                    <div className="skeleton-text-main shimmer" />
                    <div className="skeleton-text-sub shimmer" />
                  </div>
                  <div className="skeleton-price shimmer" />
                </>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div className={viewMode === 'grid' ? 'prep-grid' : 'prep-list'}>
          {(filteredRecipes || []).map((recipe, index) => {
            const recipeCategoryName = prepCatNameById[recipe?.preparation_category_Id] || (recipe?.recipe_type === 'bento' ? 'Bentos' : '');
            const cost = Number(recipe?.cost_per_portion || 0);
            const pvp = Number(recipe?.sale_price || 0);
            const isPublished = Boolean(recipe?.is_published);
            const isWeight = recipe?.yield_scenario === 'weight';
            const servingW = Number(recipe?.serving_weight_g || 0);
            const saleCost = computeRecipeSaleCost(recipe);
            const hasDualSaleCost = isWeight && (servingW > 0 || isPublished);
            const cookingMetaList = normalizeCookingTypes(recipe?.cooking_type)
              .map(ct => COOKING_TYPE_MAP[ct])
              .filter(Boolean);
            const prepTimeLabel = formatPrepTime(recipe?.prep_time_minutes);
            const showCatBadge = isSearching || (isBentoMode && activeTabId === 'ALL');
            const yieldText = recipe?.yield_scenario === 'weight'
              ? (recipe.net_yield >= 1000 ? `${(recipe.net_yield / 1000).toFixed(2)} Kg` : `${recipe.net_yield || 0} g`)
              : `${recipe?.portions || 0} ${recipe?.unit_name || 'ud'}`;

            const openLightbox = (imageUrl, title) =>
              setLightbox({ isOpen: true, imageUrl, title });

            if (viewMode === 'grid') {
              return (
                <article
                  key={recipe?.id || index}
                  className={`prep-grid-card ${isPublished ? 'is-published' : ''}`}
                  onClick={() => handleOpenEditor(recipe)}
                >
                  <RecipeMedia
                    recipe={recipe}
                    mode="grid"
                    isPublished={isPublished}
                    pvp={pvp}
                    categoryBadge={showCatBadge ? recipeCategoryName : ''}
                    onOpenLightbox={openLightbox}
                  />

                  <div className="prep-card-body">
                    <h3 className="prep-card-title">{getLocalizedName(recipe) || (isJa ? '名称未設定レシピ' : 'Receta sin nombre')}</h3>
                    <p className="prep-card-meta">
                      RINDE: {yieldText}
                      {(isWeight && servingW > 0) && ` · ${Math.round(servingW)}g/rac`}
                      {(recipe?.platos_estimados > 0) && ` · 🍽️ ${recipe?.platos_estimados} platos`}
                    </p>
                    {(cookingMetaList.length > 0 || prepTimeLabel) && (
                      <div className="prep-tech-chips">
                        {cookingMetaList.map(cm => (
                          <span
                            key={cm.value}
                            className="prep-tech-chip"
                            style={{ background: cm.bg, color: cm.color, borderColor: cm.border }}
                          >
                            {cm.emoji} {cm.label}
                          </span>
                        ))}
                        {prepTimeLabel && (
                          <span className="prep-tech-chip time">
                            <Clock size={10} /> {prepTimeLabel}
                          </span>
                        )}
                      </div>
                    )}
                    {Array.isArray(recipe?.allergens) && recipe.allergens.length > 0 && (
                      <div style={{ marginTop: '6px' }}>
                        <AllergenBadges allergens={recipe.allergens} size="xs" maxVisible={6} />
                      </div>
                    )}
                  </div>

                  <div className="prep-card-footer" onClick={(e) => e.stopPropagation()}>
                    {canViewCosts ? (
                      <div className="prep-card-costs">
                        <span
                          className="financial-pill"
                          title={hasDualSaleCost ? `Coste ración: ${saleCost.toFixed(2)}€ · Sub-receta: ${cost.toFixed(2)}€/kg` : undefined}
                        >
                          <span className="pill-label">C:</span>
                          {hasDualSaleCost ? (
                            <>
                              <span>{saleCost.toFixed(2)}€</span>
                              <span className="financial-pill-sub">({cost.toFixed(2)}€/kg)</span>
                            </>
                          ) : (
                            <span>{cost > 0 ? `${cost.toFixed(2)}€${isWeight ? '/kg' : ''}` : '0.00€'}</span>
                          )}
                        </span>
                        {isPublished && pvp > 0 && (
                          <span className="financial-pill published-pvp">
                            <span className="pill-label">PVP:</span>
                            <span>{pvp.toFixed(2)}€</span>
                          </span>
                        )}
                      </div>
                    ) : (
                      <div className="prep-card-costs">
                        <span className="financial-pill" style={{ background: '#f1f5f9', color: '#475569' }}>
                          Ficha técnica
                        </span>
                      </div>
                    )}

                    {canEditRecipes && (
                      <div className="prep-card-actions">
                        <button
                          type="button"
                          className={`tpv-store-btn ${isPublished ? 'active' : ''}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleToggleStore(recipe);
                          }}
                          title={isPublished ? `Publicado en TPV · PVP ${pvp.toFixed(2)}€ — Click para despublicar` : 'Publicar en TPV (configura PVP)'}
                          aria-label={isPublished ? 'Despublicar del TPV' : 'Publicar en TPV'}
                        >
                          {saving && publishAction?.id === recipe.id
                            ? <Loader2 size={16} className="animate-spin" />
                            : <Store size={16} />}
                        </button>

                        <span className="prep-action-divider" aria-hidden="true" />

                        <button
                          type="button"
                          className="prep-duplicate-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDuplicateTarget(recipe);
                          }}
                          title="Duplicar ficha"
                          aria-label={`Duplicar ${recipe?.name || 'ficha'}`}
                        >
                          <Copy size={16} />
                        </button>

                        <span className="prep-action-divider" aria-hidden="true" />

                        <button
                          type="button"
                          className="prep-delete-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRequestDelete(recipe?.id);
                          }}
                          title="Eliminar elaboración"
                          aria-label={`Eliminar ${recipe?.name || 'elaboración'}`}
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    )}
                  </div>
                </article>
              );
            }

            // Vista Lista Enriquecida con miniatura protagonista
            return (
              <article
                key={recipe?.id || index}
                className={`prep-list-card ${isPublished ? 'is-published' : ''}`}
                onClick={() => handleOpenEditor(recipe)}
              >
                <div className="prep-list-left">
                  <RecipeMedia
                    recipe={recipe}
                    mode="list"
                    isPublished={isPublished}
                    pvp={pvp}
                    categoryBadge=""
                    onOpenLightbox={openLightbox}
                  />

                  <div className="prep-list-info">
                    <div className="prep-list-title-row">
                      <h3 className="prep-list-title">{getLocalizedName(recipe) || (isJa ? '名称未設定レシピ' : 'Receta sin nombre')}</h3>
                      {showCatBadge && recipeCategoryName && (
                        <span className="preparations-category-pill">{recipeCategoryName}</span>
                      )}
                      {cookingMetaList.map(cm => (
                        <span
                          key={cm.value}
                          className="prep-tech-chip"
                          style={{ background: cm.bg, color: cm.color, borderColor: cm.border }}
                        >
                          {cm.emoji} {cm.label}
                        </span>
                      ))}
                      {prepTimeLabel && (
                        <span className="prep-tech-chip time">
                          <Clock size={10} /> {prepTimeLabel}
                        </span>
                      )}
                    </div>
                    <p className="prep-list-meta">
                      RINDE: {yieldText}
                      {(isWeight && servingW > 0) && ` · ${Math.round(servingW)}g/rac`}
                      {(recipe?.platos_estimados > 0) && ` · 🍽️ ${recipe?.platos_estimados} platos`}
                    </p>
                    {Array.isArray(recipe?.allergens) && recipe.allergens.length > 0 && (
                      <div style={{ marginTop: '4px' }}>
                        <AllergenBadges allergens={recipe.allergens} size="xs" maxVisible={6} />
                      </div>
                    )}
                    {canViewCosts && (
                      <div className="prep-list-pills-mobile" onClick={(e) => e.stopPropagation()}>
                        <span className="financial-pill">
                          <span className="pill-label">C:</span>
                          {hasDualSaleCost ? (
                            <>
                              <span>{saleCost.toFixed(2)}€</span>
                              <span className="financial-pill-sub">({cost.toFixed(2)}€/kg)</span>
                            </>
                          ) : (
                            <span>{cost > 0 ? `${cost.toFixed(2)}€${isWeight ? '/kg' : ''}` : '0.00€'}</span>
                          )}
                        </span>
                        {isPublished && pvp > 0 && (
                          <span className="financial-pill published-pvp">
                            <span className="pill-label">PVP:</span>
                            <span>{pvp.toFixed(2)}€</span>
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <div className="prep-list-right" onClick={(e) => e.stopPropagation()}>
                  {canViewCosts && (
                    <div className="prep-list-pills-desktop">
                      <span
                        className="financial-pill"
                        title={hasDualSaleCost ? `Coste ración: ${saleCost.toFixed(2)}€ · Sub-receta: ${cost.toFixed(2)}€/kg` : undefined}
                      >
                        <span className="pill-label">C:</span>
                        {hasDualSaleCost ? (
                          <>
                            <span>{saleCost.toFixed(2)}€</span>
                            <span className="financial-pill-sub">({cost.toFixed(2)}€/kg)</span>
                          </>
                        ) : (
                          <span>{cost > 0 ? `${cost.toFixed(2)}€${isWeight ? '/kg' : ''}` : '0.00€'}</span>
                        )}
                      </span>
                      {isPublished && pvp > 0 && (
                        <span className="financial-pill published-pvp">
                          <span className="pill-label">PVP:</span>
                          <span>{pvp.toFixed(2)}€</span>
                        </span>
                      )}
                    </div>
                  )}

                  {canEditRecipes && (
                    <div className="prep-card-actions">
                      <button
                        type="button"
                        className={`tpv-store-btn ${isPublished ? 'active' : ''}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleToggleStore(recipe);
                        }}
                        title={isPublished ? `Publicado en TPV · PVP ${pvp.toFixed(2)}€ — Click para despublicar` : 'Publicar en TPV (configura PVP)'}
                        aria-label={isPublished ? 'Despublicar del TPV' : 'Publicar en TPV'}
                      >
                        {saving && publishAction?.id === recipe.id
                          ? <Loader2 size={16} className="animate-spin" />
                          : <Store size={16} />}
                      </button>

                      <span className="prep-action-divider" aria-hidden="true" />

                      <button
                        type="button"
                        className="prep-duplicate-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDuplicateTarget(recipe);
                        }}
                        title="Duplicar ficha"
                        aria-label={`Duplicar ${recipe?.name || 'ficha'}`}
                      >
                        <Copy size={16} />
                      </button>

                      <span className="prep-action-divider" aria-hidden="true" />

                      <button
                        type="button"
                        className="prep-delete-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRequestDelete(recipe?.id);
                        }}
                        title="Eliminar elaboración"
                        aria-label={`Eliminar ${recipe?.name || 'elaboración'}`}
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  )}

                  <ChevronRight size={16} className="prep-list-chevron" aria-hidden="true" />
                </div>
              </article>
            );
          })}

          {(!filteredRecipes || filteredRecipes.length === 0) && (
            <div className="col-span-full py-16 bg-slate-50/50 rounded-[32px] border border-dashed border-slate-200 fade-in" style={{ textAlign: 'center', gridColumn: '1 / -1' }}>
              <div className="w-16 h-16 bg-white text-slate-200 rounded-full flex items-center justify-center mb-4 mx-auto shadow-sm">
                {isSearching ? <Search size={30} /> : <CookingPot size={32} />}
              </div>
              <h3 className="text-slate-400 font-bold text-sm mb-1">
                {isSearching ? 'Sin coincidencias' : (isBentoMode ? 'No hay bentos ni teishoku' : 'No hay elaboraciones')}
              </h3>
              <p className="text-slate-400 text-xs max-w-[280px] mx-auto">
                {isSearching
                  ? `No se encontró ningún resultado cuyo nombre coincida con "${searchTerm.trim()}".`
                  : `No se encontraron recetas para la categoría ${activeTabName || 'seleccionada'}.`}
              </p>
              {isSearching && (
                <button
                  type="button"
                  className="preparations-empty-clear-btn"
                  onClick={() => setSearchTerm('')}
                >
                  <X size={14} />
                  Limpiar búsqueda
                </button>
              )}
            </div>
          )}
        </div>
      )}
      <ConfirmationModal
        isOpen={!!confirmDelete}
        onClose={() => setConfirmDelete(null)}
        onConfirm={handleDelete}
        title="¿Eliminar elaboración?"
        message="Esta acción no se puede deshacer y eliminará permanentemente la receta y sus costos asociados."
      />
      <Lightbox 
        isOpen={lightbox.isOpen}
        imageUrl={lightbox.imageUrl}
        title={lightbox.title}
        onClose={() => setLightbox({ ...lightbox, isOpen: false })}
      />

      {/* ── Modal Ordenar Categorías de Elaboraciones ─────────────── */}
      <CategoryOrderModal
        isOpen={orderModalOpen}
        title="Ordenar Categorías de Elaboraciones"
        subtitle="Arrastra o usa las flechas para fijar el orden de pestañas y desplegables"
        items={visibleCats}
        labelField="Name"
        onClose={() => setOrderModalOpen(false)}
        onSave={reorderPrepCategories}
      />

      {/* ── PVP / TPV Modal ───────────────────────────────────────── */}
      {pvpModalOpen && publishAction && (
        <PvpPublishModal
          item={publishAction}
          menuCats={menuCats}
          saving={saving}
          onChange={(patch) => setPublishAction(prev => ({ ...prev, ...patch }))}
          onClose={() => { setPvpModalOpen(false); setPublishAction(null); }}
          onConfirm={handleConfirmPublish}
        />
      )}

      {/* ── Modal Duplicar Ficha ──────────────────────────────────── */}
      {duplicateModalNode}
    </div>
  );
}

function PreparationEditor({ recipe, onClose, prepCats, onDuplicate = null }) {
  const { t, isJa } = useLanguage();
  const { 
    bentoName, setBentoName, 
    nameJa, setNameJa,
    descriptionJa, setDescriptionJa,
    salePrice, setSalePrice,
    portions, setPortions,
    unitId, setUnitId,
    prepCategoryId, setPrepCategoryId,
    platosEstimados, setPlatosEstimados,
    items, addItem, updateItemQuantity, removeItem,
    yieldScenario, setYieldScenario,
    adjustmentPercent, setAdjustmentPercent,
    servingWeightG, setServingWeightG,
    totals, saveBento, loadRecipeItems,
    imageUrl, setImageUrl,
    notes, setNotes,
    prepTimeMinutes, setPrepTimeMinutes,
    utensils, setUtensils,
    cookingType, setCookingType,
    allergensAdded, setAllergensAdded,
    allergensRemoved, setAllergensRemoved,
    setItems
  } = useBentoMaker(recipe, 'elaboracion');
  
  const [initialCost, setInitialCost] = useState(recipe?.cost_per_portion || 0);
  const [updatingRefCost, setUpdatingRefCost] = useState(false);
  useEffect(() => {
    setInitialCost(recipe?.cost_per_portion || 0);
  }, [recipe?.id, recipe?.cost_per_portion]);
  const { costingConfig, businessConfig } = useAppSettings();
  const prepSurgeThresholdPct = Number(businessConfig?.priceSurgeThresholdPct ?? 5);
  const prepCostDeltaPct =
    initialCost > 0 ? ((totals.costPerPortion - initialCost) / initialCost) * 100 : 0;
  const showPrepCostAlert = initialCost > 0 && prepCostDeltaPct > prepSurgeThresholdPct;

  const handleUpdatePrepRefCost = async () => {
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
  const { activeStaff, permissions } = useStaffSession();
  const nanaAllowed = canUseNana(activeStaff);
  const canViewCommercialTpv = ['admin', 'head_chef'].includes(activeStaff?.role_id);
  const [translatingJa, setTranslatingJa] = useState(false);
  const [linkedMenuItem, setLinkedMenuItem] = useState(null);
  const [tpvUnitsPerSale, setTpvUnitsPerSale] = useState(1);
  const [savingTpvInline, setSavingTpvInline] = useState(false);
  const [tpvInlineSavedMsg, setTpvInlineSavedMsg] = useState('');
  const [recipeStatus, setRecipeStatus] = useState(recipe?.recipe_status || 'borrador');
  const [savingStatus, setSavingStatus] = useState(false);

  useEffect(() => {
    setRecipeStatus(recipe?.recipe_status || 'borrador');
  }, [recipe?.id, recipe?.recipe_status]);

  const handleCycleRecipeStatus = async () => {
    if (!canEditRecipes || savingStatus) return;
    const prevStatus = recipeStatus;
    const currentMeta = RECIPE_STATUS_META[recipeStatus] || RECIPE_STATUS_META.borrador;
    const nextStatus = currentMeta.next;
    setRecipeStatus(nextStatus);
    if (!recipe?.id) return;
    setSavingStatus(true);
    try {
      const { error } = await supabase
        .from('recipes')
        .update({ recipe_status: nextStatus })
        .eq('id', recipe.id);
      if (error) throw error;
    } catch (err) {
      setRecipeStatus(prevStatus);
      alert('No se pudo actualizar el estado: ' + (err?.message || 'Error'));
    } finally {
      setSavingStatus(false);
    }
  };

  useEffect(() => {
    let active = true;
    if (!recipe?.id || !canViewCommercialTpv) {
      setLinkedMenuItem(null);
      setTpvUnitsPerSale(1);
      return;
    }
    supabase
      .from('menu_items')
      .select('id, price, cost, quantity_multiplier, active')
      .eq('recipe_id', recipe.id)
      .maybeSingle()
      .then(({ data }) => {
        if (!active) return;
        setLinkedMenuItem(data || null);
        setTpvUnitsPerSale(Math.max(1, Number(data?.quantity_multiplier || 1)));
      });
    return () => { active = false; };
  }, [recipe?.id, canViewCommercialTpv]);

  const isPublishedInTpv = Boolean(recipe?.is_published) && Number(salePrice || 0) > 0;
  const effectiveServingG =
    Number(servingWeightG) > 0 ? Number(servingWeightG) : Number(totals.finalNetYield || 0);
  const soldDishCost =
    yieldScenario === 'weight'
      ? (Number(totals.costPerPortion || 0) / 1000) * effectiveServingG
      : Number(totals.costPerPortion || 0) * Math.max(1, Number(tpvUnitsPerSale || 1));
  const tpvPvp = Number(salePrice || 0);
  const tpvProfitEur = tpvPvp - soldDishCost;
  const tpvProfitPct = tpvPvp > 0 ? (tpvProfitEur / tpvPvp) * 100 : 0;

  const syncLinkedMenuItem = async () => {
    if (!recipe?.id || !canViewCommercialTpv) return;
    const validServing =
      yieldScenario === 'weight' && Number(servingWeightG) > 0 ? Number(servingWeightG) : null;
    const nextUnits = yieldScenario === 'units' ? Math.max(1, Number(tpvUnitsPerSale || 1)) : 1;
    const nextCost = Number(soldDishCost.toFixed(4));

    if (linkedMenuItem?.id) {
      await supabase
        .from('menu_items')
        .update({
          price: tpvPvp,
          cost: nextCost,
          quantity_multiplier: nextUnits,
        })
        .eq('id', linkedMenuItem.id);
    } else if (recipe?.is_published) {
      const { data: existing } = await supabase
        .from('menu_items')
        .select('id')
        .eq('recipe_id', recipe.id)
        .maybeSingle();
      if (existing?.id) {
        await supabase
          .from('menu_items')
          .update({
            price: tpvPvp,
            cost: nextCost,
            quantity_multiplier: nextUnits,
          })
          .eq('id', existing.id);
        setLinkedMenuItem({ id: existing.id, price: tpvPvp, cost: nextCost, quantity_multiplier: nextUnits });
      }
    }
    return { validServing, nextUnits, nextCost };
  };

  const handleQuickSaveTpvCommercial = async () => {
    if (!recipe?.id || !canViewCommercialTpv || savingTpvInline) return;
    setSavingTpvInline(true);
    setTpvInlineSavedMsg('');
    try {
      const validServing =
        yieldScenario === 'weight' && Number(servingWeightG) > 0 ? Number(servingWeightG) : null;
      const recipePatch = {
        sale_price: tpvPvp,
      };
      if (yieldScenario === 'weight') {
        recipePatch.serving_weight_g = validServing;
        if (totals.autoPlatosEstimados > 0) {
          recipePatch.platos_estimados = totals.autoPlatosEstimados;
        }
      }
      const { error: recErr } = await supabase
        .from('recipes')
        .update(recipePatch)
        .eq('id', recipe.id);
      if (recErr) throw recErr;

      await syncLinkedMenuItem();
      setTpvInlineSavedMsg('Guardado en TPV');
      setTimeout(() => setTpvInlineSavedMsg(''), 2400);
    } catch (err) {
      alert('Error actualizando venta TPV: ' + (err.message || err));
    } finally {
      setSavingTpvInline(false);
    }
  };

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
  const canViewCosts = Boolean(permissions?.can_view_costs);
  const canEditRecipes = Boolean(permissions?.can_edit_recipes);
  const targetMarginPct = Number(costingConfig?.targetMarginPct ?? 70);
  const currency = businessConfig?.currencySymbol || '€';

  const { units } = useUnits();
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
  const [isSaving, setIsSaving] = useState(false);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const originalSavedImageRef = React.useRef(recipe?.image_url || '');
  const sessionUploadedUrlsRef = React.useRef([]);
  const [showSelector, setShowSelector] = useState(false);
  const [internalSearch, setInternalSearch] = useState('');
  // NumPad state: { field: 'portions'|'platos'|key_of_item, label: string }
  const [numPad, setNumPad] = useState(null);
  const [showPhoto, setShowPhoto] = useState(true);
  const [utensilInput, setUtensilInput] = useState('');
  const [showServingBox, setShowServingBox] = useState(
    () => Boolean(Number(recipe?.serving_weight_g) > 0 || recipe?.is_published || Number(recipe?.sale_price) > 0)
  );
  const [openSections, setOpenSections] = useState({
    ingredients: true,
    preparation: true,
    cookingType: true,
    utensils: false,
  });

  const toggleSection = (sectionKey) => {
    setOpenSections(prev => ({ ...prev, [sectionKey]: !prev[sectionKey] }));
  };

  const handleAddUtensil = (rawValue) => {
    const clean = (rawValue || '').trim();
    if (!clean) return;
    setUtensils(prev => normalizeUtensilsList([...(prev || []), clean]));
    setUtensilInput('');
  };

  const handleRemoveUtensil = (target) => {
    setUtensils(prev => (prev || []).filter(u => u.toLowerCase() !== target.toLowerCase()));
  };

  const handleAdjustPrepTime = (delta) => {
    const current = Number(prepTimeMinutes) || 0;
    const next = Math.max(0, current + delta);
    setPrepTimeMinutes(next > 0 ? String(next) : '');
  };

  const selectedCookingTypes = useMemo(
    () => normalizeCookingTypes(cookingType),
    [cookingType]
  );

  const selectedCookingMeta = useMemo(
    () => selectedCookingTypes.map(ct => COOKING_TYPE_MAP[ct]).filter(Boolean),
    [selectedCookingTypes]
  );

  const handleToggleCookingType = (value) => {
    setCookingType(prev => {
      const current = normalizeCookingTypes(prev);
      if (current.includes(value)) {
        return current.filter(v => v !== value);
      }
      return normalizeCookingTypes([...current, value]);
    });
  };

  const openNumPad = (field, label) => setNumPad({ field, label });
  const closeNumPad = () => setNumPad(null);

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
    // Limpiar fotos subidas en esta sesión que nunca se guardaron en BD
    const unsavedUrls = sessionUploadedUrlsRef.current.filter(
      (u) => u && u !== originalSavedImageRef.current
    );
    sessionUploadedUrlsRef.current = [];
    unsavedUrls.forEach((u) => {
      deleteImageByUrl(u, 'images');
    });
    onClose();
  };

  const handleNumPadChange = (val) => {
    if (!numPad) return;
    if (numPad.field === 'portions') {
      setPortions(val === '' ? '' : val);
    } else if (numPad.field === 'platos') {
      setPlatosEstimados(val === '' ? 0 : val);
    } else if (numPad.field === 'servingWeight') {
      setServingWeightG(val === '' ? '' : val);
    } else {
      // ingredient quantity
      updateItemQuantity(numPad.field, val);
    }
  };

  const getNumPadValue = () => {
    if (!numPad) return '0';
    if (numPad.field === 'portions') return String(portions || '');
    if (numPad.field === 'platos') return String(platosEstimados || '');
    if (numPad.field === 'servingWeight') return String(servingWeightG || '');
    const item = items.find(i => i._key === numPad.field);
    return String(item?.quantity || '');
  };

  useEffect(() => {
    if (recipe.id) loadRecipeItems(recipe.id);
  }, [recipe.id, loadRecipeItems]);

  // Hook and function to auto-populate Onigiri base ingredients when category is changed to Onigiris
  const prevPrepCategoryIdRef = React.useRef(prepCategoryId);
  useEffect(() => {
    if (!recipe?.id) {
      const selectedCat = (prepCats || []).find(c => c.id === prepCategoryId);
      const isOnigiris = selectedCat?.Name === 'Onigiris' || prepCategoryId === '2245ab52-2e1b-455e-a43a-08948f4fb8ae';
      
      if (isOnigiris && prevPrepCategoryIdRef.current !== prepCategoryId) {
        // Define base components with their source type (recipe vs ingredient)
        const targets = [
          { 
            name: 'Arroz Koshihikari cocido', 
            source: 'recipe',       // Sub-elaboración → buscar en recipes
            defaultQty: 160, 
            defaultUnit: 'g', 
            fallbackNames: ['Arroz Koshihikari Cocido'] 
          },
          { 
            name: 'Sal', 
            source: 'ingredient',   // Materia prima → buscar en ingredients
            defaultQty: 1, 
            defaultUnit: 'g', 
            fallbackNames: [] 
          },
          { 
            name: 'Alga nori', 
            source: 'ingredient',   // Materia prima → buscar en ingredients
            defaultQty: 0.5, 
            defaultUnit: 'ud', 
            fallbackNames: ['Alga Nori'] 
          }
        ];

        const newItems = [];
        const missingComponents = [];

        targets.forEach(target => {
          if (target.source === 'recipe') {
            // --- Buscar en sub-recetas (recipes) ---
            let foundRecipe = (recipes || []).find(r => r.name === target.name);
            if (!foundRecipe) {
              foundRecipe = (recipes || []).find(r => r.name.toLowerCase() === target.name.toLowerCase());
            }
            if (!foundRecipe && target.fallbackNames.length > 0) {
              for (const fallback of target.fallbackNames) {
                foundRecipe = (recipes || []).find(r => r.name.toLowerCase() === fallback.toLowerCase());
                if (foundRecipe) {
                  console.warn(`⚠️ No se encontró receta '${target.name}', usando fallback '${foundRecipe.name}'.`);
                  break;
                }
              }
            }

            if (foundRecipe) {
              // Sub-recipe: Respect the recipe's own yield_scenario
              // weight → unit 'g' (totalizer divides /1000 to get €/g from €/kg)
              // units  → unit 'ud' (direct multiplication)
              const normUnit = foundRecipe.yield_scenario === 'weight' ? 'g' : 'ud';
              const costPerUnit = parseFloat(foundRecipe.cost_per_portion || 0);

              newItems.push({
                _key: Math.random().toString(36).substring(7),
                type: 'recipe',
                id: foundRecipe.id,
                name: foundRecipe.name,
                costPerUnit: costPerUnit,
                unit: normUnit,
                quantity: target.defaultQty,
                category_name: foundRecipe.preparation_category || 'Elaboración'
              });
            } else {
              missingComponents.push(`${target.name} (sub-receta)`);
            }
          } else {
            // --- Buscar en ingredientes (ingredients) ---
            let foundIng = ingredients.find(ing => ing.name === target.name);
            if (!foundIng) {
              foundIng = ingredients.find(ing => ing.name.toLowerCase() === target.name.toLowerCase());
            }
            if (!foundIng && target.fallbackNames.length > 0) {
              for (const fallback of target.fallbackNames) {
                foundIng = ingredients.find(ing => ing.name.toLowerCase() === fallback.toLowerCase());
                if (foundIng) {
                  console.warn(`⚠️ No se encontró ingrediente '${target.name}', usando fallback '${foundIng.name}'.`);
                  break;
                }
              }
            }

            if (foundIng) {
              const normUnit = normalizeUnit(foundIng.unit_name || target.defaultUnit);
              const costPerUnit = parseFloat(foundIng.net_cost_per_unit || foundIng.cost_per_unit || 0);
              
              newItems.push({
                _key: Math.random().toString(36).substring(7),
                type: 'ingredient',
                id: foundIng.id,
                name: foundIng.name,
                costPerUnit: costPerUnit,
                unit: normUnit,
                quantity: target.defaultQty,
                category_name: foundIng.category_name || 'General'
              });
            } else {
              missingComponents.push(`${target.name} (insumo)`);
            }
          }
        });

        if (missingComponents.length > 0) {
          alert(`⚠️ Advertencia: Los siguientes componentes base de Onigiris no se encontraron en la base de datos:\n${missingComponents.join('\n')}\n\nPor favor, verifica que existan en Insumos o Elaboraciones.`);
          console.error(`Missing onigiri base components: ${missingComponents.join(', ')}`);
        }

        if (newItems.length > 0) {
          setItems(newItems);
          setYieldScenario('units');
          setPortions(1);
        }
      }
    }
    prevPrepCategoryIdRef.current = prepCategoryId;
  }, [prepCategoryId, prepCats, recipe?.id, ingredients, recipes, setItems, setYieldScenario, setPortions]);

  const filteredItems = items.filter(item => 
    item.name.toLowerCase().includes(internalSearch.toLowerCase())
  );

  const handleSelectComponent = (item) => {
    // For ingredients: use the unit from DB (unit_name); never assume 'ud' if it's a weight unit
    // For sub-recipes: if weight scenario → 'g', else 'ud'
    let normalized;
    let baseCost = 0;

    if (item.type === 'ingredient') {
      // MASTER RULE: Prioritize net_cost_per_unit from DB (Calculated in DB)
      normalized = normalizeUnit(item.unit_name || 'g');
      baseCost = parseFloat(item.net_cost_per_unit || item.cost_per_unit || 0);
    } else {
      // Sub-recipe: Respect the recipe's own yield_scenario
      // If weight-based: cost_per_portion is already stored as €/kg → treat like a weight ingredient
      // If unit-based: cost_per_portion is €/ud → treat as direct multiplication
      if (item.yield_scenario === 'weight') {
        normalized = 'g'; // Will trigger the /1000 rule in the totalizer
      } else {
        normalized = 'ud'; // Direct multiplication: qty * cost_per_portion
      }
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

  const [isSaved, setIsSaved] = useState(false);

  const handleSave = async () => {
    if (isUploadingPhoto) return;
    // Validación explícita para evitar que el usuario se quede sin feedback
    if (!bentoName) return alert("⚠️ Indica un nombre para la elaboración.");
    if (!prepCategoryId) return alert("⚠️ Selecciona una categoría de Mise en Place.");
    if (items.length === 0) return alert("⚠️ Añade al menos un ingrediente a la receta.");
    
    // Alerta de seguridad para costes excesivos (configurable en Ajustes)
    const highCostLimit = Number(costingConfig?.highCostWarningEur ?? 1000);
    if (totals.costPerPortion > highCostLimit) {
      if (!window.confirm(`⚠️ El coste calculado es muy alto (${totals.costPerPortion.toFixed(2)}${currency}). ¿Estás seguro de que las cantidades son correctas?`)) {
        return;
      }
    }

    setIsSaving(true);
    try {
      await saveBento({ recipe_status: recipeStatus });
      await syncLinkedMenuItem();
      // Eliminar de Storage fotos anteriores reemplazadas o descartadas en esta sesión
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
      // Feedback visible durante 1.5 segundos, luego cerrar
      setTimeout(() => {
        onClose();
      }, 1500);
    } catch (err) {
      alert("❌ Error al guardar: " + (err?.message || 'Error desconocido'));
      setIsSaving(false);
    }
  };

  return (
    <div className="page-container recipe-editor-wide fade-in">
      <div className="cockpit-topbar">
        <button onClick={handleCloseEditor} disabled={isUploadingPhoto} className="premium-ghost-btn">
          <ArrowLeft size={18} />
          <span>Volver al listado</span>
        </button>

        <h2 className="cockpit-topbar-title" title={bentoName || 'Nueva Elaboración'}>
          {bentoName || 'Nueva Elaboración'}
        </h2>

        {(() => {
          const st = RECIPE_STATUS_META[recipeStatus] || RECIPE_STATUS_META.borrador;
          return (
            <button
              type="button"
              onClick={handleCycleRecipeStatus}
              disabled={!canEditRecipes || savingStatus}
              className={`prep-editor-status-pill is-${recipeStatus}`}
              style={{
                cursor: canEditRecipes ? 'pointer' : 'default',
                opacity: savingStatus ? 0.7 : 1,
              }}
              title={canEditRecipes ? 'Pulsa para cambiar el estado de seguimiento' : `Estado: ${st.label}`}
            >
              <span className="prep-status-dot" style={{ backgroundColor: st.dot }} aria-hidden="true" />
              <span>{st.label}</span>
            </button>
          );
        })()}

        {canEditRecipes && (
          <div className="editor-topbar-actions">
            {recipe?.id && onDuplicate && (
              <button
                type="button"
                disabled={isSaving || isUploadingPhoto}
                onClick={onDuplicate}
                className="editor-duplicate-btn"
                title="Duplicar esta elaboración como borrador"
              >
                <Copy size={16} />
                <span>Duplicar</span>
              </button>
            )}
            <button
              disabled={isSaving || isSaved || isUploadingPhoto}
              onClick={handleSave}
              className={`btn-primary bento-save-btn-top hidden md:inline-flex shadow-lg transition-all ${isSaved ? 'bg-emerald-500 hover:bg-emerald-600' : ''}`}
              style={{ opacity: (isSaving || isSaved || isUploadingPhoto) ? 0.8 : 1 }}
            >
              {isUploadingPhoto ? (
                <span className="flex items-center gap-2"><Loader2 className="animate-spin" size={18} /> Subiendo foto...</span>
              ) : isSaving ? (
                <span className="flex items-center gap-2"><Loader2 className="animate-spin" size={18} /> Guardando...</span>
              ) : isSaved ? (
                <span className="flex items-center gap-2"><CheckCircle2 size={18} /> ¡Guardado!</span>
              ) : (
                <span className="flex items-center gap-2"><Save size={18} /> Guardar Elaboración</span>
              )}
            </button>
          </div>
        )}
      </div>

      <div className="cockpit-grid prep-cockpit">
        {/* ZONA IZQUIERDA (Sticky 310px desktop / 320px tablet): Foto + Datos Generales + Escenario */}
        <div className="cockpit-zone-identity">
          <div className="premium-form-card">
            {showPhoto && (
              <div className="mb-5 animate-in fade-in zoom-in-95 duration-200">
                <PhotoSelector 
                  imageUrl={imageUrl}
                  onUpload={handleUpload}
                  onRemove={handleRemoveImage}
                  onHide={() => setShowPhoto(false)}
                  isCircular={false}
                  disabled={!canEditRecipes}
                  uploading={isUploadingPhoto}
                  aspectRatio={16 / 10}
                  placeholder="Subir foto de la elaboración"
                />
              </div>
            )}
            
            <div className="form-group mb-4">
              <label className="form-label">
                {isJa ? '仕込み名（スペイン語・管理用）' : 'Nombre de la elaboración'} <span className="text-rose-500">*</span>
              </label>
              <input 
                type="text" 
                value={bentoName} 
                onChange={e => setBentoName(e.target.value)}
                className="form-input-premium"
                placeholder="Ej: Salsa Teriyaki..."
              />
            </div>

            <div className="form-group mb-4">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '4px' }}>
                <label className="form-label" style={{ marginBottom: 0 }}>
                  🇯🇵 {t('common.japaneseNameLabel')} <span className="text-slate-400 font-normal">({t('common.optional')})</span>
                </label>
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

            <div className="form-group mb-4">
              <label className="form-label">
                🇯🇵 {t('common.japaneseDescLabel')} <span className="text-slate-400 font-normal">({t('common.optional')})</span>
              </label>
              <input
                type="text"
                value={descriptionJa}
                onChange={e => setDescriptionJa(e.target.value)}
                className="form-input-premium"
                placeholder={t('common.japaneseDescPlaceholder')}
                disabled={!canEditRecipes}
              />
            </div>
            
            <div className="form-group mb-5">
              <label className="form-label">Categoría de Mise en Place <span className="text-rose-500">*</span></label>
              <select 
                value={prepCategoryId}
                onChange={e => setPrepCategoryId(e.target.value)}
                className="form-input-premium form-select-premium"
              >
                <option value="">Selecciona categoría...</option>
                {(prepCats || []).map(cat => <option key={cat.id} value={cat.id}>{cat.Name}</option>)}
              </select>
            </div>

            {/* ESCENARIO DE SALIDA */}
            <div className="form-group mb-4">
              <label className="form-label">Escenario de Salida</label>
              <div className="segmented-control">
                <button 
                  className={`segment-btn ${yieldScenario === 'weight' ? 'active' : ''}`}
                  onClick={() => setYieldScenario('weight')}
                >
                  <div className="icon-bg">
                    <Scale size={18} />
                  </div>
                  <span className="segment-label">Peso (Kg/L)</span>
                </button>
                <button 
                  className={`segment-btn ${yieldScenario === 'units' ? 'active' : ''}`}
                  onClick={() => setYieldScenario('units')}
                >
                  <div className="icon-bg">
                    <Package size={18} />
                  </div>
                  <span className="segment-label">Unidades (Pzs)</span>
                </button>
              </div>
            </div>

            {yieldScenario === 'weight' && (
              <div className="space-y-4 p-4 bg-sky-50/50 rounded-2xl border border-sky-100/50 scale-in">
                <div className="form-group">
                  <span className="form-label uppercase text-[10px] opacity-60">Peso Bruto (Suma)</span>
                  <div className="read-only-value">
                    {totals.totalGrossWeight} g
                  </div>
                </div>
                
                <div className="form-group">
                  <label className="form-label prep-label-between">
                    <span>% Merma / Cocción</span>
                    <span className={adjustmentPercent < 0 ? 'text-rose-500' : 'text-emerald-500'} style={{ fontWeight: 900 }}>
                      {adjustmentPercent > 0 ? '+' : ''}{adjustmentPercent}%
                    </span>
                  </label>
                  <input 
                    type="range"
                    min="-50"
                    max="100"
                    step="5"
                    value={adjustmentPercent}
                    onChange={e => setAdjustmentPercent(Number(e.target.value))}
                    className="w-full accent-navy"
                    style={{ height: '4px' }}
                  />
                  <div className="flex justify-between text-[8px] font-bold text-slate-400 mt-1 uppercase">
                    <span>Merma (-50%)</span>
                    <span>Hidratación (+100%)</span>
                  </div>
                </div>

                <div className="prep-net-yield-row">
                  <span className="text-[10px] font-bold text-sky-600 uppercase">Peso Neto Final</span>
                  <span className="text-lg font-black text-sky-700">{(totals.finalNetYield / 1000).toFixed(2)} Kg/L</span>
                </div>
              </div>
            )}

            {yieldScenario === 'units' && (
              <div className="grid grid-cols-2 gap-3 p-4 bg-slate-50 rounded-2xl border border-slate-100 scale-in">
                <div className="form-group">
                  <label className="form-label">Rendimiento (Piezas)</label>
                  <input 
                    type="number" 
                    value={portions || ''} 
                    onChange={e => setPortions(e.target.value === '' ? '' : e.target.value)}
                    className="form-input-premium"
                    placeholder="Cant. piezas"
                    step="any"
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">Unidad</label>
                  <select
                    value={unitId}
                    onChange={e => setUnitId(e.target.value)}
                    className="form-input-premium form-select-premium"
                  >
                    <option value="">Unidad...</option>
                    {(units || []).map(u => (
                      <option key={u.id} value={u.id}>{u.name}</option>
                    ))}
                  </select>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* ZONA DERECHA (Desktop sticky 340px) / TOP+DERECHA (Tablet): Costes + Alérgenos + Datos de Producción */}
        <aside className="cockpit-right-rail">
          {canViewCosts && (
          <div className="cockpit-zone-costs">
            <div className="cost-summary-card prep-cockpit-cost-card">
              <div className="prep-cost-metrics-row">
                <div className="cost-item primary">
                  <span className="label">
                    {yieldScenario === 'weight' ? 'Coste por KG (Sub-receta)' : 'Coste por Ración'}
                  </span>
                  <span className={`value ${totals.costPerPortion > 500 ? 'text-rose-600' : ''}`}>
                    {totals.costPerPortion.toFixed(2)} €
                  </span>
                </div>

                <div className="cost-item secondary">
                  <span className="label">Coste Total de Lote</span>
                  <span className="value">{totals.totalCost.toFixed(2)} €</span>
                </div>
              </div>

              {/* BLOQUE COMERCIAL TPV (SOLO ADMIN Y JEFE DE COCINA) */}
              {canViewCommercialTpv && (
                <div className="prep-serving-divider">
                  {!isPublishedInTpv ? (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '8px',
                        padding: '6px 2px 2px',
                        fontSize: '0.76rem',
                        color: 'rgba(226, 232, 240, 0.72)',
                        fontWeight: 600,
                      }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                        <Store size={13} /> No publicada en TPV
                      </span>
                      <span style={{ fontSize: '0.7rem', opacity: 0.75 }}>Uso interno / mise en place</span>
                    </div>
                  ) : (
                    <>
                      <div className="prep-serving-header">
                        <span className="prep-serving-title">
                          <Store size={12} /> Venta en Carta / TPV (c/IVA)
                        </span>
                        <div className="flex items-center gap-1.5">
                          {yieldScenario === 'weight' && totals.autoPlatosEstimados > 0 && (
                            <span className="prep-serving-badge">
                              {totals.autoPlatosEstimados} platos/lote
                            </span>
                          )}
                          {recipe?.id && (
                            <button
                              type="button"
                              disabled={savingTpvInline}
                              onClick={handleQuickSaveTpvCommercial}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                padding: '3px 9px',
                                borderRadius: '999px',
                                border: '1px solid rgba(56, 189, 248, 0.5)',
                                background: tpvInlineSavedMsg ? 'rgba(16, 185, 129, 0.25)' : 'rgba(56, 189, 248, 0.16)',
                                color: tpvInlineSavedMsg ? '#6ee7b7' : '#bae6fd',
                                fontSize: '0.7rem',
                                fontWeight: 800,
                                cursor: savingTpvInline ? 'wait' : 'pointer',
                              }}
                            >
                              {savingTpvInline ? <Loader2 size={11} className="animate-spin" /> : <Save size={11} />}
                              <span>{tpvInlineSavedMsg || 'Guardar TPV'}</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {yieldScenario === 'weight' ? (
                        <div className="prep-serving-input-row">
                          <div className="prep-serving-gram-box">
                            <input
                              type="number"
                              min="1"
                              step="5"
                              value={servingWeightG}
                              onChange={e => setServingWeightG(e.target.value)}
                              className="prep-serving-gram-input"
                              placeholder={totals.finalNetYield > 0 ? String(Math.round(totals.finalNetYield)) : '150'}
                              aria-label="Gramaje de ración en carta (gramos)"
                            />
                            <span className="prep-serving-gram-unit">g</span>
                          </div>
                          {(Array.isArray(costingConfig?.servingWeightPresets) && costingConfig.servingWeightPresets.length > 0
                            ? costingConfig.servingWeightPresets
                            : [100, 150, 200]
                          ).map(preset => (
                            <button
                              key={preset}
                              type="button"
                              className={`prep-serving-preset-btn ${Number(servingWeightG) === preset ? 'active' : ''}`}
                              onClick={() => setServingWeightG(String(preset))}
                            >
                              {preset}g
                            </button>
                          ))}
                          {totals.finalNetYield > 0 && (
                            <button
                              type="button"
                              className={`prep-serving-preset-btn ${Number(servingWeightG) === Math.round(totals.finalNetYield) ? 'active' : ''}`}
                              onClick={() => setServingWeightG(String(Math.round(totals.finalNetYield)))}
                              title={`Usar el lote completo (${Math.round(totals.finalNetYield)} g)`}
                            >
                              Lote
                            </button>
                          )}
                        </div>
                      ) : (
                        <div className="prep-serving-input-row">
                          <span style={{ fontSize: '0.72rem', color: 'rgba(226, 232, 240, 0.8)', fontWeight: 700 }}>
                            Uds por venta TPV:
                          </span>
                          <div className="prep-serving-gram-box">
                            <input
                              type="number"
                              min="1"
                              step="1"
                              value={tpvUnitsPerSale}
                              onChange={e => setTpvUnitsPerSale(Math.max(1, Number(e.target.value) || 1))}
                              className="prep-serving-gram-input"
                              aria-label="Unidades por venta en TPV"
                            />
                            <span className="prep-serving-gram-unit">uds</span>
                          </div>
                        </div>
                      )}

                      <div className="prep-serving-kpis">
                        <div className="prep-serving-kpi">
                          <span className="prep-serving-kpi-label">Coste Plato TPV</span>
                          <span className="prep-serving-kpi-value">
                            {soldDishCost.toFixed(2).replace('.', ',')} {currency}
                          </span>
                        </div>

                        <div className="prep-serving-kpi">
                          <span className="prep-serving-kpi-label">PVP (c/IVA)</span>
                          <div className="prep-serving-pvp-wrap">
                            <input
                              type="number"
                              min="0"
                              step="0.10"
                              value={salePrice || ''}
                              onChange={e => setSalePrice(e.target.value === '' ? 0 : e.target.value)}
                              className="prep-serving-pvp-input"
                              placeholder="0.00"
                              aria-label="PVP en carta (€ con IVA)"
                            />
                            <span className="prep-serving-gram-unit">{currency}</span>
                          </div>
                        </div>

                        <div className="prep-serving-kpi" style={{ gridColumn: '1 / -1' }}>
                          <span className="prep-serving-kpi-label">Beneficio Bruto (sobre PVP c/IVA)</span>
                          <span
                            className={`prep-serving-kpi-value ${
                              tpvProfitEur <= 0
                                ? 'danger'
                                : tpvProfitPct >= targetMarginPct
                                  ? 'accent'
                                  : 'warn'
                            }`}
                          >
                            {`${tpvProfitEur >= 0 ? '+' : ''}${tpvProfitEur.toFixed(2).replace('.', ',')} ${currency} · ${tpvProfitPct.toFixed(1).replace('.', ',')} %`}
                          </span>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              )}
              
              {showPrepCostAlert && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '6px',
                    padding: '7px 10px',
                    borderRadius: '10px',
                    background: 'rgba(245, 158, 11, 0.14)',
                    border: '1px solid rgba(251, 191, 36, 0.32)',
                    color: '#fde68a',
                    fontSize: '0.7rem',
                    fontWeight: 700,
                    marginTop: 0,
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                    <AlertCircle size={13} color="#fbbf24" />
                    Ref. anterior:{' '}
                    {initialCost.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} € (+
                    {prepCostDeltaPct.toLocaleString('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %)
                  </span>
                  {recipe?.id && canEditRecipes && (
                    <button
                      type="button"
                      disabled={updatingRefCost}
                      onClick={handleUpdatePrepRefCost}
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
              {totals.costPerPortion > 500 && (
                <div className="warning-banner" style={{ marginTop: 0 }}>
                  <AlertCircle size={18} />
                  <span>Revisar cantidades: Coste excesivo</span>
                </div>
              )}
            </div>
          </div>
          )}

          {/* ALÉRGENOS DE LA ELABORACIÓN (HERENCIA + AJUSTE MANUAL) */}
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

          {/* DATOS DE PRODUCCIÓN EN COCINA: COCCIÓN (MULTI), TIEMPO Y UTENSILIOS */}
          <div className="cockpit-zone-tech">
            <div className="prep-production-card">
              {/* 1. Tipo de cocción (selección múltiple · expandida por defecto) */}
              <div className="prep-production-section">
                <div
                  className="tech-collapsible-header"
                  onClick={() => toggleSection('cookingType')}
                >
                  <button
                    type="button"
                    className="tech-collapsible-trigger"
                    aria-expanded={openSections.cookingType}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleSection('cookingType');
                    }}
                  >
                    <span className="prep-field-label-inline">
                      <Flame size={13} className="text-amber-600" />
                      Tipo de cocción
                    </span>
                    {selectedCookingTypes.length > 0 ? (
                      <span className="tech-collapsible-pill">
                        {selectedCookingTypes.length} {selectedCookingTypes.length === 1 ? 'tipo' : 'tipos'}
                      </span>
                    ) : (
                      !openSections.cookingType && (
                        <span className="tech-collapsible-pill status-muted">Sin definir</span>
                      )
                    )}
                  </button>
                  <span
                    className={`tech-collapsible-chevron ${openSections.cookingType ? 'is-open' : ''}`}
                    aria-hidden="true"
                  >
                    <ChevronDown size={16} />
                  </span>
                </div>

                {!openSections.cookingType && selectedCookingMeta.length > 0 && (
                  <div className="tech-collapsible-summary-row">
                    {selectedCookingMeta.map(cm => (
                      <span
                        key={cm.value}
                        className="prep-tech-chip"
                        style={{ background: cm.bg, color: cm.color, borderColor: cm.border }}
                      >
                        {cm.emoji} {cm.label}
                      </span>
                    ))}
                  </div>
                )}

                <div
                  className={`tech-collapsible-body ${openSections.cookingType ? 'is-open' : ''}`}
                  aria-hidden={!openSections.cookingType}
                  inert={!openSections.cookingType}
                >
                  <div className="tech-collapsible-inner">
                    <div className="tech-collapsible-inner-pad">
                      <div className="cooking-type-grid" role="group" aria-label="Tipos de cocción (selección múltiple)">
                        {COOKING_TYPES.map(ct => {
                          const isActive = selectedCookingTypes.includes(ct.value);
                          return (
                            <button
                              key={ct.value}
                              type="button"
                              aria-pressed={isActive}
                              onClick={() => handleToggleCookingType(ct.value)}
                              className={`cooking-type-pill ${isActive ? 'active' : ''}`}
                              style={isActive ? { background: ct.bg, color: ct.color, borderColor: ct.border } : undefined}
                            >
                              <span>{ct.emoji}</span>
                              <span>{ct.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* 2. Tiempo de la receta */}
              <div className="prep-production-section">
                <div className="prep-label-between mb-2">
                  <label htmlFor="prep-time-minutes-input" className="prep-field-label-inline">
                    <Clock size={13} className="text-sky-600" />
                    Tiempo de receta (min)
                  </label>
                  {formatPrepTime(prepTimeMinutes) && (
                    <span className="prep-time-preview-pill">
                      {formatPrepTime(prepTimeMinutes)}
                    </span>
                  )}
                </div>
                <input
                  id="prep-time-minutes-input"
                  type="number"
                  min="0"
                  max="10080"
                  step="5"
                  value={prepTimeMinutes}
                  onChange={e => setPrepTimeMinutes(e.target.value)}
                  className="form-input-premium"
                  placeholder="Ej: 45"
                />
                <div className="prep-time-quick-row">
                  <button type="button" className="prep-time-quick-btn" onClick={() => handleAdjustPrepTime(10)}>+10m</button>
                  <button type="button" className="prep-time-quick-btn" onClick={() => handleAdjustPrepTime(30)}>+30m</button>
                  <button type="button" className="prep-time-quick-btn" onClick={() => handleAdjustPrepTime(60)}>+1h</button>
                  {prepTimeMinutes && (
                    <button type="button" className="prep-time-quick-btn clear" onClick={() => setPrepTimeMinutes('')}>Limpiar</button>
                  )}
                </div>
              </div>

              {/* 3. Utensilios necesarios (contraída por defecto) */}
              <div className="prep-production-section">
                <div
                  className="tech-collapsible-header"
                  onClick={() => toggleSection('utensils')}
                >
                  <button
                    type="button"
                    className="tech-collapsible-trigger"
                    aria-expanded={openSections.utensils}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleSection('utensils');
                    }}
                  >
                    <span className="prep-field-label-inline">
                      <Wrench size={13} className="text-slate-500" />
                      Utensilios necesarios
                    </span>
                    <span className={`tech-collapsible-pill ${(utensils || []).length === 0 ? 'status-muted' : ''}`}>
                      {(utensils || []).length === 0
                        ? '0 utensilios'
                        : `${utensils.length} ${utensils.length === 1 ? 'utensilio' : 'utensilios'}`}
                    </span>
                  </button>
                  <span
                    className={`tech-collapsible-chevron ${openSections.utensils ? 'is-open' : ''}`}
                    aria-hidden="true"
                  >
                    <ChevronDown size={16} />
                  </span>
                </div>

                {/* Vista resumida cuando está contraída: solo los utensilios asignados */}
                {!openSections.utensils && (utensils || []).length > 0 && (
                  <div className="tech-collapsible-summary-row">
                    {utensils.map(u => (
                      <span key={u} className="utensil-chip active">
                        <span>{u}</span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRemoveUtensil(u);
                          }}
                          aria-label={`Quitar ${u}`}
                        >
                          <X size={12} />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                <div
                  className={`tech-collapsible-body ${openSections.utensils ? 'is-open' : ''}`}
                  aria-hidden={!openSections.utensils}
                  inert={!openSections.utensils}
                >
                  <div className="tech-collapsible-inner">
                    <div className="tech-collapsible-inner-pad">
                      {(utensils || []).length > 0 && (
                        <div className="utensils-active-chips">
                          {utensils.map(u => (
                            <span key={u} className="utensil-chip active">
                              <span>{u}</span>
                              <button
                                type="button"
                                onClick={() => handleRemoveUtensil(u)}
                                aria-label={`Quitar ${u}`}
                              >
                                <X size={12} />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}

                      <div className="utensils-input-row">
                        <input
                          type="text"
                          value={utensilInput}
                          onChange={e => setUtensilInput(e.target.value)}
                          onKeyDown={e => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleAddUtensil(utensilInput);
                            }
                          }}
                          className="form-input-premium"
                          placeholder="Añadir utensilio (Enter)..."
                        />
                        <button
                          type="button"
                          className="btn-add-item-small"
                          onClick={() => handleAddUtensil(utensilInput)}
                          disabled={!utensilInput.trim()}
                          title="Añadir utensilio"
                          aria-label="Añadir utensilio"
                        >
                          <Plus size={14} />
                        </button>
                      </div>

                      <div className="utensils-suggestions">
                        {SUGGESTED_UTENSILS.filter(
                          s => !(utensils || []).some(u => u.toLowerCase() === s.toLowerCase())
                        ).map(sugg => (
                          <button
                            key={sugg}
                            type="button"
                            className="utensil-chip suggestion"
                            onClick={() => handleAddUtensil(sugg)}
                          >
                            + {sugg}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </aside>

        {/* ZONA CENTRAL (Protagonista 1fr): Platos Sugeridos + Buscador + Ingredientes */}
        <div className="cockpit-zone-components prep-components-panel">
          {/* PLATOS SUGERIDOS / RACIONES POR LOTE */}
          <div className="form-group mb-5">
            <div 
              className="platos-sugeridos-premium-banner"
              data-keypad-trigger="true"
              tabIndex={0}
              onClick={() => {
                if (yieldScenario === 'weight' && Number(servingWeightG) > 0) {
                  setShowServingBox(true);
                  openNumPad('servingWeight', 'Gramaje por Ración en Carta (g)');
                } else {
                  openNumPad('platos', 'Platos Sugeridos');
                }
              }}
            >
              <div className="flex items-center gap-3">
                <div className="platos-icon-box">
                  <ChefHat size={16} />
                </div>
                <div className="flex flex-col">
                  <span className="platos-label">
                    {yieldScenario === 'weight' && totals.autoPlatosEstimados > 0
                      ? `Raciones por Lote (${Math.round(Number(servingWeightG))} g/plato)`
                      : 'Platos Sugeridos (Ref.)'}
                  </span>
                  <span className="platos-helper">
                    {yieldScenario === 'weight' && totals.autoPlatosEstimados > 0
                      ? `Calculado automáticamente: ${Math.round(totals.finalNetYield)} g ÷ ${Math.round(Number(servingWeightG))} g${canViewCosts ? ` · Coste plato ${totals.saleCostPerPortion.toFixed(2)} €` : ''}`
                      : '* Valor informativo de rendimiento en cocina.'}
                  </span>
                </div>
              </div>
              
              <div className="platos-counter-badge">
                <span className="platos-number">
                  {yieldScenario === 'weight' && totals.autoPlatosEstimados > 0
                    ? totals.autoPlatosEstimados
                    : (platosEstimados || '0')}
                </span>
                <span className="platos-unit">platos</span>
              </div>
            </div>
          </div>
          
          <div
            className="section-header tech-collapsible-header mb-2"
            onClick={() => toggleSection('ingredients')}
          >
            <button
              type="button"
              className="tech-collapsible-trigger"
              aria-expanded={openSections.ingredients}
              onClick={(e) => {
                e.stopPropagation();
                toggleSection('ingredients');
              }}
            >
              <h3 className="section-title">
                <CookingPot size={20} className="text-sky-500" /> Ingredientes
              </h3>
              <span className={`tech-collapsible-pill ${items.length === 0 ? 'status-muted' : ''}`}>
                {items.length} {items.length === 1 ? 'ítem' : 'ítems'}
              </span>
            </button>

            <div className="tech-collapsible-actions">
              {!showPhoto && (
                <button 
                  type="button" 
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowPhoto(true);
                  }} 
                  className="btn-show-photo-pill animate-in fade-in slide-in-from-left-4 duration-200"
                  title="Mostrar foto"
                >
                  <Eye size={12} />
                  <span>Ver Foto</span>
                </button>
              )}
              {canEditRecipes && (
                <button
                  type="button"
                  className="btn-add-item-small"
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpenSections(prev => ({ ...prev, ingredients: true }));
                    setShowSelector(true);
                  }}
                >
                  <Plus size={14} /> Añadir
                </button>
              )}
              <span
                className={`tech-collapsible-chevron ${openSections.ingredients ? 'is-open' : ''}`}
                aria-hidden="true"
              >
                <ChevronDown size={17} />
              </span>
            </div>
          </div>

          <div
            className={`tech-collapsible-body ${openSections.ingredients ? 'is-open' : ''}`}
            aria-hidden={!openSections.ingredients}
            inert={!openSections.ingredients}
          >
            <div className="tech-collapsible-inner">
              <div className="tech-collapsible-inner-pad">
                <div className="internal-search">
                  <Search size={16} />
                  <input 
                    type="text" 
                    placeholder="Filtrar ingredientes en esta receta..." 
                    value={internalSearch}
                    onChange={(e) => setInternalSearch(e.target.value)}
                  />
                </div>

                <div className="ingredients-scroll-area">
            {filteredItems.length === 0 ? (
              <div className="text-center py-10 bg-white rounded-3xl border border-dashed border-slate-200">
                 <Scale className="mx-auto text-slate-100 mb-2" size={48} />
                 <p className="text-slate-400 text-sm italic">
                   {internalSearch ? "No se encontraron coincidencias" : "Define los ingredientes de esta receta"}
                 </p>
              </div>
            ) : (
              <div className="space-y-3">
                {(filteredItems || []).map((item, index) => (
                  <div key={item._key || index} className="mini-card compact">
                    {/* COL 1: Name and Category/Icon */}
                    <div 
                      className="bento-component-left cursor-pointer group min-w-0" 
                      onClick={() => {
                        const targetKey = item._key || item.id || `idx-${index}`;
                        const label = (normalizeUnit(item.unit) === 'g' || normalizeUnit(item.unit) === 'ml')
                          ? `${item.name} (g/ml)` 
                          : `${item.name} (ud)`;
                        openNumPad(targetKey, label);
                      }}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="mini-icon-box shrink-0 w-8 h-8 rounded-lg bg-slate-50 flex items-center justify-center">
                          {item.type === 'ingredient' ? <Package size={14} className="text-slate-400" /> : <Utensils size={14} className="text-slate-400" />}
                        </div>
                        <div className="min-w-0">
                          <span className="bento-component-name text-sm font-semibold truncate block" title={item.name}>{item.name}</span>
                          <span className="bento-component-category text-xs text-slate-400">
                            {item.category_name || 'General'}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* COL 2: Quantity Input Wrapper */}
                    <div className="bento-component-center">
                      <div 
                        className="bento-qty-input-wrapper cursor-pointer"
                        onClick={() => {
                          const targetKey = item._key || item.id || `idx-${index}`;
                          openNumPad(targetKey, `CANTIDAD: ${item.name}`);
                        }}
                      >
                        <span className="bento-qty-input font-black text-sky-600 block text-sm leading-tight text-left">
                          {Number(item.quantity || 0).toLocaleString('es-ES', { maximumFractionDigits: 2 })}
                        </span>
                        <span className="bento-qty-unit-label font-bold text-slate-400 uppercase italic">
                          {item.unit === 'ud' ? 'pzs' : (item.unit || 'g')}
                        </span>
                      </div>
                    </div>

                    {/* COL 3: Pricing and Delete Button */}
                    {(canViewCosts || canEditRecipes) && (
                      <div className="bento-component-right">
                        {canViewCosts && (
                          <div className="bento-component-pricing text-right">
                            <span className="bento-component-total-price text-slate-900 font-extrabold text-sm block">
                              {((normalizeUnit(item.unit) === 'g' || normalizeUnit(item.unit) === 'ml')
                                ? (item.costPerUnit / 1000) * (item.quantity || 0)
                                : (item.costPerUnit * (item.quantity || 0))
                              ).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}€
                            </span>
                            <span className="bento-component-unit-price text-slate-400 text-[10px] font-semibold mt-0.5 block whitespace-nowrap overflow-hidden">
                              {item.costPerUnit.toFixed(3)}€/{(normalizeUnit(item.unit) === 'g' || normalizeUnit(item.unit) === 'ml') ? 'kg·l' : 'ud'}
                            </span>
                          </div>
                        )}
                        
                        {canEditRecipes && (
                          <button 
                            onClick={() => {
                              const targetKey = item._key || item.id || `idx-${index}`;
                              removeItem(targetKey);
                            }} 
                            className="bento-component-delete-btn text-slate-300 hover:text-rose-500 p-1.5 transition-colors"
                            title="Eliminar ingrediente"
                          >
                            <Trash2 size={16} />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
                </div>
              </div>
            </div>
          </div>

          {/* ELABORACIÓN / PREPARACIÓN PASO A PASO (COLUMNA CENTRAL · expandida por defecto) */}
          <div className="prep-kitchen-sheet">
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
                  <h4>Elaboración / Preparación (Paso a paso)</h4>
                </span>
                {!openSections.preparation && (
                  (notes || '').trim() ? (
                    <span className="tech-collapsible-pill status-done">Completada</span>
                  ) : (
                    <span className="tech-collapsible-pill status-muted">Sin notas</span>
                  )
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
                  <div className="form-group">
                    <textarea
                      rows={7}
                      value={notes}
                      onChange={e => setNotes(e.target.value)}
                      className="form-input-premium prep-notes-textarea"
                      placeholder="Describe el procedimiento paso a paso, temperaturas, tiempos de reposo y puntos críticos en cocina..."
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* FOOTER ACCIÓN FLOTANTE (MÓVIL) */}
      {canEditRecipes && (
        <div className="floating-save-container md:hidden" style={{ bottom: numPad ? '340px' : '32px', transition: 'bottom 0.3s ease' }}>
          <button 
            disabled={isSaving || isSaved || isUploadingPhoto}
            onClick={handleSave}
            className={`floating-save-btn ${isSaved ? 'saved' : ''}`}
            style={{ 
              backgroundColor: isSaved ? '#10b981' : undefined,
              opacity: (isSaving || isSaved || isUploadingPhoto) ? 0.8 : 1
            }}
          >
            {isUploadingPhoto ? (
              <span className="flex items-center gap-2"><Loader2 className="animate-spin" size={20} /> Subiendo foto...</span>
            ) : isSaving ? (
              <span className="flex items-center gap-2"><Loader2 className="animate-spin" size={20} /> Guardando...</span>
            ) : isSaved ? (
              <span className="flex items-center gap-2"><CheckCircle2 size={20} /> Guardado</span>
            ) : (
              <span className="flex items-center gap-2"><Save size={20} /> Guardar Elaboración</span>
            )}
          </button>
        </div>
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

      {showSelector && (
        <SequentialSelector 
          ingredients={ingredients}
          recipes={recipes}
          excludeId={recipe.id}
          onSelect={handleSelectComponent}
          onClose={() => setShowSelector(false)}
        />
      )}
    </div>
  );
}

// ─── PVP Publish Modal
function PvpPublishModal({ item, menuCats, saving, onChange, onClose, onConfirm }) {
  const isWeight = item.yieldScenario === 'weight';
  const pvp = parseFloat(item.price) || 0;
  const cost = isWeight
    ? computeRecipeSaleCost({
        yield_scenario: 'weight',
        cost_per_portion: item.costPerKg,
        serving_weight_g: item.servingWeightG,
        net_yield: item.netYield,
      })
    : parseFloat(item.cost) || 0;
  const platosPerBatch = isWeight
    ? computePlatosPerBatch(item.netYield, item.servingWeightG)
    : 0;
  const margin = pvp > 0 ? ((pvp - cost) / pvp) * 100 : 0;
  const isGood = margin >= 70;

  return (
    <div className="tpv-modal-overlay" onClick={onClose}>
      <div className="tpv-modal-content" onClick={e => e.stopPropagation()}>
        {/* Header */}
        <div className="tpv-modal-header">
          <button className="tpv-modal-close-btn" onClick={onClose} aria-label="Cerrar modal">
            <X size={18} />
          </button>
          <div className="tpv-modal-header-icon">
            <Store size={22} className="text-white" />
          </div>
          <h3 className="tpv-modal-header-title">Publicar en TPV</h3>
          <p className="tpv-modal-header-subtitle">{item.name}</p>
        </div>

        <div className="tpv-modal-body">
          {/* Financial Info Grid */}
          <div className="tpv-modal-financial-grid">
            {/* Cost Badge Card */}
            <div className="tpv-modal-financial-card">
              <span className="tpv-modal-financial-label">
                {isWeight ? 'Coste Ración Carta' : 'Coste Insumos'}
              </span>
              <span className="tpv-modal-financial-value">{cost.toFixed(2)}€</span>
              <span className="tpv-modal-financial-meta">
                {isWeight
                  ? `${Number(item.costPerKg || 0).toFixed(2)}€/kg · ${Number(item.servingWeightG) > 0 ? `${Math.round(Number(item.servingWeightG))}g` : `${Math.round(Number(item.netYield || 0))}g lote`}`
                  : 'Fijo calculado'}
              </span>
            </div>

            {/* Gross Benefit Badge Card */}
            <div className={`tpv-modal-financial-card ${
              pvp === 0 
                ? '' 
                : isGood 
                  ? 'accent' 
                  : margin > 0 
                    ? 'warn' 
                    : 'danger'
            }`}>
              <span className="tpv-modal-financial-label">Beneficio Bruto</span>
              <span className="tpv-modal-financial-value">
                {pvp > 0 ? `${(pvp - cost).toFixed(2)}€` : '—'}
              </span>
              <span className="tpv-modal-financial-meta">
                {pvp > 0 ? `${margin.toFixed(1)}% margen` : 'PVP no definido'}
              </span>
            </div>
          </div>

          {/* Gramaje de ración para elaboraciones por peso */}
          {isWeight && (
            <div className="tpv-modal-form-group">
              <label className="tpv-modal-label">
                Gramaje de la ración en carta (g)
              </label>
              <div className="tpv-modal-input-wrapper">
                <span className="tpv-modal-input-currency" style={{ fontSize: '15px' }}>g</span>
                <input
                  type="number"
                  min="1"
                  step="5"
                  value={item.servingWeightG}
                  onChange={e => onChange({ servingWeightG: e.target.value })}
                  className="tpv-modal-input"
                  placeholder={item.netYield > 0 ? String(Math.round(item.netYield)) : '150'}
                />
              </div>
              <span className="tpv-modal-serving-helper">
                Lote neto: {Math.round(Number(item.netYield || 0))} g
                {platosPerBatch > 0 ? ` → ${platosPerBatch} platos/lote` : ''} · Mantiene {Number(item.costPerKg || 0).toFixed(2)}€/kg en Bentos
              </span>
            </div>
          )}

          {/* PVP Input */}
          <div className="tpv-modal-form-group">
            <label className="tpv-modal-label">Precio de Venta (PVP) <span style={{ color: '#ef4444' }}>*</span></label>
            <div className="tpv-modal-input-wrapper">
              <span className="tpv-modal-input-currency">€</span>
              <input
                type="number"
                min="0"
                step="0.01"
                value={item.price}
                onChange={e => onChange({ price: e.target.value })}
                className="tpv-modal-input"
                placeholder="0.00"
                autoFocus
              />
            </div>
          </div>

          {/* Menu Category Selection */}
          {menuCats && menuCats.length > 0 && (
            <div className="tpv-modal-form-group">
              <label className="tpv-modal-label" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Tag size={12} /> Categoría de Carta
              </label>
              <div className="tpv-modal-categories-grid">
                <button
                  type="button"
                  className={`tpv-modal-category-btn ${!item.menuCategoryId ? 'active' : ''}`}
                  onClick={() => onChange({ menuCategoryId: '' })}
                >
                  Sin categoría
                </button>
                {menuCats.map(cat => (
                  <button
                    key={cat.id}
                    type="button"
                    className={`tpv-modal-category-btn ${item.menuCategoryId === cat.id ? 'active' : ''}`}
                    onClick={() => onChange({ menuCategoryId: cat.id })}
                  >
                    {cat.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Action Buttons */}
          <div className="tpv-modal-actions">
            <button
              className="tpv-modal-btn tpv-modal-btn-cancel"
              onClick={onClose}
              disabled={saving}
            >
              Cancelar
            </button>
            <button
              className="tpv-modal-btn tpv-modal-btn-confirm"
              onClick={onConfirm}
              disabled={saving || pvp <= 0}
            >
              {saving ? (
                <><Loader2 size={16} className="animate-spin" /> Procesando...</>
              ) : (
                <><Store size={16} /> Confirmar PVP</>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default Preparations;

