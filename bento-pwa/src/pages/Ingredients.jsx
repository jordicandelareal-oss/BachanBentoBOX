import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useIngredients } from '../hooks/useIngredients';
import { useAppSettings } from '../hooks/useAppSettings';
import { useStaffSession } from '../hooks/useStaffSession';
import { useLanguage } from '../i18n/LanguageContext';
import { supabase } from '../lib/supabaseClient';
import {
  Carrot,
  Search,
  Plus,
  AlertCircle,
  Trash2,
  LayoutGrid,
  CheckCircle2,
  ArrowUpDown,
  ShieldAlert,
  ShoppingBasket,
  Store,
  Truck,
  Tag,
  MapPin,
  SlidersHorizontal,
  X,
  TrendingUp,
  CheckSquare,
  Square,
  Unlink,
  AlertTriangle,
  ArrowUp,
  ArrowDown,
  Camera,
  Loader2,
  Download,
  Sparkles,
  Utensils,
} from 'lucide-react';
import ConfirmationModal from '../components/Common/ConfirmationModal';
import CategoryOrderModal from '../components/Common/CategoryOrderModal';
import { AllergenBadges } from '../components/Common/AllergenBadges';
import { useIngredientCategories } from '../hooks/useIngredientCategories';
import NumPad from '../components/Common/NumPad';
import { useProviders } from '../hooks/useProviders';
import ShoppingListModal from '../components/Ingredients/ShoppingListModal';
import IngredientDetailModal from '../components/Ingredients/IngredientDetailModal';
import BulkActionsModal from '../components/Ingredients/BulkActionsModal';
import BulkUpdateIngredientsModal from '../components/Ingredients/BulkUpdateIngredientsModal';
import PriceImpactModal from '../components/Ingredients/PriceImpactModal';
import ImportExternalCatalogModal from '../components/Warehouse/ImportExternalCatalogModal';
import { compressImage, uploadImage } from '../lib/imageUtils';
import {
  STORAGE_LOCATIONS,
  getIncompleteInfo,
  computePriceVariation,
  isPriceSurge,
  classifyAbcPareto,
} from '../utils/inventoryAnalytics';
import {
  SORTABLE_COLUMNS,
  getVisibleSortOptions,
  getSortMeta,
  toggleSortColumn,
  sanitizeSortKey,
  loadSavedSort,
  saveSort,
  sortIngredientsList,
} from '../utils/ingredientSort';

const CATALOG_SORT_STORAGE_KEY = 'bachan_warehouse_catalog_sort';
import '../styles/Common.css';
import './Ingredients.css';

// ─── Alphabet Sidebar Component ──────────────────────────────────────────────
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

function AlphabetSidebar({ scrollToLetter, presentLetters }) {
  return (
    <aside className="alphabet-sidebar">
      {alphabet.map((letter) => {
        const isPresent = presentLetters.includes(letter);
        return (
          <button
            key={letter}
            className={`alphabet-letter ${isPresent ? 'present' : 'absent'}`}
            onClick={(e) => {
              e.preventDefault();
              if (isPresent && typeof scrollToLetter === 'function') {
                scrollToLetter(letter);
              }
            }}
            disabled={!isPresent}
          >
            {letter}
          </button>
        );
      })}
    </aside>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────
export default function Ingredients({ embedded = false }) {
  const {
    ingredients,
    loading,
    error,
    updateIngredient,
    bulkUpdateIngredients,
    bulkDeleteOrphanIngredients,
    addIngredient,
    deleteIngredient,
    fetchIngredients,
    togglePublish,
  } = useIngredients();
  const { providers } = useProviders();
  const { categories, reorderCategories: reorderIngredientCategories } = useIngredientCategories();
  const { businessConfig, operationsUxConfig } = useAppSettings();
  const { permissions } = useStaffSession();
  const { t, isJa, getLocalizedName, translateCategory, translateStorageLocation } = useLanguage();

  const canViewPrices = Boolean(permissions?.can_view_costs);
  const canEditCatalog = Boolean(permissions?.can_edit_catalog);
  const priceSurgeThresholdPct = Number(businessConfig?.priceSurgeThresholdPct ?? 5);

  const showDescriptions = operationsUxConfig?.warehouse_show_descriptions !== false;
  const showStatusBadges = operationsUxConfig?.warehouse_show_status_badges !== false;
  const showAbcBadge = operationsUxConfig?.warehouse_show_abc_badge !== false;
  const showFilterPills = operationsUxConfig?.warehouse_show_filter_pills !== false;

  const [searchTerm, setSearchTerm] = useState('');
  const [activeCategory, setActiveCategory] = useState('Todos');
  const [activeSubcategory, setActiveSubcategory] = useState('Todos');
  const [activeProvider, setActiveProvider] = useState('Todos');
  const [activeLocation, setActiveLocation] = useState('Todos');
  const [smartFilter, setSmartFilter] = useState('all'); // 'all' | 'orphans' | 'incomplete' | 'price_surge' | 'pending_allergens'
  const [abcFilter, setAbcFilter] = useState('ALL'); // 'ALL' | 'A' | 'B' | 'C'
  const [sortKey, setSortKey] = useState(() => loadSavedSort(CATALOG_SORT_STORAGE_KEY, canViewPrices));
  const [selectedIds, setSelectedIds] = useState([]);

  // Si cambia el operario y pierde canViewPrices, restablecer cualquier ordenación por precio
  useEffect(() => {
    const safe = sanitizeSortKey(sortKey, canViewPrices);
    if (safe !== sortKey) {
      setSortKey(safe);
      saveSort(CATALOG_SORT_STORAGE_KEY, safe);
    }
  }, [canViewPrices, sortKey]);

  // Evitar filtros fantasma cuando se ocultan las píldoras de diagnóstico y Clase ABC desde Ajustes
  useEffect(() => {
    if (!showFilterPills) {
      if (smartFilter !== 'all' && smartFilter !== 'in_use') {
        setSmartFilter('all');
      }
      if (abcFilter !== 'ALL') {
        setAbcFilter('ALL');
      }
    }
  }, [showFilterPills, smartFilter, abcFilter]);

  const handleSortChange = useCallback(
    (nextKey) => {
      const safe = sanitizeSortKey(nextKey, canViewPrices);
      setSortKey(safe);
      saveSort(CATALOG_SORT_STORAGE_KEY, safe);
    },
    [canViewPrices]
  );

  const handleHeaderColumnSort = useCallback(
    (columnId) => {
      const next = toggleSortColumn(sortKey, columnId);
      handleSortChange(next);
    },
    [sortKey, handleSortChange]
  );
  const [bulkActionModal, setBulkActionModal] = useState(null); // null | 'provider' | 'category' | 'location' | 'minmax' | 'delete'
  const [showBulkUpdateModal, setShowBulkUpdateModal] = useState(false);
  const [bulkToast, setBulkToast] = useState('');
  const lastSelectedIdRef = useRef(null);
  const [impactIngredient, setImpactIngredient] = useState(null);
  const [importCatalogOpen, setImportCatalogOpen] = useState(false);
  const [showShoppingList, setShowShoppingList] = useState(false);
  const quickPhotoInputRef = React.useRef(null);
  const quickPhotoTargetIdRef = React.useRef(null);
  const [uploadingPhotoId, setUploadingPhotoId] = useState(null);

  const triggerQuickPhoto = (ingId) => {
    if (!canEditCatalog || uploadingPhotoId) return;
    quickPhotoTargetIdRef.current = ingId;
    quickPhotoInputRef.current?.click();
  };

  const handleQuickPhotoChange = async (e) => {
    const file = e.target.files?.[0];
    const targetId = quickPhotoTargetIdRef.current;
    e.target.value = '';
    if (!file || !targetId) return;
    setUploadingPhotoId(targetId);
    try {
      const compressed = await compressImage(file, 1024, 0.84);
      const url = await uploadImage(compressed, 'images', 'ingredients');
      const res = await updateIngredient(targetId, { image_url: url });
      if (!res?.success) alert(res?.error || 'Error guardando foto.');
    } catch (err) {
      alert('Error al subir foto: ' + (err?.message || 'Error desconocido'));
    } finally {
      setUploadingPhotoId(null);
      quickPhotoTargetIdRef.current = null;
    }
  };
  const [orderModalOpen, setOrderModalOpen] = useState(false);
  const [subcategories, setSubcategories] = useState([]);
  const [modal, setModal] = useState(null); // null | { ingredient, isNew }
  const [confirmDelete, setConfirmDelete] = useState(null); // null | ingredientId
  const [saving, setSaving] = useState(false);
  const [publishAction, setPublishAction] = useState(null);

  // Datos auxiliares para saneamiento (huérfanos), ABC Pareto e impacto en recetas
  const [usageById, setUsageById] = useState({});
  const [analyticsData, setAnalyticsData] = useState({
    recipes: [],
    recipeIngredients: [],
    menuItems: [],
    orders: [],
    loaded: false,
  });

  const loadUsageAndAnalytics = useCallback(async () => {
    try {
      const sinceIso = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
      const [usageRes, recRes, riRes, miRes, ordRes] = await Promise.all([
        supabase.rpc('get_ingredient_recipe_usage'),
        supabase
          .from('recipes')
          .select(
            'id, name, recipe_type, cost_per_portion, portions, net_yield, yield_scenario, serving_weight_g, sale_price, is_published, unit:units!Unid_Id(name)'
          ),
        supabase
          .from('recipe_ingredients')
          .select('recipe_id, ingredient_id, child_recipe_id, quantity'),
        supabase
          .from('menu_items')
          .select('id, name, recipe_id, ingredient_id, price, quantity_multiplier, active'),
        supabase
          .from('orders')
          .select('id, items, sold_at, created_at, status')
          .gte('created_at', sinceIso)
          .neq('status', 'cancelled')
          .limit(2000),
      ]);

      if (!usageRes.error && Array.isArray(usageRes.data)) {
        const map = {};
        for (const row of usageRes.data) {
          map[row.ingredient_id] = {
            recipe_count: Number(row.recipe_count || 0),
            recipe_names: Array.isArray(row.recipe_names) ? row.recipe_names : [],
          };
        }
        setUsageById(map);
      }

      setAnalyticsData({
        recipes: (recRes.data || []).map((r) => ({
          ...r,
          unit_name: r.unit?.name || 'ud',
          cost_per_portion: Number(r.cost_per_portion || 0),
        })),
        recipeIngredients: riRes.data || [],
        menuItems: miRes.data || [],
        orders: ordRes.data || [],
        loaded: true,
      });
    } catch (err) {
      console.warn('⚠️ [Ingredients] Error cargando analítica de inventario:', err?.message || err);
    }
  }, []);

  useEffect(() => {
    loadUsageAndAnalytics();
  }, [loadUsageAndAnalytics]);

  // Fetch subcategories when activeCategory changes
  useEffect(() => {
    if (activeCategory === 'Todos') {
      setSubcategories([]);
      setActiveSubcategory('Todos');
      return;
    }
    async function load() {
      const { data } = await supabase
        .from('subcategories')
        .select('id, name, sort_order')
        .eq('category_id', activeCategory)
        .order('sort_order', { ascending: true })
        .order('name', { ascending: true });
      setSubcategories(data || []);
      setActiveSubcategory('Todos');
    }
    load();
  }, [activeCategory]);

  // Clasificación ABC (Pareto 80/15/5) híbrida inteligente
  const abcResult = useMemo(
    () =>
      classifyAbcPareto({
        ingredients,
        orders: analyticsData.orders,
        menuItems: analyticsData.menuItems,
        recipes: analyticsData.recipes,
        recipeIngredients: analyticsData.recipeIngredients,
        rangeDays: 30,
      }),
    [ingredients, analyticsData]
  );

  // Ubicaciones disponibles (predefinidas + personalizadas presentes en BD)
  const availableLocations = useMemo(() => {
    const custom = new Set(STORAGE_LOCATIONS);
    for (const ing of ingredients) {
      const loc = (ing.storage_location || '').trim();
      if (loc) custom.add(loc);
    }
    return Array.from(custom);
  }, [ingredients]);

  // Contadores de saneamiento
  const counts = useMemo(() => {
    let orphans = 0;
    let inUse = 0;
    let incomplete = 0;
    let priceSurge = 0;
    let pendingAllergens = 0;
    let noPhoto = 0;
    for (const ing of ingredients) {
      const hasRecipes = Boolean(usageById[ing.id]?.recipe_count > 0);
      if (analyticsData.loaded) {
        if (hasRecipes) inUse += 1;
        else orphans += 1;
      }
      if (getIncompleteInfo(ing).isIncomplete) incomplete += 1;
      if (canViewPrices && isPriceSurge(ing, priceSurgeThresholdPct)) priceSurge += 1;
      if (ing.allergens_reviewed === false) pendingAllergens += 1;
      if (!String(ing.image_url || '').trim()) noPhoto += 1;
    }
    return { orphans, inUse, incomplete, priceSurge, pendingAllergens, noPhoto };
  }, [ingredients, usageById, analyticsData.loaded, canViewPrices, priceSurgeThresholdPct]);

  const filteredIngredients = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return ingredients.filter((ing) => {
      const matchesSearch =
        !q ||
        (ing.name || '').toLowerCase().includes(q) ||
        (ing.brand || '').toLowerCase().includes(q) ||
        (ing.storage_location || '').toLowerCase().includes(q);
      const matchesCategory = activeCategory === 'Todos' || ing.category_id === activeCategory;
      const matchesSubcategory =
        activeSubcategory === 'Todos' || ing.subcategory_id === activeSubcategory;
      const matchesProvider = activeProvider === 'Todos' || ing.provider_id === activeProvider;

      const loc = (ing.storage_location || '').trim();
      const matchesLocation =
        activeLocation === 'Todos'
          ? true
          : activeLocation === '__none__'
            ? !loc
            : loc.toLowerCase() === activeLocation.toLowerCase();

      let matchesSmart = true;
      if (smartFilter === 'in_use') {
        matchesSmart = Boolean(usageById[ing.id]?.recipe_count > 0);
      } else if (smartFilter === 'orphans') {
        matchesSmart = !(usageById[ing.id]?.recipe_count > 0);
      } else if (smartFilter === 'incomplete') {
        matchesSmart = getIncompleteInfo(ing).isIncomplete;
      } else if (smartFilter === 'price_surge') {
        matchesSmart = canViewPrices && isPriceSurge(ing, priceSurgeThresholdPct);
      } else if (smartFilter === 'pending_allergens') {
        matchesSmart = ing.allergens_reviewed === false;
      } else if (smartFilter === 'no_photo') {
        matchesSmart = !String(ing.image_url || '').trim();
      }

      const grade = abcResult.byId[ing.id]?.grade || 'C';
      const matchesAbc = abcFilter === 'ALL' || grade === abcFilter;

      return (
        matchesSearch &&
        matchesCategory &&
        matchesSubcategory &&
        matchesProvider &&
        matchesLocation &&
        matchesSmart &&
        matchesAbc
      );
    });
  }, [
    ingredients,
    searchTerm,
    activeCategory,
    activeSubcategory,
    activeProvider,
    activeLocation,
    smartFilter,
    abcFilter,
    usageById,
    canViewPrices,
    priceSurgeThresholdPct,
    abcResult.byId,
  ]);

  const sortedIngredients = useMemo(
    () => sortIngredientsList(filteredIngredients, sortKey, canViewPrices),
    [filteredIngredients, sortKey, canViewPrices]
  );

  const activeSortMeta = useMemo(() => getSortMeta(sortKey), [sortKey]);
  const visibleSortOptions = useMemo(
    () => getVisibleSortOptions(canViewPrices, sortKey),
    [canViewPrices, sortKey]
  );
  const visibleColumns = useMemo(
    () => SORTABLE_COLUMNS.filter((c) => !c.requiresPrice || canViewPrices),
    [canViewPrices]
  );
  const isAlphabeticalSort = sortKey === 'name_asc' || sortKey === 'name_desc';

  const visibleIds = useMemo(() => sortedIngredients.map((i) => i.id), [sortedIngredients]);
  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id));

  const toggleSelectAllVisible = () => {
    if (!canEditCatalog) return;
    if (allVisibleSelected) {
      const visSet = new Set(visibleIds);
      setSelectedIds((prev) => prev.filter((id) => !visSet.has(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
  };

  const selectedIngredients = useMemo(() => {
    const idSet = new Set(selectedIds);
    return ingredients.filter((i) => idSet.has(i.id));
  }, [ingredients, selectedIds]);

  const presentLetters = [
    ...new Set(sortedIngredients.map((ing) => (ing.name || '')[0]?.toUpperCase())),
  ].filter(Boolean);

  const scrollToLetter = (letter) => {
    const el = document.getElementById(`letter-${letter}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const openEdit = (ingredient) => setModal({ ingredient, isNew: false });
  const openAdd = () => setModal({ ingredient: {}, isNew: true });
  const closeModal = () => {
    setModal(null);
    setSaving(false);
  };

  const toggleSelection = (id, e) => {
    e.stopPropagation();
    if (!canEditCatalog) return;
    if (e.shiftKey && lastSelectedIdRef.current && lastSelectedIdRef.current !== id) {
      const idxA = visibleIds.indexOf(lastSelectedIdRef.current);
      const idxB = visibleIds.indexOf(id);
      if (idxA !== -1 && idxB !== -1) {
        const [start, end] = idxA < idxB ? [idxA, idxB] : [idxB, idxA];
        const rangeIds = visibleIds.slice(start, end + 1);
        setSelectedIds((prev) => Array.from(new Set([...prev, ...rangeIds])));
        lastSelectedIdRef.current = id;
        return;
      }
    }
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id]
    );
    lastSelectedIdRef.current = id;
  };

  const handleSave = async (payload) => {
    setSaving(true);
    try {
      let result;
      if (modal.isNew) result = await addIngredient(payload);
      else result = await updateIngredient(modal.ingredient.id, payload);

      setSaving(false);
      if (!result.success) alert(result.error);
      else {
        closeModal();
        loadUsageAndAnalytics();
      }
    } catch (err) {
      setSaving(false);
      alert(err.message);
    }
  };

  const handleDelete = async () => {
    if (!confirmDelete) return;
    const result = await deleteIngredient(confirmDelete);
    if (!result.success) alert('Error: ' + result.error);
    else loadUsageAndAnalytics();
    setConfirmDelete(null);
  };

  const handleToggleStore = async (id, currentStatus, currentPrice) => {
    if (!currentStatus) {
      setPublishAction({ id, price: currentPrice?.toString() || '0' });
    } else {
      setSaving(true);
      const res = await togglePublish(id, true, currentPrice);
      setSaving(false);
      if (!res.success) alert(res.error);
    }
  };

  if (error) {
    return (
      <div className="page-container">
        <div className="flex flex-col items-center justify-center p-8 text-center bg-red-50 rounded-xl border border-red-100 m-4">
          <AlertCircle className="text-red-500 mb-2" size={32} />
          <h3 className="text-red-800 font-bold">Error de Conexión</h3>
          <p className="text-red-600 text-sm">{error}</p>
        </div>
      </div>
    );
  }

  return (
    <div className={embedded ? 'fade-in insumos-container' : 'page-container fade-in insumos-container'}>
      {embedded ? (
        <div className="hub-embedded-toolbar">
          <span className="hub-embedded-summary">
            Mostrando {filteredIngredients.length} de {ingredients.length} insumos ·{' '}
            {abcResult.mode === 'sales'
              ? 'ABC Pareto por ventas reales (30d)'
              : 'ABC Pareto por stock y escandallos'}
          </span>
          <div className="flex gap-2 items-center flex-wrap">
            {canEditCatalog && (
              <>
                <button
                  type="button"
                  className="btn-reorder-categories"
                  onClick={toggleSelectAllVisible}
                  title={allVisibleSelected ? 'Deseleccionar visibles' : 'Seleccionar todos los visibles'}
                >
                  {allVisibleSelected ? <CheckSquare size={17} /> : <Square size={17} />}
                  <span>
                    {allVisibleSelected
                      ? `Deseleccionar todos (${visibleIds.length})`
                      : `Seleccionar todos (${visibleIds.length})`}
                  </span>
                </button>
                <button
                  type="button"
                  className="btn-reorder-categories"
                  onClick={() => setOrderModalOpen(true)}
                  title="Ordenar categorías de insumos"
                >
                  <ArrowUpDown size={17} />
                  <span>Ordenar categorías</span>
                </button>
                <button
                  type="button"
                  className="btn-reorder-categories"
                  onClick={() => setImportCatalogOpen(true)}
                  title="Importar artículos desde catálogos Comminport y Tokio Ya"
                  style={{ borderColor: '#bae6fd', background: '#f0f9ff', color: '#0369a1' }}
                >
                  <Download size={17} />
                  <span>Importar Catálogo</span>
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={openAdd}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}
                >
                  <Plus size={18} />
                  <span>Nuevo Insumo</span>
                </button>
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="page-header" style={{ marginBottom: '0', paddingBottom: '8px' }}>
          <div>
            <h1 className="page-title">Insumos</h1>
            <p className="page-subtitle">Gestiona tus ingredientes y precios base de compra</p>
          </div>
          <div className="flex gap-3 items-center">
            {canEditCatalog && (
              <button
                type="button"
                className="btn-reorder-categories"
                onClick={() => setOrderModalOpen(true)}
                title="Ordenar categorías de insumos"
              >
                <ArrowUpDown size={18} />
                <span>Ordenar</span>
              </button>
            )}
            <button onClick={() => (window.location.href = '/')} className="btn-dashboard">
              <LayoutGrid size={18} />
              <span>Inicio</span>
            </button>
            {canEditCatalog && (
              <button className="btn-icon-main" onClick={openAdd}>
                <Plus size={24} />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Barra Flotante de Acciones Masivas (solo con permiso de edición de catálogo) */}
      {canEditCatalog && selectedIds.length > 0 && (
        <div className="bulk-action-bar bulk-action-bar-pro fade-in">
          <div className="bulk-action-pro-inner">
            <div className="bulk-action-pro-left">
              <span className="bulk-count-pill">{selectedIds.length}</span>
              <span className="bulk-count-label">
                {selectedIds.length === 1 ? 'seleccionado' : 'seleccionados'}
              </span>
              {!allVisibleSelected && visibleIds.length > 0 && (
                <button
                  type="button"
                  className="bulk-pill-btn"
                  style={{ padding: '4px 10px', fontSize: '0.75rem' }}
                  onClick={() =>
                    setSelectedIds((prev) => Array.from(new Set([...prev, ...visibleIds])))
                  }
                >
                  <span>Seleccionar los {visibleIds.length} filtrados</span>
                </button>
              )}
              <button
                type="button"
                className="bulk-clear-btn"
                onClick={() => {
                  setSelectedIds([]);
                  lastSelectedIdRef.current = null;
                }}
                title="Deseleccionar todo"
              >
                <X size={14} />
              </button>
            </div>

            <div className="bulk-action-pro-buttons">
              <button
                type="button"
                className="bulk-pill-btn"
                style={{
                  background: '#0f172a',
                  borderColor: '#0f172a',
                  color: '#ffffff',
                }}
                onClick={() => setShowBulkUpdateModal(true)}
              >
                <Sparkles size={14} />
                <span>Actualizar en lote</span>
              </button>
              <button
                type="button"
                className="bulk-pill-btn is-accent"
                onClick={() => setShowShoppingList(true)}
              >
                <ShoppingBasket size={14} />
                <span>Pedido</span>
              </button>
              <button
                type="button"
                className="bulk-pill-btn is-danger"
                onClick={() => setBulkActionModal('delete')}
                title="Eliminar solo insumos huérfanos sin uso en recetas"
              >
                <Trash2 size={14} />
                <span>Borrar huérfanos</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Buscador + Filtro Proveedor + Filtro Ubicación */}
      <div className="responsive-toolbar-row">
        <div className="search-wrapper">
          <Search
            className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
            style={{ left: '16px', top: '50%', position: 'absolute', transform: 'translateY(-50%)' }}
            size={18}
          />
          <input
            type="text"
            placeholder="Buscar ingrediente, marca o ubicación..."
            className="search-input"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        </div>

        <div className="provider-filter-wrapper">
          <div className="provider-filter-premium">
            <select value={activeProvider} onChange={(e) => setActiveProvider(e.target.value)}>
              <option value="Todos">📦 Todos los Proveedores</option>
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="provider-filter-wrapper">
          <div className="provider-filter-premium">
            <select value={activeLocation} onChange={(e) => setActiveLocation(e.target.value)}>
              <option value="Todos">📍 Todas las Ubicaciones</option>
              {availableLocations.map((loc) => (
                <option key={loc} value={loc}>
                  {loc}
                </option>
              ))}
              <option value="__none__">Sin ubicación asignada</option>
            </select>
          </div>
        </div>

        <div className="provider-filter-wrapper sort-filter-wrapper">
          <div className="provider-filter-premium sort-select-premium">
            <select
              aria-label="Ordenar insumos por"
              value={sortKey}
              onChange={(e) => handleSortChange(e.target.value)}
            >
              {visibleSortOptions.map((opt) => (
                <option key={opt.key} value={opt.key}>
                  ⇅ {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Chips de Saneamiento + Clasificación ABC Pareto */}
      <div className="smart-filters-strip">
        <div className="smart-filters-group" role="group" aria-label="Filtros de saneamiento">
          <button
            type="button"
            className={`smart-chip ${smartFilter === 'all' ? 'is-active' : ''}`}
            onClick={() => setSmartFilter('all')}
          >
            {t('common.all')} ({ingredients.length})
          </button>
          <button
            type="button"
            className={`smart-chip ${smartFilter === 'in_use' ? 'is-active' : ''}`}
            onClick={() => setSmartFilter((prev) => (prev === 'in_use' ? 'all' : 'in_use'))}
            title="Insumos vinculados al menos a una receta (Elaboraciones o Bento&Teishoku)"
          >
            <Utensils size={13} />
            <span>En uso ({counts.inUse})</span>
          </button>
          {showFilterPills && (
            <>
              <button
                type="button"
                className={`smart-chip ${smartFilter === 'orphans' ? 'is-active' : ''}`}
                onClick={() => setSmartFilter((prev) => (prev === 'orphans' ? 'all' : 'orphans'))}
                title="Insumos con 0 referencias en elaboraciones ni bentos"
              >
                <Unlink size={13} />
                <span>{t('warehouse.filterOrphans')} ({counts.orphans})</span>
              </button>
              <button
                type="button"
                className={`smart-chip is-warn ${smartFilter === 'incomplete' ? 'is-active' : ''}`}
                onClick={() => setSmartFilter((prev) => (prev === 'incomplete' ? 'all' : 'incomplete'))}
                title="Sin proveedor, sin formato de compra o con precio 0 €"
              >
                <AlertTriangle size={13} />
                <span>{t('warehouse.filterIncomplete')} ({counts.incomplete})</span>
              </button>
              {canViewPrices && (
                <button
                  type="button"
                  className={`smart-chip is-danger ${smartFilter === 'price_surge' ? 'is-active' : ''}`}
                  onClick={() => setSmartFilter((prev) => (prev === 'price_surge' ? 'all' : 'price_surge'))}
                  title={`Subida reciente superior al ${priceSurgeThresholdPct}%`}
                >
                  <TrendingUp size={13} />
                  <span>{t('warehouse.filterPriceUp')} &gt; {priceSurgeThresholdPct}% ({counts.priceSurge})</span>
                </button>
              )}
              <button
                type="button"
                className={`smart-chip ${smartFilter === 'no_photo' ? 'is-active' : ''}`}
                onClick={() => setSmartFilter((prev) => (prev === 'no_photo' ? 'all' : 'no_photo'))}
                title="Insumos sin foto asignada"
              >
                <Camera size={13} />
                <span>{t('warehouse.filterNoPhoto')} ({counts.noPhoto})</span>
              </button>
              {counts.pendingAllergens > 0 && (
                <button
                  type="button"
                  className={`smart-chip is-warn ${smartFilter === 'pending_allergens' ? 'is-active' : ''}`}
                  onClick={() =>
                    setSmartFilter((prev) => (prev === 'pending_allergens' ? 'all' : 'pending_allergens'))
                  }
                >
                  <ShieldAlert size={13} />
                  <span>Alérgenos ({counts.pendingAllergens})</span>
                </button>
              )}
            </>
          )}
        </div>

        {showFilterPills && (
          <div className="smart-filters-group" role="group" aria-label="Filtro ABC Pareto">
            {['A', 'B', 'C'].map((grade) => (
              <button
                key={grade}
                type="button"
                className={`abc-filter-chip grade-${grade.toLowerCase()} ${abcFilter === grade ? 'is-active' : ''}`}
                onClick={() => setAbcFilter((prev) => (prev === grade ? 'ALL' : grade))}
                title={
                  grade === 'A'
                    ? 'Clase A: Top 80% del impacto económico'
                    : grade === 'B'
                      ? 'Clase B: Siguiente 15% del impacto económico'
                      : 'Clase C: Último 5% del impacto económico'
                }
              >
                Clase {grade} ({abcResult.counts[grade] || 0})
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Categorías */}
      <div className="category-tabs-wrapper">
        <div className="category-tabs">
          <button
            className={`category-tab ${activeCategory === 'Todos' ? 'active' : ''}`}
            onClick={() => setActiveCategory('Todos')}
          >
            Todas las categorías
          </button>
          {categories.map((cat) => (
            <button
              key={cat.id}
              className={`category-tab ${activeCategory === cat.id ? 'active' : ''}`}
              onClick={() => setActiveCategory(cat.id)}
            >
              {cat.name}
            </button>
          ))}
        </div>
      </div>

      {subcategories.length > 0 && (
        <div className="category-tabs-wrapper mb-6" style={{ marginTop: '-12px' }}>
          <div className="category-tabs">
            <button
              className={`category-tab sub ${activeSubcategory === 'Todos' ? 'active' : ''}`}
              onClick={() => setActiveSubcategory('Todos')}
            >
              Cualquier subcategoría
            </button>
            {subcategories.map((sub) => (
              <button
                key={sub.id}
                className={`category-tab sub ${activeSubcategory === sub.id ? 'active' : ''}`}
                onClick={() => setActiveSubcategory(sub.id)}
              >
                {sub.name}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Cabecera de columnas clicables (Tablet horizontal / 15" / Escritorio) */}
      <div className="warehouse-sort-header-bar" role="group" aria-label="Ordenar por columna">
        <span className="warehouse-sort-header-label">Ordenar columna:</span>
        <div className="warehouse-sort-header-cols">
          {visibleColumns.map((col) => {
            const isActive = activeSortMeta.column === col.id;
            return (
              <button
                key={col.id}
                type="button"
                className={`warehouse-sort-col-btn ${isActive ? 'is-active' : ''}`}
                onClick={() => handleHeaderColumnSort(col.id)}
                aria-pressed={isActive}
              >
                <span>{col.label}</span>
                {isActive ? (
                  activeSortMeta.dir === 'asc' ? (
                    <ArrowUp size={13} />
                  ) : (
                    <ArrowDown size={13} />
                  )
                ) : (
                  <ArrowUpDown size={12} style={{ opacity: 0.45 }} />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Layout Principal: Abecedario y Lista */}
      <div className="insumos-layout-wrapper">
        {isAlphabeticalSort && (
          <AlphabetSidebar scrollToLetter={scrollToLetter} presentLetters={presentLetters} />
        )}

        <section className="card-grid-container">
          {loading && !ingredients.length ? (
            <div className="insumos-grid">
              {[1, 2, 3, 4, 5].map((i) => (
                <div
                  key={i}
                  className="h-20 bg-slate-100 rounded-xl animate-pulse"
                  style={{ height: '80px', background: '#f1f5f9', borderRadius: '16px' }}
                />
              ))}
            </div>
          ) : (
            <div className="insumos-grid">
              {sortedIngredients.map((ingredient, idx) => {
                const firstLetter = (ingredient.name || '')[0]?.toUpperCase() || '#';
                const isFirstOfLetter =
                  isAlphabeticalSort &&
                  (idx === 0 || (sortedIngredients[idx - 1].name || '')[0]?.toUpperCase() !== firstLetter);

                const abcInfo = abcResult.byId[ingredient.id] || { grade: 'C', sharePct: 0 };
                const isOrphan = analyticsData.loaded && !(usageById[ingredient.id]?.recipe_count > 0);
                const incompleteInfo = getIncompleteInfo(ingredient);
                const priceVar = canViewPrices ? computePriceVariation(ingredient) : { hasHistory: false };
                const surge = canViewPrices && isPriceSurge(ingredient, priceSurgeThresholdPct);
                const isSelected = selectedIds.includes(ingredient.id);

                return (
                  <div
                    key={ingredient.id}
                    id={isFirstOfLetter ? `letter-${firstLetter}` : undefined}
                    className={`insumo-card ${isSelected ? 'selected' : ''} ${!showDescriptions && !showStatusBadges ? 'is-compact' : ''}`}
                    onClick={(e) => {
                      if (canEditCatalog && selectedIds.length > 0) {
                        toggleSelection(ingredient.id, e);
                      } else {
                        openEdit(ingredient);
                      }
                    }}
                  >
                    {canEditCatalog && (
                      <div
                        className={`selection-checkbox ${isSelected ? 'active' : ''}`}
                        onClick={(e) => toggleSelection(ingredient.id, e)}
                      >
                        {isSelected && <CheckCircle2 size={16} />}
                      </div>
                    )}

                    <div
                      className={`card-avatar ${!ingredient.image_url && canEditCatalog ? 'is-quick-photo' : ''}`}
                      title={!ingredient.image_url && canEditCatalog ? 'Añadir foto' : undefined}
                      onClick={(e) => {
                        if (!ingredient.image_url && canEditCatalog) {
                          e.stopPropagation();
                          triggerQuickPhoto(ingredient.id);
                        }
                      }}
                    >
                      {uploadingPhotoId === ingredient.id ? (
                        <Loader2 size={16} className="animate-spin text-sky-600" />
                      ) : ingredient.image_url ? (
                        <img src={ingredient.image_url} alt={ingredient.name} loading="lazy" />
                      ) : canEditCatalog ? (
                        <Camera size={16} className="quick-photo-cam-icon" />
                      ) : (
                        <div className="avatar-initials">
                          {ingredient.name.substring(0, 2).toUpperCase()}
                        </div>
                      )}
                    </div>

                    <div className="card-info-center">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <h3 className="card-name-bold">{getLocalizedName(ingredient)}</h3>
                        {isJa && ingredient.japanese_name && ingredient.japanese_name !== ingredient.name && (
                          <span style={{ fontSize: '0.72rem', color: '#64748b' }}>({ingredient.name})</span>
                        )}
                        {showAbcBadge && (
                          <span
                            className={`abc-badge grade-${abcInfo.grade.toLowerCase()}`}
                            title={`Clase ${abcInfo.grade} · ${abcInfo.sharePct}% impacto (${
                              abcResult.mode === 'sales' ? 'ventas TPV 30d' : 'stock + escandallos'
                            })`}
                          >
                            {abcInfo.grade}
                          </span>
                        )}
                      </div>

                      {(showDescriptions ||
                        ingredient.storage_location ||
                        (showStatusBadges &&
                          (isOrphan ||
                            (canEditCatalog && incompleteInfo.isIncomplete) ||
                            ingredient.allergens_reviewed === false))) && (
                        <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                          {showDescriptions && (
                            <p className="card-subtext">
                              {translateCategory(ingredient.category_name) || 'General'} · {ingredient.provider_name || (isJa ? '仕入先未設定' : 'Sin proveedor')}
                            </p>
                          )}
                          {ingredient.storage_location && (
                            <span className="insumo-location-pill">
                              <MapPin size={10} />
                              {translateStorageLocation(ingredient.storage_location)}
                            </span>
                          )}
                          {showStatusBadges && isOrphan && (
                            <span className="insumo-meta-tag is-orphan" title="Sin uso en ninguna receta">
                              Huérfano
                            </span>
                          )}
                          {showStatusBadges && canEditCatalog && incompleteInfo.isIncomplete && (
                            <span
                              className="insumo-meta-tag is-incomplete"
                              title={`Falta: ${incompleteInfo.reasons.join(', ')}`}
                            >
                              {incompleteInfo.reasons[0]}
                            </span>
                          )}
                          {showStatusBadges && ingredient.allergens_reviewed === false && (
                            <span className="insumo-meta-tag is-allergen">Revisar etiqueta</span>
                          )}
                        </div>
                      )}

                      {showStatusBadges && Array.isArray(ingredient.allergens) && ingredient.allergens.length > 0 && (
                        <div style={{ marginTop: '4px' }}>
                          <AllergenBadges allergens={ingredient.allergens} size="xs" maxVisible={6} />
                        </div>
                      )}
                    </div>

                    {canViewPrices && (
                      <div className="card-price-right">
                        <div className="price-main">
                          {(Number(ingredient.net_cost_per_unit) || 0).toFixed(2)} €
                        </div>
                        <div className="price-unit-label">
                          {ingredient.calculation_type === 'unidad' ? '/ UD' : '/ KG'}
                        </div>
                        {(sortKey === 'purchase_price_asc' || sortKey === 'purchase_price_desc') && (
                          <div className="price-sub-purchase">
                            Compra: {(Number(ingredient.purchase_price) || 0).toFixed(2)} €
                          </div>
                        )}
                        {(sortKey === 'stock_asc' || sortKey === 'stock_desc') && (
                          <div className="price-sub-purchase">
                            Stock: {Number(ingredient.stock || 0)} {ingredient.calculation_type === 'unidad' ? 'ud' : 'g'}
                          </div>
                        )}
                        {showStatusBadges && surge && priceVar.pct !== null && (
                          <button
                            type="button"
                            className="price-surge-badge"
                            onClick={(e) => {
                              e.stopPropagation();
                              setImpactIngredient(ingredient);
                            }}
                            title="Subida de precio reciente — Pulsa para ver impacto en carta y escandallos"
                          >
                            ▲ +{priceVar.pct.toFixed(1).replace('.', ',')}%
                          </button>
                        )}
                      </div>
                    )}

                    {canEditCatalog && (
                      <div className="card-actions-subtle flex items-center gap-2">
                        <button
                          className={`p-2 rounded-lg transition-all ${
                            ingredient.is_published ? 'btn-published-blue' : 'text-slate-300 hover:bg-slate-100'
                          }`}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleToggleStore(ingredient.id, ingredient.is_published, ingredient.sale_price);
                          }}
                          title={ingredient.is_published ? 'Quitar de la tienda' : 'Enviar a la tienda'}
                        >
                          <Store size={18} />
                        </button>
                        <button
                          className="delete-btn-subtle"
                          style={{ opacity: 0.3 }}
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmDelete(ingredient.id);
                          }}
                          title="Eliminar insumo"
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}

              {!loading && filteredIngredients.length === 0 && (
                <div className="text-center py-12" style={{ textAlign: 'center', padding: '48px 0' }}>
                  <Carrot
                    className="mx-auto text-slate-200 mb-4"
                    size={48}
                    style={{ margin: '0 auto 16px', color: '#e2e8f0' }}
                  />
                  <p style={{ color: '#94a3b8' }}>No se encontraron insumos con los filtros activos</p>
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {modal && (
        <IngredientDetailModal
          ingredient={modal.ingredient}
          onClose={closeModal}
          onSave={handleSave}
          loading={saving}
        />
      )}

      {showBulkUpdateModal && (
        <BulkUpdateIngredientsModal
          selectedIngredients={selectedIngredients}
          providers={providers}
          categories={categories}
          onClose={() => setShowBulkUpdateModal(false)}
          onApplied={async (count) => {
            setShowBulkUpdateModal(false);
            setSelectedIds([]);
            lastSelectedIdRef.current = null;
            await fetchIngredients();
            loadUsageAndAnalytics();
            setBulkToast(`${count} ${count === 1 ? 'insumo actualizado' : 'insumos actualizados'} correctamente`);
            setTimeout(() => setBulkToast(''), 4000);
          }}
        />
      )}

      {bulkToast && (
        <div
          style={{
            position: 'fixed',
            bottom: '24px',
            right: '24px',
            zIndex: 10050,
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
            padding: '12px 18px',
            borderRadius: '14px',
            background: '#059669',
            color: '#ffffff',
            fontWeight: 800,
            fontSize: '0.88rem',
            boxShadow: '0 16px 32px -12px rgba(5, 150, 105, 0.5)',
          }}
        >
          <CheckCircle2 size={16} />
          <span>{bulkToast}</span>
        </div>
      )}

      {bulkActionModal && (
        <BulkActionsModal
          action={bulkActionModal}
          selectedIngredients={selectedIngredients}
          providers={providers}
          categories={categories}
          usageById={usageById}
          onClose={(didChange) => {
            setBulkActionModal(null);
            if (didChange) {
              setSelectedIds([]);
              loadUsageAndAnalytics();
            }
          }}
          onBulkUpdate={bulkUpdateIngredients}
          onBulkDeleteOrphans={bulkDeleteOrphanIngredients}
        />
      )}

      {impactIngredient && (
        <PriceImpactModal
          ingredient={impactIngredient}
          recipes={analyticsData.loaded ? analyticsData.recipes : null}
          recipeIngredients={analyticsData.loaded ? analyticsData.recipeIngredients : null}
          menuItems={analyticsData.loaded ? analyticsData.menuItems : null}
          onClose={() => setImpactIngredient(null)}
        />
      )}

      {publishAction && (
        <NumPad
          label="Precio de Venta (PVP)"
          value={publishAction.price}
          onChange={(val) => setPublishAction((prev) => ({ ...prev, price: val }))}
          onClose={async () => {
            setSaving(true);
            const res = await togglePublish(publishAction.id, false, publishAction.price);
            setSaving(false);
            setPublishAction(null);
            if (!res.success) alert(res.error);
          }}
        />
      )}

      <CategoryOrderModal
        isOpen={orderModalOpen}
        title="Ordenar Categorías de Insumos"
        subtitle="Arrastra o usa las flechas para fijar el orden de pestañas y desplegables"
        items={categories}
        labelField="name"
        onClose={() => setOrderModalOpen(false)}
        onSave={reorderIngredientCategories}
      />

      <ConfirmationModal
        isOpen={!!confirmDelete}
        onClose={() => setConfirmDelete(null)}
        onConfirm={handleDelete}
        title="¿Eliminar insumo?"
        message="Esta acción no se puede deshacer y podría afectar a las recetas que usan este ingrediente."
      />

      <input
        ref={quickPhotoInputRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={handleQuickPhotoChange}
      />

      {importCatalogOpen && (
        <ImportExternalCatalogModal
          ingredients={ingredients}
          providers={providers}
          categories={categories}
          onClose={() => setImportCatalogOpen(false)}
          onImported={async () => {
            await fetchIngredients();
            loadUsageAndAnalytics();
          }}
        />
      )}

      {showShoppingList && (
        <ShoppingListModal
          selectedItems={selectedIds}
          ingredients={ingredients}
          providers={providers}
          onClose={() => setShowShoppingList(false)}
          onClearSelection={() => {
            setSelectedIds([]);
            setShowShoppingList(false);
          }}
        />
      )}
    </div>
  );
}
