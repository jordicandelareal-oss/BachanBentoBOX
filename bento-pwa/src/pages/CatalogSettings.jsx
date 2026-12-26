import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Settings, Folder, Tag, ChefHat, Plus,
  Trash2, Edit2, Check, X, Loader2, ArrowLeft,
  BookOpen, ChevronUp, ChevronDown, Compass,
  Calculator, Store, SlidersHorizontal, FileSpreadsheet,
  Lock, Monitor, Smartphone, RotateCcw, Save,
  RefreshCw, ExternalLink, CheckCircle2, AlertTriangle,
  LayoutGrid, ShoppingBag, Users, Palette, UtensilsCrossed,
  CookingPot, Carrot, Truck, ClipboardList, BarChart3,
  Clock, ShieldAlert, Sparkles, Package, Eye, EyeOff, Printer, Camera
} from 'lucide-react';
import { getPrintSettings, savePrintSettings } from '../utils/printSettings';
import { printCustomerReceipt } from '../lib/thermalPrint';

import { supabase } from '../lib/supabaseClient';
import { useCatalogSettings } from '../hooks/useCatalogSettings';
import { useMenuCategories } from '../hooks/useMenuCategories';
import { useMenuSubcategories } from '../hooks/useMenuSubcategories';
import { useProviders } from '../hooks/useProviders';
import { useAppSettings } from '../hooks/useAppSettings';
import { useRestaurantTables, TABLE_ZONES } from '../hooks/useRestaurantTables';
import { useMenuItems } from '../hooks/useMenuItems';
import { useIngredients } from '../hooks/useIngredients';
import { useStaffSession } from '../hooks/useStaffSession';
import { useLanguage } from '../i18n/LanguageContext';
import { NAV_CATALOG_MAP } from '../lib/appSettingsDefaults';
import { TAX_CATEGORIES, validateSpanishTaxId } from '../lib/fiscalUtils';
import { DEFAULT_FLOORPLAN_LAYOUT, normalizeFloorplanLayout } from '../lib/appSettingsDefaults';
import RestaurantFloorPlan, { DEFAULT_FLOORPLAN_COORDS } from '../components/POS/RestaurantFloorPlan';
import ConfirmationModal from '../components/Common/ConfirmationModal';
import UsersRolesSettingsTab from '../components/Settings/UsersRolesSettingsTab';
import PhotoAuditModal from '../components/Warehouse/PhotoAuditModal';
import pkg from '../../package.json';

import '../styles/Common.css';
import './CatalogSettings.css';

const MAIN_SECTIONS = [
  { id: 'users_roles', label: 'Usuarios y Perfiles', icon: Users },
  { id: 'navigation', label: 'Menú y Navegación', icon: Compass },
  { id: 'categories', label: 'Categorías', icon: Tag },
  { id: 'costing', label: 'Escandallos y Rentabilidad', icon: Calculator },
  { id: 'business', label: 'Negocio, TPV y Carta', icon: Store },
  { id: 'operations_ux', label: 'Inventario y UX', icon: SlidersHorizontal },
  { id: 'sheets', label: 'Salud Google Sheets', icon: FileSpreadsheet },
];

const CATEGORY_TABS = [
  { id: 'menu', label: 'Categorías TPV', icon: BookOpen, table: 'menu_categories' },
  { id: 'cats', label: 'Insumos: Categorías', icon: Folder, table: 'categories' },
  { id: 'subs', label: 'Insumos: Subcategorías', icon: Tag, table: 'subcategories' },
  { id: 'preps', label: 'Elaboraciones: Categorías', icon: ChefHat, table: 'preparation_categories' },
];

const NAV_ICONS = {
  LayoutGrid,
  ShoppingBag,
  Users,
  Palette,
  UtensilsCrossed,
  CookingPot,
  Package,
  Carrot,
  Truck,
  ClipboardList,
  BarChart3,
  Settings,
};

const formatDateTime = (iso) => {
  if (!iso) return 'Sin registros';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('es-ES', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

// Toast interno Vanilla CSS
function SettingsToast({ message, type, onClose }) {
  useEffect(() => {
    const timer = setTimeout(onClose, 3200);
    return () => clearTimeout(timer);
  }, [onClose]);

  return createPortal(
    <div className={`settings-toast ${type === 'error' ? 'is-error' : 'is-success'}`} role="status">
      {type === 'error' ? <AlertTriangle size={18} /> : <CheckCircle2 size={18} />}
      <span>{message}</span>
    </div>,
    document.body
  );
}

export default function CatalogSettings() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const resolveTabFromUrl = (tab) => {
    if (tab === 'users' || tab === 'users_roles') return 'users_roles';
    if (MAIN_SECTIONS.some((s) => s.id === tab)) return tab;
    return 'navigation';
  };
  const [activeSection, setActiveSection] = useState(() => resolveTabFromUrl(searchParams.get('tab')));
  const [toast, setToast] = useState(null);
  const closeToast = useCallback(() => setToast(null), []);

  useEffect(() => {
    const tab = searchParams.get('tab');
    if (tab) {
      setActiveSection(resolveTabFromUrl(tab));
    }
  }, [searchParams]);

  const {
    allTables: restaurantTables,
    addTable: addRestaurantTable,
    updateTable: updateRestaurantTable,
    deleteTable: deleteRestaurantTable,
  } = useRestaurantTables({ includeInactive: true });
  const [newTableForm, setNewTableForm] = useState({ code: '', label: '', zone: 'interior', seats: 4 });
  const [savingTable, setSavingTable] = useState(false);

  const handleAddRestaurantTable = async (e) => {
    e.preventDefault();
    if (!newTableForm.code.trim() || !newTableForm.label.trim()) {
      showToast('Indica código y nombre de mesa (ej. M8 · Mesa 8)', 'error');
      return;
    }
    setSavingTable(true);
    const res = await addRestaurantTable({
      code: newTableForm.code.trim().toUpperCase(),
      label: newTableForm.label.trim(),
      zone: newTableForm.zone,
      seats: Number(newTableForm.seats) || 2,
    });
    setSavingTable(false);
    if (res.success) {
      setNewTableForm({ code: '', label: '', zone: newTableForm.zone, seats: 2 });
      showToast(`Mesa ${res.data?.label || ''} añadida al plano del TPV`);
    } else {
      showToast(res.error || 'Error añadiendo mesa', 'error');
    }
  };

  const showToast = useCallback((message, type = 'success') => {
    setToast({ message, type });
  }, []);

  const {
    navigationConfig,
    costingConfig,
    businessConfig,
    operationsUxConfig,
    mrpStockConfig,
    externalCatalogsConfig,
    tpvHiddenCategoryIds,
    savingKey,
    updateSetting,
    resetSetting,
  } = useAppSettings();
  const { providers } = useProviders();
  const { menuItems, updateMenuItem } = useMenuItems();
  const {
    subcategories: menuSubcategories,
    addSubcategory: addMenuSubcategory,
    updateSubcategory: updateMenuSubcategory,
    deleteSubcategory: deleteMenuSubcategory,
    reorderSubcategories: reorderMenuSubcategories,
  } = useMenuSubcategories();
  const [newMenuSubName, setNewMenuSubName] = useState({});
  const [editingMenuSubId, setEditingMenuSubId] = useState(null);
  const [editingMenuSubVal, setEditingMenuSubVal] = useState('');
  const { activeStaff } = useStaffSession();
  const { ingredients, updateIngredient, fetchIngredients } = useIngredients();
  const [photoAuditOpen, setPhotoAuditOpen] = useState(false);
  const canAuditPhotos = ['admin', 'head_chef'].includes(activeStaff?.role_id);
  const missingPhotosCount = useMemo(() => {
    return (ingredients || []).filter(
      (ing) => !ing.image_url || String(ing.image_url).trim() === ''
    ).length;
  }, [ingredients]);
  const { t, isJa } = useLanguage();
  const [jaDrafts, setJaDrafts] = useState({});
  const [fiscalChainStatus, setFiscalChainStatus] = useState(null);
  const [fiscalChainLoading, setFiscalChainLoading] = useState(false);
  const [issuerNifError, setIssuerNifError] = useState('');
  const [taxFilterText, setTaxFilterText] = useState('');
  const [taxCategoryFilter, setTaxCategoryFilter] = useState('all');
  const [taxRuleFilter, setTaxRuleFilter] = useState('all');
  const [jaStatusFilter, setJaStatusFilter] = useState('all');
  const [bulkTaxCategory, setBulkTaxCategory] = useState('food_standard');
  const [bulkUpdatingTax, setBulkUpdatingTax] = useState(false);
  const [collapsedTaxCats, setCollapsedTaxCats] = useState({});
  const [editingTableId, setEditingTableId] = useState(null);
  const [editTableForm, setEditTableForm] = useState({ label: '', zone: 'interior', seats: 4 });
  const [floorPlanEditMode, setFloorPlanEditMode] = useState(false);
  const [restoringFloorPlan, setRestoringFloorPlan] = useState(false);
  const [selectedFloorLabelId, setSelectedFloorLabelId] = useState(null);
  const [showFloorDimsPanel, setShowFloorDimsPanel] = useState(false);
  const [printSettings, setPrintSettings] = useState(() => getPrintSettings());

  // ── Estado: Categorías (100% intacto) ────────────────────────────
  const {
    categories, subcategories, prepCategories,
    loading: catLoading, error: catError, addItem, updateItem, deleteItem, reorderItems
  } = useCatalogSettings();

  const {
    categories: menuCategories,
    loading: menuLoading,
    addCategory: addMenuCategory,
    updateCategory: updateMenuCategory,
    deleteCategory: deleteMenuCategory,
    reorderCategories: reorderMenuCategories
  } = useMenuCategories();

  const [activeCatTab, setActiveCatTab] = useState('menu');
  const [newItemName, setNewItemName] = useState('');
  const [selectedParentId, setSelectedParentId] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [editValue, setEditValue] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(null);

  const tpvHiddenSet = useMemo(
    () => new Set((tpvHiddenCategoryIds || []).map(String)),
    [tpvHiddenCategoryIds]
  );

  const handleToggleTpvCategoryVisibility = useCallback(async (cat) => {
    const idStr = String(cat.id);
    const currentlyHidden = tpvHiddenSet.has(idStr);
    const nextHidden = currentlyHidden
      ? (tpvHiddenCategoryIds || []).map(String).filter((id) => id !== idStr)
      : Array.from(new Set([...(tpvHiddenCategoryIds || []).map(String), idStr]));

    const res = await updateSetting('tpv_hidden_categories', { hiddenIds: nextHidden });
    if (res?.success) {
      showToast(
        currentlyHidden
          ? `Categoría "${cat.name || cat.Name}" visible en TPV`
          : `Categoría "${cat.name || cat.Name}" oculta en TPV`
      );
    } else {
      showToast(res?.error || 'Error guardando visibilidad de categoría', 'error');
    }
  }, [tpvHiddenSet, tpvHiddenCategoryIds, updateSetting, showToast]);
  const [isActionLoading, setIsActionLoading] = useState(false);

  // ── Estado: Borradores de Ajustes Globales ───────────────────────
  const [navDraft, setNavDraft] = useState(navigationConfig);
  const [costingDraft, setCostingDraft] = useState(costingConfig);
  const [newTimePreset, setNewTimePreset] = useState('');
  const [newWeightPreset, setNewWeightPreset] = useState('');
  const [businessDraft, setBusinessDraft] = useState(businessConfig);
  const [opsDraft, setOpsDraft] = useState(operationsUxConfig);
  const [mrpDraft, setMrpDraft] = useState(mrpStockConfig);
  const [externalCatalogsDraft, setExternalCatalogsDraft] = useState(externalCatalogsConfig);

  // Contador de tickets de TPV (pos_config)
  const [ticketNumber, setTicketNumber] = useState(null);
  const [confirmResetTicket, setConfirmResetTicket] = useState(false);

  // Salud de Google Sheets (v_sheets_sync_health)
  const [sheetsHealth, setSheetsHealth] = useState(null);
  const [sheetsLoading, setSheetsLoading] = useState(false);
  const [sheetsActionMode, setSheetsActionMode] = useState(null);
  const [confirmFullSync, setConfirmFullSync] = useState(false);
  const [confirmArchiveTests, setConfirmArchiveTests] = useState(false);
  const [archivingTests, setArchivingTests] = useState(false);

  useEffect(() => { setNavDraft(navigationConfig); }, [navigationConfig]);
  useEffect(() => { setCostingDraft(costingConfig); }, [costingConfig]);
  useEffect(() => { setBusinessDraft(businessConfig); }, [businessConfig]);
  useEffect(() => { setOpsDraft(operationsUxConfig); }, [operationsUxConfig]);
  useEffect(() => { setMrpDraft(mrpStockConfig); }, [mrpStockConfig]);
  useEffect(() => { setExternalCatalogsDraft(externalCatalogsConfig); }, [externalCatalogsConfig]);

  const fetchTicketSequence = useCallback(async () => {
    try {
      const { data } = await supabase
        .from('pos_config')
        .select('value')
        .eq('key', 'ticket_sequence')
        .maybeSingle();
      if (data?.value?.last_number !== undefined) {
        setTicketNumber(Number(data.value.last_number) || 0);
      }
    } catch {
      // ignore
    }
  }, []);

  const fetchSheetsHealth = useCallback(async () => {
    setSheetsLoading(true);
    try {
      const { data, error } = await supabase
        .from('v_sheets_sync_health')
        .select('*')
        .maybeSingle();
      if (error) throw error;
      setSheetsHealth(data || null);
    } catch (err) {
      showToast('No se pudo consultar el estado de Google Sheets: ' + err.message, 'error');
    } finally {
      setSheetsLoading(false);
    }
  }, [showToast]);

  const fetchFiscalChainStatus = useCallback(async () => {
    setFiscalChainLoading(true);
    try {
      const { data, error } = await supabase.rpc('verify_fiscal_chain');
      if (error) throw error;
      setFiscalChainStatus(data || null);
    } catch (err) {
      console.warn('No se pudo verificar cadena Veri*Factu:', err?.message || err);
    } finally {
      setFiscalChainLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeSection === 'business') {
      fetchTicketSequence();
      fetchFiscalChainStatus();
    }
    if (activeSection === 'sheets') fetchSheetsHealth();
  }, [activeSection, fetchTicketSequence, fetchFiscalChainStatus, fetchSheetsHealth]);

  // ── Handlers: Menú y Navegación ──────────────────────────────────
  const handleMoveNavItem = (index, delta) => {
    const nextIndex = index + delta;
    if (nextIndex < 0 || nextIndex >= navDraft.items.length) return;
    const items = [...navDraft.items];
    const [moved] = items.splice(index, 1);
    items.splice(nextIndex, 0, moved);
    setNavDraft(prev => ({ ...prev, items }));
  };

  const handleToggleNavVis = (id, field) => {
    const meta = NAV_CATALOG_MAP[id];
    if (meta?.lockedVisible) return;
    setNavDraft(prev => ({
      ...prev,
      items: prev.items.map(it => it.id === id ? { ...it, [field]: !it[field] } : it),
    }));
  };

  const handleSaveNavigation = async () => {
    const res = await updateSetting('navigation_config', navDraft);
    if (res.success) {
      showToast('Menú superior actualizado en todos los dispositivos');
    } else {
      showToast('Error guardando menú: ' + res.error, 'error');
    }
  };

  const handleResetNavigation = async () => {
    const res = await resetSetting('navigation_config');
    if (res.success) showToast('Menú restaurado al orden por defecto');
    else showToast('Error al restaurar menú', 'error');
  };

  // ── Handlers: Escandallos y Rentabilidad ─────────────────────────
  const handleAddTimePreset = () => {
    const val = Math.round(Number(newTimePreset));
    if (!Number.isFinite(val) || val < 1 || val > 600) {
      showToast('Introduce minutos entre 1 y 600', 'error');
      return;
    }
    setCostingDraft(prev => ({
      ...prev,
      timePresets: Array.from(new Set([...(prev.timePresets || []), val])).sort((a, b) => a - b),
    }));
    setNewTimePreset('');
  };

  const handleRemoveTimePreset = (val) => {
    setCostingDraft(prev => {
      const next = (prev.timePresets || []).filter(v => v !== val);
      return next.length > 0 ? { ...prev, timePresets: next } : prev;
    });
  };

  const handleAddWeightPreset = () => {
    const val = Math.round(Number(newWeightPreset));
    if (!Number.isFinite(val) || val < 10 || val > 5000) {
      showToast('Introduce gramos entre 10 y 5000', 'error');
      return;
    }
    setCostingDraft(prev => ({
      ...prev,
      servingWeightPresets: Array.from(new Set([...(prev.servingWeightPresets || []), val])).sort((a, b) => a - b),
    }));
    setNewWeightPreset('');
  };

  const handleRemoveWeightPreset = (val) => {
    setCostingDraft(prev => {
      const next = (prev.servingWeightPresets || []).filter(v => v !== val);
      return next.length > 0 ? { ...prev, servingWeightPresets: next } : prev;
    });
  };

  const handleSaveCosting = async (e) => {
    e.preventDefault();
    const res = await updateSetting('costing_config', costingDraft);
    if (res.success) showToast('Parámetros de escandallos guardados y activos');
    else showToast('Error al guardar escandallos: ' + res.error, 'error');
  };

  // ── Handlers: Negocio, TPV y Carta ───────────────────────────────
  const handleSaveBusiness = async (e) => {
    e.preventDefault();
    const nifCheck = validateSpanishTaxId(businessDraft.issuerNif, { allowEmpty: true });
    if (!nifCheck.valid) {
      setIssuerNifError(nifCheck.error || 'NIF/CIF del emisor no válido');
      showToast(nifCheck.error || 'NIF/CIF del emisor no válido', 'error');
      return;
    }
    setIssuerNifError('');
    const nextBusiness = {
      ...businessDraft,
      issuerNif: nifCheck.normalized,
    };
    const res = await updateSetting('business_config', nextBusiness);
    if (res.success) {
      // Auditar cambio en configuración fiscal en fiscal_event_log (RD 1007/2023)
      supabase.rpc('log_fiscal_event', {
        p_event_type: 'fiscal_config_change',
        p_details: {
          issuerNif: nextBusiness.issuerNif || null,
          issuerLegalName: nextBusiness.issuerLegalName || null,
          issuerTradeName: nextBusiness.issuerTradeName || null,
          verifactuMode: nextBusiness.verifactuMode || 'prepared',
          tpvTaxRatePct: Number(nextBusiness.tpvTaxRatePct || 10),
        },
        p_staff_id: activeStaff?.id || null,
        p_staff_name: activeStaff?.name || null,
      }).catch(() => {});
      showToast('Datos del negocio, fiscalidad y carta guardados');
    } else {
      showToast('Error al guardar negocio: ' + res.error, 'error');
    }
  };

  const handleSaveExternalCatalogs = async (e) => {
    e.preventDefault();
    const res = await updateSetting('external_catalogs_config', externalCatalogsDraft);
    if (res.success) showToast('Catálogos externos de proveedores guardados');
    else showToast('Error guardando catálogos externos: ' + res.error, 'error');
  };

  const handleResetTicketCounter = async () => {
    try {
      const { error } = await supabase
        .from('pos_config')
        .update({ value: { last_number: 0 }, updated_at: new Date().toISOString() })
        .eq('key', 'ticket_sequence');
      if (error) throw error;
      setTicketNumber(0);
      showToast('Contador reiniciado: el próximo ticket será el #0001');
    } catch (err) {
      showToast('Error reiniciando contador: ' + err.message, 'error');
    } finally {
      setConfirmResetTicket(false);
    }
  };

  // ── Handlers: Inventario, Proveedores y UX ───────────────────────
  const handleSaveOpsUx = async (e) => {
    e.preventDefault();
    const res = await updateSetting('operations_ux_config', opsDraft);
    if (res.success) {
      // Sincronizar umbral de alerta de subida de precios hacia business_config.priceSurgeThresholdPct
      const nextThreshold = Number(opsDraft.priceIncreaseAlertPct || 5);
      if (Number.isFinite(nextThreshold) && nextThreshold > 0) {
        updateSetting('business_config', {
          ...businessConfig,
          priceSurgeThresholdPct: nextThreshold,
        });
      }
      // Si el usuario fijó una vista concreta, limpiamos el override local para que aplique de inmediato
      if (opsDraft.defaultListView === 'grid' || opsDraft.defaultListView === 'list') {
        try {
          localStorage.setItem('bachan_preparations_view_mode', opsDraft.defaultListView);
        } catch {
          // ignore
        }
      }
      showToast('Reglas de inventario, proveedores y UX guardadas');
    } else {
      showToast('Error al guardar preferencias: ' + res.error, 'error');
    }
  };

  const handleMrpOverrideChange = (scopeKey, entityId, field, value) => {
    setMrpDraft(prev => {
      const currentScope = { ...(prev?.[scopeKey] || {}) };
      const currentEntry = { ...(currentScope[entityId] || {}) };
      if (value === '' || value === null || value === undefined) {
        delete currentEntry[field];
      } else {
        currentEntry[field] = value;
      }
      if (currentEntry.minDays === undefined && currentEntry.maxDays === undefined) {
        delete currentScope[entityId];
      } else {
        currentScope[entityId] = currentEntry;
      }
      return { ...prev, [scopeKey]: currentScope };
    });
  };

  const handleSaveMrpConfig = async (e) => {
    e.preventDefault();
    const res = await updateSetting('mrp_stock_config', mrpDraft);
    if (res.success) showToast('Reglas de cobertura MRP y redondeo guardadas');
    else showToast('Error al guardar reglas MRP: ' + res.error, 'error');
  };

  const handleArchiveTestTickets = async () => {
    setArchivingTests(true);
    try {
      const { data, error } = await supabase.rpc('archive_test_orders');
      if (error) throw error;
      const cnt = Number(data?.archived_count || 0);
      showToast(
        cnt > 0
          ? `Se archivaron ${cnt} ticket(s) de prueba sin alterar el inventario.`
          : 'El historial ya está limpio: no se encontraron tickets de prueba.'
      );
    } catch (err) {
      showToast('Error al limpiar tickets de prueba: ' + err.message, 'error');
    } finally {
      setArchivingTests(false);
      setConfirmArchiveTests(false);
    }
  };

  // ── Handlers: Salud y Sync Google Sheets ─────────────────────────
  const handleTriggerSheetsSync = async (mode) => {
    setSheetsActionMode(mode);
    try {
      const { data, error } = await supabase.rpc('trigger_manual_sheets_sync', { p_mode: mode });
      if (error) throw error;
      if (data && data.ok === false) {
        showToast(data.error || 'No se pudo lanzar la sincronización', 'error');
      } else {
        const msg =
          mode === 'retry_failed'
            ? `Reencolados ${data?.requeued || 0} evento(s) y sincronización lanzada`
            : mode === 'full_sync'
              ? 'Resincronización completa lanzada en segundo plano'
              : mode === 'provider_kpis_sync'
                ? 'Sincronización de KPIs de Proveedores lanzada'
                : 'Procesamiento inmediato de cola Outbox lanzado';
        showToast(msg);
        setTimeout(() => fetchSheetsHealth(), 1800);
      }
    } catch (err) {
      showToast('Error al disparar sync: ' + err.message, 'error');
    } finally {
      setSheetsActionMode(null);
      setConfirmFullSync(false);
    }
  };

  // ── Handlers: Categorías (Existentes) ────────────────────────────
  const currentCatTab = CATEGORY_TABS.find(t => t.id === activeCatTab);

  const getCategoryItems = () => {
    if (activeCatTab === 'menu') return menuCategories || [];
    if (activeCatTab === 'cats') return categories || [];
    if (activeCatTab === 'subs') {
      const subs = subcategories || [];
      return subs.filter(s => !selectedParentId || s.category_id === selectedParentId);
    }
    return prepCategories || [];
  };

  const canReorderCatTab =
    activeCatTab === 'menu' ||
    activeCatTab === 'cats' ||
    activeCatTab === 'preps' ||
    (activeCatTab === 'subs' && !!selectedParentId);

  const handleAddCategory = async (e) => {
    e.preventDefault();
    const trimmed = newItemName.trim();
    if (!trimmed) return;
    if (activeCatTab === 'subs' && !selectedParentId) {
      showToast('Selecciona primero una categoría padre', 'error');
      return;
    }

    setIsActionLoading(true);
    let result;
    if (activeCatTab === 'menu') {
      result = await addMenuCategory(trimmed);
    } else {
      const payload = activeCatTab === 'subs'
        ? { name: trimmed, category_id: selectedParentId }
        : activeCatTab === 'preps' ? { Name: trimmed } : { name: trimmed };
      result = await addItem(currentCatTab.table, payload);
    }

    if (result && result.success) {
      setNewItemName('');
      showToast('Categoría añadida');
    }
    setIsActionLoading(false);
  };

  const handleUpdateCategory = async (id) => {
    const trimmed = editValue.trim();
    if (!trimmed) return setEditingId(null);
    setIsActionLoading(true);
    if (activeCatTab === 'menu') {
      const result = await updateMenuCategory(id, { name: trimmed });
      if (result.success) setEditingId(null);
    } else {
      const fieldName = activeCatTab === 'preps' ? 'Name' : 'name';
      const result = await updateItem(currentCatTab.table, id, { [fieldName]: trimmed });
      if (result.success) setEditingId(null);
    }
    setIsActionLoading(false);
  };

  const handleDeleteCategory = async () => {
    if (!confirmDelete) return;
    setIsActionLoading(true);
    if (confirmDelete.table === 'menu_categories') {
      await deleteMenuCategory(confirmDelete.id);
    } else {
      await deleteItem(confirmDelete.table, confirmDelete.id);
    }
    setConfirmDelete(null);
    setIsActionLoading(false);
    showToast('Categoría eliminada');
  };

  const handleMoveCategory = async (index, direction) => {
    if (!canReorderCatTab) return;
    const list = [...getCategoryItems()];
    const newIndex = index + direction;
    if (newIndex < 0 || newIndex >= list.length) return;
    const [moved] = list.splice(index, 1);
    list.splice(newIndex, 0, moved);

    if (activeCatTab === 'menu') {
      await reorderMenuCategories(list);
    } else {
      await reorderItems(currentCatTab.table, list);
    }
  };

  // Previews calculados en tiempo real
  const previewLaborPerMin = (Number(costingDraft.laborCostPerHour || 0) / 60).toFixed(3);
  const previewTargetMargin = Number(costingDraft.targetMarginPct || 70);
  const previewCostDivisor = Math.max(1 - previewTargetMargin / 100, 0.05);
  const previewExamplePvp = (3 / previewCostDivisor).toFixed(2);

  const previewDesktopNav = useMemo(
    () => (navDraft.items || []).filter(i => i.visibleDesktop).map(i => NAV_CATALOG_MAP[i.id]).filter(Boolean),
    [navDraft.items]
  );

  const currentCatItems = getCategoryItems();
  const sheetsUrl = sheetsHealth?.spreadsheet_id
    ? `https://docs.google.com/spreadsheets/d/${sheetsHealth.spreadsheet_id}/edit`
    : 'https://docs.google.com/spreadsheets/d/1-P9oLFL0a0I12yaMKeq4sY7uOzj49p8F7BWyKBXbITM/edit';

  return (
    <div className="page-container catalog-settings-page fade-in">
      {toast && <SettingsToast {...toast} onClose={closeToast} />}

      <div className="page-header settings-control-header">
        <div>
          <button type="button" onClick={() => navigate(-1)} className="settings-back-btn">
            <ArrowLeft size={16} /> {t('common.back')}
          </button>
          <h1 className="page-title">{t('settings.title')}</h1>
          <p className="page-subtitle">
            {isJa
              ? 'POS・キッチンiPad・管理PC間でリアルタイム同期される店舗全体設定'
              : 'Configuración global sincronizada en tiempo real entre TPV, iPad de cocina y ordenador'}
          </p>
        </div>
        <div className="settings-version-pill">
          <Sparkles size={14} />
          <span>BaChan ERP v{pkg.version}</span>
        </div>
      </div>

      {/* Pestañas principales del Centro de Control */}
      <div className="settings-main-tabs-wrapper">
        <div className="settings-main-tabs" role="tablist">
          {MAIN_SECTIONS.map(sec => {
            const Icon = sec.icon;
            const active = activeSection === sec.id;
            const secLabelMap = {
              users_roles: t('settings.tabUsers'),
              navigation: t('settings.tabNavigation'),
              categories: t('settings.tabCategories'),
              costing: t('settings.tabCosting'),
              business: t('settings.tabBusiness'),
              operations_ux: t('settings.tabInventory'),
              sheets: t('settings.tabSheets'),
            };
            const secLabel = secLabelMap[sec.id] || sec.label;
            return (
              <button
                key={sec.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`settings-main-tab ${active ? 'active' : ''}`}
                onClick={() => setActiveSection(sec.id)}
              >
                <Icon size={16} />
                <span>{secLabel}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* ═════════════════════════════════════════════════════════════
          SECCIÓN 1: MENÚ Y NAVEGACIÓN (PC / MÓVIL / INICIO)
          ═════════════════════════════════════════════════════════════ */}
      {activeSection === 'navigation' && (
        <div className="settings-panel-stack">
          <div className="settings-card">
            <div className="settings-card-head">
              <div>
                <h2>Orden y Visibilidad del Menú Superior</h2>
                <p>
                  Reordena las secciones y elige de forma independiente qué se muestra en la barra de PC/Tablet y en la barra inferior/superior de Móvil.
                </p>
              </div>
              <button
                type="button"
                className="settings-btn-secondary"
                onClick={handleResetNavigation}
                disabled={savingKey === 'navigation_config'}
              >
                <RotateCcw size={15} />
                <span>Restaurar</span>
              </button>
            </div>

            {/* Vista previa en vivo de la cabecera */}
            <div className="nav-live-preview">
              <span className="nav-live-preview-label">Vista previa cabecera (PC / Tablet)</span>
              <div className="nav-live-preview-bar">
                <span className="nav-live-brand">🍱 {businessConfig?.brandName || 'BaChan'}</span>
                <div className="nav-live-links">
                  {previewDesktopNav.map(item => (
                    <span key={item.id} className="nav-live-link">{item.label}</span>
                  ))}
                </div>
              </div>
            </div>

            {/* Lista ordenable */}
            <div className="nav-config-list">
              {(navDraft.items || []).map((entry, idx) => {
                const meta = NAV_CATALOG_MAP[entry.id];
                if (!meta) return null;
                const IconComp = NAV_ICONS[meta.iconName] || LayoutGrid;
                const isLocked = Boolean(meta.lockedVisible);

                return (
                  <div key={entry.id} className={`nav-config-row ${isLocked ? 'is-locked' : ''}`}>
                    <div className="nav-config-main">
                      <span className="nav-order-num">#{idx + 1}</span>
                      <span className="nav-config-icon">
                        <IconComp size={18} />
                      </span>
                      <div className="nav-config-text">
                        <strong>{meta.label}</strong>
                        <span>{meta.homeDesc}</span>
                      </div>
                    </div>

                    <div className="nav-config-controls">
                      {isLocked ? (
                        <span className="nav-locked-badge" title="Ajustes permanece siempre visible para evitar bloqueos">
                          <Lock size={13} />
                          <span>Siempre visible</span>
                        </span>
                      ) : (
                        <div className="nav-vis-switches">
                          <button
                            type="button"
                            className={`nav-vis-pill ${entry.visibleDesktop ? 'is-on' : 'is-off'}`}
                            onClick={() => handleToggleNavVis(entry.id, 'visibleDesktop')}
                            aria-pressed={entry.visibleDesktop}
                          >
                            <Monitor size={13} />
                            <span>PC: {entry.visibleDesktop ? 'ON' : 'OFF'}</span>
                          </button>
                          <button
                            type="button"
                            className={`nav-vis-pill ${entry.visibleMobile ? 'is-on' : 'is-off'}`}
                            onClick={() => handleToggleNavVis(entry.id, 'visibleMobile')}
                            aria-pressed={entry.visibleMobile}
                          >
                            <Smartphone size={13} />
                            <span>Móvil: {entry.visibleMobile ? 'ON' : 'OFF'}</span>
                          </button>
                        </div>
                      )}

                      <div className="category-order-controls">
                        <button
                          type="button"
                          onClick={() => handleMoveNavItem(idx, -1)}
                          disabled={idx === 0}
                          className="btn-order-arrow"
                          title="Subir sección"
                        >
                          <ChevronUp size={16} />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMoveNavItem(idx, 1)}
                          disabled={idx === navDraft.items.length - 1}
                          className="btn-order-arrow"
                          title="Bajar sección"
                        >
                          <ChevronDown size={16} />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Toggle sincronizar orden con Inicio */}
            <div className="settings-toggle-row">
              <div>
                <strong>Replicar este orden en las tarjetas de Inicio (Home)</strong>
                <p>Cuando está activo, el mosaico de acceso rápido de Inicio sigue exactamente el mismo orden superior.</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={navDraft.syncHomeOrder}
                className={`settings-switch ${navDraft.syncHomeOrder ? 'is-on' : ''}`}
                onClick={() => setNavDraft(prev => ({ ...prev, syncHomeOrder: !prev.syncHomeOrder }))}
              >
                <span className="settings-switch-thumb" />
              </button>
            </div>

            <div className="settings-card-footer">
              <button
                type="button"
                className="settings-btn-primary"
                onClick={handleSaveNavigation}
                disabled={savingKey === 'navigation_config'}
              >
                {savingKey === 'navigation_config' ? <Loader2 size={16} className="settings-spin" /> : <Save size={16} />}
                <span>Guardar Menú en Todos los Dispositivos</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ═════════════════════════════════════════════════════════════
          SECCIÓN 2: CATEGORÍAS Y CATÁLOGO (EXISTENTE 100% INTACTA)
          ═════════════════════════════════════════════════════════════ */}
      {activeSection === 'categories' && (
        <div className="settings-panel-stack">
          {catError ? (
            <div className="settings-card">Error cargando categorías: {catError}</div>
          ) : (
            <div className="settings-card">
              <div className="settings-card-head">
                <div>
                  <h2>Gestión de Categorías del Catálogo y TPV</h2>
                  <p>Crea, renombra, elimina y ordena las categorías que alimentan TPV, Insumos y Elaboraciones.</p>
                </div>
              </div>

              <div className="category-tabs-wrapper">
                <div className="category-tabs">
                  {CATEGORY_TABS.map(tab => {
                    const Icon = tab.icon;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        className={`category-tab ${activeCatTab === tab.id ? 'active' : ''}`}
                        onClick={() => { setActiveCatTab(tab.id); setEditingId(null); }}
                      >
                        <Icon size={15} />
                        <span>{tab.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {activeCatTab === 'subs' && (
                <div className="settings-field settings-subfilter">
                  <label>Filtrar por Categoría Padre</label>
                  <select
                    className="settings-input"
                    value={selectedParentId}
                    onChange={e => setSelectedParentId(e.target.value)}
                  >
                    <option value="">Todas las categorías</option>
                    {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
              )}

              <form onSubmit={handleAddCategory} className="settings-add-cat-form">
                <input
                  className="settings-input"
                  placeholder={`Nueva ${activeCatTab === 'subs' ? 'subcategoría' : 'categoría'}...`}
                  value={newItemName}
                  onChange={e => setNewItemName(e.target.value)}
                  disabled={isActionLoading}
                />
                <button
                  className="settings-btn-primary"
                  type="submit"
                  disabled={isActionLoading || !newItemName.trim()}
                >
                  {isActionLoading ? <Loader2 className="settings-spin" size={18} /> : <Plus size={18} />}
                  <span>Añadir</span>
                </button>
              </form>

              {(catLoading || (activeCatTab === 'menu' && menuLoading && currentCatItems.length === 0)) ? (
                <div className="settings-center-loader">
                  <Loader2 className="settings-spin" size={34} />
                </div>
              ) : (
                <div className="settings-list">
                  {currentCatItems.map((item, idx) => {
                    const isTpvHidden = activeCatTab === 'menu' && tpvHiddenSet.has(String(item.id));
                    return (
                    <React.Fragment key={item.id || idx}>
                    <div
                      className="settings-item"
                      style={isTpvHidden ? { opacity: 0.65, background: '#f8fafc', borderColor: '#cbd5e1' } : undefined}
                    >
                      {editingId === item.id ? (
                        <div className="settings-inline-edit">
                          <input
                            autoFocus
                            className="settings-input"
                            value={editValue}
                            onChange={e => setEditValue(e.target.value)}
                            onKeyDown={e => e.key === 'Enter' && handleUpdateCategory(item.id)}
                          />
                          <button type="button" onClick={() => handleUpdateCategory(item.id)} className="settings-action-btn check" title="Guardar">
                            <Check size={18} />
                          </button>
                          <button type="button" onClick={() => setEditingId(null)} className="settings-action-btn cancel" title="Cancelar">
                            <X size={18} />
                          </button>
                        </div>
                      ) : (
                        <>
                          <div className="settings-item-info">
                            <span className="settings-item-name">{item.name || item.Name}</span>
                            {activeCatTab === 'subs' && !selectedParentId && (
                              <span className="settings-item-parent">
                                · {categories.find(c => c.id === item.category_id)?.name || '...'}
                              </span>
                            )}
                            {canReorderCatTab && (
                              <span className="settings-order-badge">ORDEN: {idx + 1}</span>
                            )}
                            {isTpvHidden && (
                              <span
                                style={{
                                  marginLeft: '6px',
                                  padding: '2px 8px',
                                  borderRadius: '999px',
                                  fontSize: '0.7rem',
                                  fontWeight: 800,
                                  background: '#fee2e2',
                                  color: '#991b1b',
                                  border: '1px solid #fecaca',
                                }}
                              >
                                Oculta en TPV
                              </span>
                            )}
                          </div>
                          <div className="settings-item-actions">
                            {activeCatTab === 'menu' && (
                              <>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const nextHas = !item.has_subcategories;
                                    const res = await updateMenuCategory(item.id, { has_subcategories: nextHas });
                                    if (res?.success) {
                                      showToast(
                                        nextHas
                                          ? `Subcategorías activadas en "${item.name}"`
                                          : `Subcategorías desactivadas en "${item.name}"`
                                      );
                                    } else {
                                      showToast(res?.error || 'Error actualizando categoría', 'error');
                                    }
                                  }}
                                  title="Activar subcategorías en TPV"
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '5px',
                                    padding: '5px 10px',
                                    borderRadius: '999px',
                                    border: `1.5px solid ${item.has_subcategories ? '#7dd3fc' : '#cbd5e1'}`,
                                    background: item.has_subcategories ? '#e0f2fe' : '#f8fafc',
                                    color: item.has_subcategories ? '#0369a1' : '#475569',
                                    fontSize: '0.73rem',
                                    fontWeight: 800,
                                    cursor: 'pointer',
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  <Tag size={13} />
                                  <span>{item.has_subcategories ? 'Subcategorías: ON' : 'Activar subcategorías'}</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={savingKey === 'tpv_hidden_categories'}
                                  onClick={() => handleToggleTpvCategoryVisibility(item)}
                                  title={isTpvHidden ? 'Mostrar categoría en TPV' : 'Ocultar categoría en TPV'}
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '5px',
                                    padding: '5px 10px',
                                    borderRadius: '999px',
                                    border: `1.5px solid ${isTpvHidden ? '#cbd5e1' : '#86efac'}`,
                                    background: isTpvHidden ? '#f1f5f9' : '#ecfdf5',
                                    color: isTpvHidden ? '#475569' : '#047857',
                                    fontSize: '0.73rem',
                                    fontWeight: 800,
                                    cursor: 'pointer',
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  {isTpvHidden ? <EyeOff size={14} /> : <Eye size={14} />}
                                  <span>{isTpvHidden ? 'Oculta en TPV' : 'Visible en TPV'}</span>
                                </button>
                              </>
                            )}
                            {canReorderCatTab && (
                              <div className="category-order-controls">
                                <button
                                  type="button"
                                  onClick={() => handleMoveCategory(idx, -1)}
                                  disabled={idx === 0}
                                  className="btn-order-arrow"
                                  title="Mover arriba"
                                >
                                  <ChevronUp size={16} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleMoveCategory(idx, 1)}
                                  disabled={idx === currentCatItems.length - 1}
                                  className="btn-order-arrow"
                                  title="Mover abajo"
                                >
                                  <ChevronDown size={16} />
                                </button>
                              </div>
                            )}
                            <button
                              type="button"
                              onClick={() => { setEditingId(item.id); setEditValue(item.name || item.Name); }}
                              className="settings-action-btn edit"
                              title="Editar nombre"
                            >
                              <Edit2 size={16} />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDelete({ id: item.id, table: currentCatTab.table, name: item.name || item.Name })}
                              className="settings-action-btn delete"
                              title="Eliminar"
                            >
                              <Trash2 size={16} />
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                    {activeCatTab === 'menu' && item.has_subcategories && (() => {
                      const catSubs = (menuSubcategories || [])
                        .filter((s) => String(s.menu_category_id) === String(item.id))
                        .sort((a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0));
                      const draftVal = newMenuSubName[item.id] || '';
                      return (
                        <div
                          key={`${item.id}-subs`}
                          style={{
                            margin: '-4px 0 8px 18px',
                            padding: '10px 12px',
                            borderRadius: '12px',
                            background: '#f8fafc',
                            border: '1px solid #cbd5e1',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '8px',
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                            <span style={{ fontSize: '0.75rem', fontWeight: 800, color: '#0369a1' }}>
                              Subcategorías de {item.name} ({catSubs.length})
                              {item.linked_category_id ? ' · Sincronizado con Insumos' : ''}
                            </span>
                            <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                              <input
                                type="text"
                                className="settings-input"
                                placeholder="Nueva subcategoría..."
                                value={draftVal}
                                onChange={(e) =>
                                  setNewMenuSubName((prev) => ({ ...prev, [item.id]: e.target.value }))
                                }
                                style={{ padding: '4px 9px', fontSize: '0.76rem', width: '170px' }}
                              />
                              <button
                                type="button"
                                className="settings-btn-primary"
                                style={{ padding: '5px 10px', fontSize: '0.74rem' }}
                                onClick={async () => {
                                  const res = await addMenuSubcategory(item, draftVal);
                                  if (res.success) {
                                    setNewMenuSubName((prev) => ({ ...prev, [item.id]: '' }));
                                    showToast(`Subcategoría "${draftVal.trim()}" añadida`);
                                  } else {
                                    showToast(res.error || 'Error añadiendo subcategoría', 'error');
                                  }
                                }}
                              >
                                <Plus size={13} /> Añadir
                              </button>
                            </div>
                          </div>

                          {catSubs.length === 0 ? (
                            <div style={{ fontSize: '0.74rem', color: '#64748b' }}>Aún no hay subcategorías creadas.</div>
                          ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                              {catSubs.map((sub, sIdx) => (
                                <div
                                  key={sub.id}
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    gap: '8px',
                                    padding: '5px 8px',
                                    borderRadius: '8px',
                                    background: '#fff',
                                    border: '1px solid #e2e8f0',
                                    opacity: sub.is_active ? 1 : 0.6,
                                  }}
                                >
                                  {editingMenuSubId === sub.id ? (
                                    <div style={{ display: 'flex', gap: '6px', flex: 1, alignItems: 'center' }}>
                                      <input
                                        type="text"
                                        className="settings-input"
                                        value={editingMenuSubVal}
                                        onChange={(e) => setEditingMenuSubVal(e.target.value)}
                                        style={{ padding: '3px 8px', fontSize: '0.76rem', flex: 1 }}
                                        autoFocus
                                      />
                                      <button
                                        type="button"
                                        className="settings-action-btn edit"
                                        onClick={async () => {
                                          const r = await updateMenuSubcategory(sub.id, { name: editingMenuSubVal.trim() });
                                          if (r.success) showToast('Subcategoría actualizada');
                                          setEditingMenuSubId(null);
                                        }}
                                      >
                                        <Check size={14} />
                                      </button>
                                      <button
                                        type="button"
                                        className="settings-action-btn"
                                        onClick={() => setEditingMenuSubId(null)}
                                      >
                                        <X size={14} />
                                      </button>
                                    </div>
                                  ) : (
                                    <>
                                      <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#0f172a' }}>
                                        {sIdx + 1}. {sub.name}
                                        {!sub.is_active && (
                                          <span style={{ marginLeft: '6px', fontSize: '0.68rem', color: '#991b1b' }}>(Oculta)</span>
                                        )}
                                      </span>
                                      <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                        <button
                                          type="button"
                                          disabled={sIdx === 0}
                                          className="btn-order-arrow"
                                          onClick={() => {
                                            const ids = catSubs.map((x) => x.id);
                                            [ids[sIdx - 1], ids[sIdx]] = [ids[sIdx], ids[sIdx - 1]];
                                            reorderMenuSubcategories(item.id, ids);
                                          }}
                                        >
                                          <ChevronUp size={14} />
                                        </button>
                                        <button
                                          type="button"
                                          disabled={sIdx === catSubs.length - 1}
                                          className="btn-order-arrow"
                                          onClick={() => {
                                            const ids = catSubs.map((x) => x.id);
                                            [ids[sIdx + 1], ids[sIdx]] = [ids[sIdx], ids[sIdx + 1]];
                                            reorderMenuSubcategories(item.id, ids);
                                          }}
                                        >
                                          <ChevronDown size={14} />
                                        </button>
                                        <button
                                          type="button"
                                          className="settings-action-btn"
                                          title={sub.is_active ? 'Ocultar en TPV' : 'Mostrar en TPV'}
                                          onClick={() => updateMenuSubcategory(sub.id, { is_active: !sub.is_active })}
                                        >
                                          {sub.is_active ? <Eye size={14} /> : <EyeOff size={14} />}
                                        </button>
                                        <button
                                          type="button"
                                          className="settings-action-btn edit"
                                          onClick={() => {
                                            setEditingMenuSubId(sub.id);
                                            setEditingMenuSubVal(sub.name);
                                          }}
                                        >
                                          <Edit2 size={13} />
                                        </button>
                                        <button
                                          type="button"
                                          className="settings-action-btn delete"
                                          onClick={() => deleteMenuSubcategory(sub.id)}
                                        >
                                          <Trash2 size={13} />
                                        </button>
                                      </div>
                                    </>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })()}
                    </React.Fragment>
                    );
                  })}
                  {currentCatItems.length === 0 && (
                    <div className="settings-empty-note">No hay registros en esta categoría.</div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ═════════════════════════════════════════════════════════════
          SECCIÓN 3: ESCANDALLOS Y RENTABILIDAD
          ═════════════════════════════════════════════════════════════ */}
      {activeSection === 'costing' && (
        <form className="settings-panel-stack" onSubmit={handleSaveCosting}>
          <div className="settings-card">
            <div className="settings-card-head">
              <div>
                <h2>Escandallos, Mano de Obra y Rentabilidad</h2>
                <p>
                  Estos parámetros alimentan en tiempo real el cálculo de Factor Tiempo, PVP Recomendado y semáforo de margen en Bento&amp;Teishoku y Elaboraciones.
                </p>
              </div>
              <button
                type="button"
                className="settings-btn-secondary"
                onClick={async () => {
                  const res = await resetSetting('costing_config');
                  if (res.success) showToast('Escandallos restaurados a valores base (6 €/h, 70%)');
                }}
              >
                <RotateCcw size={15} />
                <span>Restaurar</span>
              </button>
            </div>

            <div className="settings-form-grid">
              <div className="settings-field">
                <label>Coste Hora de Cocina ({businessConfig?.currencySymbol || '€'}/h)</label>
                <input
                  type="number"
                  step="0.10"
                  min="0"
                  max="500"
                  className="settings-input"
                  value={costingDraft.laborCostPerHour}
                  onChange={e => setCostingDraft({ ...costingDraft, laborCostPerHour: e.target.value })}
                />
                <span className="settings-field-help">
                  Equivale a <strong>{previewLaborPerMin} {businessConfig?.currencySymbol || '€'}/min</strong> en el Factor Tiempo de BentoMaker.
                </span>
              </div>

              <div className="settings-field">
                <label>Margen Objetivo por Defecto (%)</label>
                <input
                  type="number"
                  step="1"
                  min="10"
                  max="95"
                  className="settings-input"
                  value={costingDraft.targetMarginPct}
                  onChange={e => setCostingDraft({ ...costingDraft, targetMarginPct: e.target.value })}
                />
                <span className="settings-field-help">
                  Ej.: con 3,00 € de coste total → PVP recomendado <strong>{previewExamplePvp} {businessConfig?.currencySymbol || '€'}</strong> (semáforo verde ≥ {previewTargetMargin}%).
                </span>
              </div>

              <div className="settings-field">
                <label>Tiempo de Elaboración Inicial (min)</label>
                <input
                  type="number"
                  step="1"
                  min="1"
                  max="600"
                  className="settings-input"
                  value={costingDraft.defaultPrepTimeMin}
                  onChange={e => setCostingDraft({ ...costingDraft, defaultPrepTimeMin: e.target.value })}
                />
                <span className="settings-field-help">Valor inicial en BentoMaker si el plato no tiene tiempo guardado.</span>
              </div>

              <div className="settings-field">
                <label>Alerta de Coste Excesivo ({businessConfig?.currencySymbol || '€'})</label>
                <input
                  type="number"
                  step="50"
                  min="10"
                  max="100000"
                  className="settings-input"
                  value={costingDraft.highCostWarningEur}
                  onChange={e => setCostingDraft({ ...costingDraft, highCostWarningEur: e.target.value })}
                />
                <span className="settings-field-help">Aviso preventivo en Elaboraciones si el coste supera este importe.</span>
              </div>
            </div>

            {/* Chips: Tramos rápidos de tiempo */}
            <div className="settings-chips-block">
              <label>Tramos rápidos de tiempo (minutos)</label>
              <div className="settings-chips-list">
                {(costingDraft.timePresets || []).map(mins => (
                  <span key={mins} className="settings-chip">
                    <Clock size={12} />
                    <span>{mins} min</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveTimePreset(mins)}
                      aria-label={`Quitar ${mins} min`}
                    >
                      <X size={12} />
                    </button>
                  </span>
                ))}
              </div>
              <div className="settings-chip-adder">
                <input
                  type="number"
                  min="1"
                  max="600"
                  className="settings-input"
                  placeholder="Añadir minutos (ej. 90)"
                  value={newTimePreset}
                  onChange={e => setNewTimePreset(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddTimePreset();
                    }
                  }}
                />
                <button type="button" className="settings-btn-secondary" onClick={handleAddTimePreset}>
                  <Plus size={15} /> Añadir tramo
                </button>
              </div>
            </div>

            {/* Chips: Presets de gramaje por ración */}
            <div className="settings-chips-block">
              <label>Presets rápidos de gramaje por ración en Carta (gramos)</label>
              <div className="settings-chips-list">
                {(costingDraft.servingWeightPresets || []).map(g => (
                  <span key={g} className="settings-chip is-sky">
                    <span>{g} g</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveWeightPreset(g)}
                      aria-label={`Quitar ${g} g`}
                    >
                      <X size={12} />
                    </button>
                  </span>
                ))}
              </div>
              <div className="settings-chip-adder">
                <input
                  type="number"
                  min="10"
                  max="5000"
                  step="5"
                  className="settings-input"
                  placeholder="Añadir gramos (ej. 250)"
                  value={newWeightPreset}
                  onChange={e => setNewWeightPreset(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddWeightPreset();
                    }
                  }}
                />
                <button type="button" className="settings-btn-secondary" onClick={handleAddWeightPreset}>
                  <Plus size={15} /> Añadir gramaje
                </button>
              </div>
            </div>

            <div className="settings-card-footer">
              <button type="submit" className="settings-btn-primary" disabled={savingKey === 'costing_config'}>
                {savingKey === 'costing_config' ? <Loader2 size={16} className="settings-spin" /> : <Save size={16} />}
                <span>Guardar Parámetros de Escandallos</span>
              </button>
            </div>
          </div>
        </form>
      )}

      {/* ═════════════════════════════════════════════════════════════
          SECCIÓN 4: NEGOCIO, TPV Y CARTA PÚBLICA
          ═════════════════════════════════════════════════════════════ */}
      {activeSection === 'business' && (
        <form className="settings-panel-stack" onSubmit={handleSaveBusiness}>
          <div className="settings-card">
            <div className="settings-card-head">
              <div>
                <h2>Identidad del Negocio, TPV y Carta Pública</h2>
                <p>Controla los datos de marca, fiscalidad de caja (IVA) y reglas de presentación de la carta digital.</p>
              </div>
              <button
                type="button"
                className="settings-btn-secondary"
                onClick={async () => {
                  const res = await resetSetting('business_config');
                  if (res.success) showToast('Configuración de negocio restaurada');
                }}
              >
                <RotateCcw size={15} />
                <span>Restaurar</span>
              </button>
            </div>

            <div className="settings-form-grid">
              <div className="settings-field">
                <label>Nombre Comercial</label>
                <input
                  className="settings-input"
                  value={businessDraft.brandName}
                  onChange={e => setBusinessDraft({ ...businessDraft, brandName: e.target.value })}
                  placeholder="BaChan"
                />
              </div>

              <div className="settings-field">
                <label>Subtítulo / Eslogan (Carta Pública)</label>
                <input
                  className="settings-input"
                  value={businessDraft.brandSubtitle}
                  onChange={e => setBusinessDraft({ ...businessDraft, brandSubtitle: e.target.value })}
                  placeholder="TRADICIÓN PRIVADA"
                />
              </div>

              <div className="settings-field">
                <label>Moneda</label>
                <input
                  className="settings-input"
                  maxLength={4}
                  value={businessDraft.currencySymbol}
                  onChange={e => setBusinessDraft({ ...businessDraft, currencySymbol: e.target.value })}
                  placeholder="€"
                />
              </div>

              <div className="settings-field">
                <label>% IVA Aplicado en TPV</label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  max="50"
                  className="settings-input"
                  value={businessDraft.tpvTaxRatePct}
                  onChange={e => setBusinessDraft({ ...businessDraft, tpvTaxRatePct: e.target.value })}
                />
                <span className="settings-field-help">Se usa para calcular el desglose de impuestos (`tax_amount`) en cada venta del TPV.</span>
              </div>

              <div className="settings-field">
                <label>Umbral de alerta por subida de coste (%)</label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  max="100"
                  className="settings-input"
                  value={businessDraft.priceSurgeThresholdPct ?? 5}
                  onChange={e => setBusinessDraft({ ...businessDraft, priceSurgeThresholdPct: e.target.value })}
                />
                <span className="settings-field-help">Muestra la píldora de alerta en Bento&amp;Teishoku, Elaboraciones y Almacén cuando el coste sube por encima de este %.</span>
              </div>

              <div className="settings-field">
                <label>Canal por Defecto al Abrir TPV</label>
                <select
                  className="settings-input"
                  value={businessDraft.tpvDefaultChannel}
                  onChange={e => setBusinessDraft({ ...businessDraft, tpvDefaultChannel: e.target.value })}
                >
                  <option value="Local">Local</option>
                  <option value="Take-Away">Take-Away</option>
                  <option value="Delivery">Delivery</option>
                </select>
              </div>

              <div className="settings-field">
                <label>Aforo del Local (Plazas para Control Financiero)</label>
                <div className="settings-seating-row">
                  <label className="settings-seating-box">
                    <span>Terraza</span>
                    <input
                      type="number"
                      min="0"
                      max="500"
                      className="settings-input"
                      value={businessDraft.seating_terrace ?? 12}
                      onChange={e => setBusinessDraft({ ...businessDraft, seating_terrace: e.target.value })}
                    />
                  </label>
                  <label className="settings-seating-box">
                    <span>Interior</span>
                    <input
                      type="number"
                      min="0"
                      max="500"
                      className="settings-input"
                      value={businessDraft.seating_interior ?? 20}
                      onChange={e => setBusinessDraft({ ...businessDraft, seating_interior: e.target.value })}
                    />
                  </label>
                  <div className="settings-seating-total">
                    <span>Total</span>
                    <strong>{(Number(businessDraft.seating_terrace || 0) + Number(businessDraft.seating_interior || 0))} pl.</strong>
                  </div>
                </div>
                <span className="settings-field-help">Cualquier cambio en el aforo queda registrado en el historial financiero y sincronizado con Google Sheets.</span>
              </div>

              <div className="settings-field">
                <label>Contador Global de Tickets TPV (Serie Correlativa Protegida)</label>
                <div className="settings-ticket-box">
                  <span>
                    Último ticket fiscal emitido: <strong>#{String(ticketNumber ?? 0).padStart(4, '0')}</strong>
                  </span>
                  <span style={{ fontSize: '0.75rem', fontWeight: 700, color: '#047857', background: '#ecfdf5', padding: '4px 10px', borderRadius: '999px', border: '1px solid #a7f3d0' }}>
                    Asignación exclusiva al cobrar
                  </span>
                </div>
                <span className="settings-field-help">
                  Por integridad fiscal, las cuentas abiertas usan referencia operativa y el contador correlativo nunca se reinicia.
                </span>
              </div>
            </div>

            <div className="settings-divider" />

            <h3 className="settings-subhead">Datos Fiscales del Emisor (Tickets 80 mm y Facturas PDF A4)</h3>
            <p className="settings-section-desc" style={{ marginTop: '-6px', marginBottom: '12px' }}>
              Estos datos se imprimen obligatoriamente en la cabecera de todos los tickets simplificados (FS), facturas completas (FC) y rectificativas (FR).
            </p>

            <div className="settings-form-grid">
              <div className="settings-field">
                <label>Razón Social / Nombre y Apellidos del Titular</label>
                <input
                  className="settings-input"
                  value={businessDraft.issuerLegalName || ''}
                  onChange={e => setBusinessDraft({ ...businessDraft, issuerLegalName: e.target.value })}
                  placeholder="Ej. Ako Takahashi / BaChan Hostelería S.L."
                />
              </div>

              <div className="settings-field">
                <label>Nombre Comercial</label>
                <input
                  className="settings-input"
                  value={businessDraft.issuerTradeName || ''}
                  onChange={e => setBusinessDraft({ ...businessDraft, issuerTradeName: e.target.value })}
                  placeholder="BaChan Teishoku & Izakaya"
                />
              </div>

              <div className="settings-field">
                <label>NIF / CIF del Emisor</label>
                <input
                  className="settings-input"
                  value={businessDraft.issuerNif || ''}
                  onChange={e => {
                    setBusinessDraft({ ...businessDraft, issuerNif: e.target.value.toUpperCase() });
                    if (issuerNifError) setIssuerNifError('');
                  }}
                  placeholder="Ej. B12345678 o 12345678Z"
                />
                {issuerNifError ? (
                  <span className="settings-field-help" style={{ color: '#dc2626', fontWeight: 700 }}>{issuerNifError}</span>
                ) : (
                  <span className="settings-field-help">Validación oficial de formato NIF/NIE/CIF español. Se incluye en el QR Veri*Factu.</span>
                )}
              </div>

              <div className="settings-field">
                <label>Domicilio Fiscal</label>
                <input
                  className="settings-input"
                  value={businessDraft.issuerFiscalAddress || ''}
                  onChange={e => setBusinessDraft({ ...businessDraft, issuerFiscalAddress: e.target.value })}
                  placeholder="Calle del Perú, San Gabriel"
                />
              </div>

              <div className="settings-field">
                <label>Código Postal</label>
                <input
                  className="settings-input"
                  maxLength={10}
                  value={businessDraft.issuerPostalCode || ''}
                  onChange={e => setBusinessDraft({ ...businessDraft, issuerPostalCode: e.target.value })}
                  placeholder="03008"
                />
              </div>

              <div className="settings-field">
                <label>Ciudad</label>
                <input
                  className="settings-input"
                  value={businessDraft.issuerCity || ''}
                  onChange={e => setBusinessDraft({ ...businessDraft, issuerCity: e.target.value })}
                  placeholder="Alicante"
                />
              </div>

              <div className="settings-field">
                <label>Provincia</label>
                <input
                  className="settings-input"
                  value={businessDraft.issuerProvince || ''}
                  onChange={e => setBusinessDraft({ ...businessDraft, issuerProvince: e.target.value })}
                  placeholder="Alicante"
                />
              </div>
            </div>

            <div className="settings-divider" />

            <h3 className="settings-subhead">Estado Veri*Factu (RD 1007/2023 · Ley Antifraude 11/2021)</h3>
            <p className="settings-section-desc" style={{ marginTop: '-6px', marginBottom: '12px' }}>
              Registro fiscal inmutable (append-only) con huella SHA-256 encadenada, series correlativas bloqueadas y QR tributario en cada ticket/factura.
            </p>

            <div
              style={{
                borderRadius: '14px',
                border: fiscalChainStatus?.ok === false ? '1px solid #fecaca' : '1px solid #bbf7d0',
                background: fiscalChainStatus?.ok === false ? '#fef2f2' : '#f0fdf4',
                padding: '14px 16px',
                marginBottom: '14px',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  {fiscalChainStatus?.ok === false ? (
                    <AlertTriangle size={18} color="#dc2626" />
                  ) : (
                    <CheckCircle2 size={18} color="#15803d" />
                  )}
                  <strong style={{ color: fiscalChainStatus?.ok === false ? '#991b1b' : '#14532d', fontSize: '0.9rem' }}>
                    {fiscalChainStatus?.ok === false
                      ? `Alerta de integridad: ${fiscalChainStatus.broken_links} enlace(s) rotos`
                      : `Cadena SHA-256 verificada · ${fiscalChainStatus?.total_records ?? 0} registro(s) inmutables`}
                  </strong>
                </div>
                <button
                  type="button"
                  className="settings-btn-secondary"
                  disabled={fiscalChainLoading}
                  onClick={fetchFiscalChainStatus}
                >
                  {fiscalChainLoading ? <Loader2 size={14} className="settings-spin" /> : <RefreshCw size={14} />}
                  <span>Verificar cadena</span>
                </button>
              </div>

              {Array.isArray(fiscalChainStatus?.sequences) && fiscalChainStatus.sequences.length > 0 && (
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  {fiscalChainStatus.sequences.map((seq) => (
                    <span
                      key={`${seq.fiscal_year}-${seq.series_code}`}
                      style={{
                        background: '#ffffff',
                        border: '1px solid #dcfce7',
                        borderRadius: '10px',
                        padding: '5px 10px',
                        fontSize: '0.78rem',
                        fontWeight: 800,
                        color: '#0f172a',
                      }}
                    >
                      {seq.series_label}: #{String(seq.last_number || 0).padStart(4, '0')}
                    </span>
                  ))}
                </div>
              )}

              {fiscalChainStatus?.latest_hash && (
                <div style={{ fontSize: '0.74rem', color: '#334155', fontFamily: 'monospace', wordBreak: 'break-all' }}>
                  Último doc: <strong>{fiscalChainStatus.latest_invoice_number}</strong> · Huella: {String(fiscalChainStatus.latest_hash).slice(0, 24)}…
                </div>
              )}
            </div>

            <div className="settings-form-grid" style={{ marginBottom: '8px' }}>
              <div className="settings-field">
                <label>Modo de Envío Telemático AEAT</label>
                <select
                  className="settings-input"
                  value={businessDraft.verifactuMode || 'prepared'}
                  onChange={e => setBusinessDraft({ ...businessDraft, verifactuMode: e.target.value })}
                >
                  <option value="prepared">Preparado (Registro local SHA-256 + QR · Sin pasarela activa)</option>
                  <option value="test_aeat">Entorno Pruebas AEAT (Preproducción · prewww2.aeat.es)</option>
                  <option value="live_aeat">Producción AEAT (Requiere certificado electrónico conectado)</option>
                </select>
              </div>
              <div className="settings-field">
                <label>Leyenda Veri*Factu en Tickets y PDF</label>
                <input
                  className="settings-input"
                  value={businessDraft.verifactuLegend || ''}
                  onChange={e => setBusinessDraft({ ...businessDraft, verifactuLegend: e.target.value })}
                  placeholder="Factura verificable en la sede electrónica de la AEAT (VERI*FACTU · RD 1007/2023)"
                />
              </div>
            </div>

            <div className="settings-divider" />

            <h3 className="settings-subhead">
              {isJa
                ? 'サブカテゴリー設定と日本語表記 (Carta QR · 消費税10%固定)'
                : 'Subcategorías de Carta y Traducción Japonesa (IVA fijo 10 %)'}
            </h3>
            <p className="settings-section-desc" style={{ marginTop: '-6px', marginBottom: '10px' }}>
              {isJa
                ? '販売価格は全商品10%の固定IVAを適用します。サブカテゴリー有効化済みのカテゴリ（飲料など）はここで分類できます。'
                : 'Toda la facturación de venta al cliente aplica un 10 % de IVA fijo (sin distinción Multi-IVA en sala ni take-away). El IVA soportado de proveedores se gestiona en Almacén → Facturas. Aquí puedes asignar subcategorías y traducciones japonesas.'}
            </p>
            {(() => {
              const allItems = menuItems || [];
              const filteredItems = allItems.filter((m) => {
                if (taxCategoryFilter !== 'all') {
                  if (taxCategoryFilter === 'none') {
                    if (m.menu_category_id) return false;
                  } else if (String(m.menu_category_id) !== String(taxCategoryFilter)) {
                    return false;
                  }
                }
                if (taxRuleFilter !== 'all') {
                  if ((m.tax_category || 'food_standard') !== taxRuleFilter) return false;
                }
                if (jaStatusFilter !== 'all') {
                  const hasJa = Boolean((m.own_name_ja && m.own_name_ja.trim()) || (m.inherited_name_ja && m.inherited_name_ja.trim()) || (m.name_ja && m.name_ja.trim()));
                  if (jaStatusFilter === 'missing' && hasJa) return false;
                  if (jaStatusFilter === 'translated' && !hasJa) return false;
                }
                if (taxFilterText.trim()) {
                  const q = taxFilterText.toLowerCase();
                  return (
                    String(m.name || '').toLowerCase().includes(q) ||
                    String(m.name_ja || '').toLowerCase().includes(q)
                  );
                }
                return true;
              });

              const applyBulkTaxToIds = async (ids, nextTaxCat, label) => {
                if (!ids.length || bulkUpdatingTax) return;
                setBulkUpdatingTax(true);
                try {
                  const nextRate = nextTaxCat === 'general_21' ? 21 : 10;
                  const { error } = await supabase
                    .from('menu_items')
                    .update({ tax_category: nextTaxCat, tax_rate_pct: nextRate })
                    .in('id', ids);
                  if (error) throw error;
                  showToast(`IVA actualizado en ${ids.length} platos (${label})`);
                } catch (err) {
                  showToast(err?.message || 'Error en actualización masiva', 'error');
                } finally {
                  setBulkUpdatingTax(false);
                }
              };

              const renderMenuItemRow = (m) => {
                const draft = jaDrafts[m.id] || {
                  name_ja: m.own_name_ja ?? '',
                  description_ja: m.own_description_ja ?? '',
                };
                const hasJaChanges =
                  jaDrafts[m.id] &&
                  (draft.name_ja !== (m.own_name_ja ?? '') ||
                    draft.description_ja !== (m.own_description_ja ?? ''));

                return (
                  <div
                    key={m.id}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '8px',
                      padding: '10px 12px',
                      borderBottom: '1px solid #f1f5f9',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '10px',
                        flexWrap: 'wrap',
                      }}
                    >
                      <div style={{ minWidth: '160px', flex: 1 }}>
                        <div style={{ fontWeight: 800, fontSize: '0.84rem', color: '#0f172a' }}>
                          {m.name}
                          {m.name_ja && (
                            <span style={{ marginLeft: '8px', fontSize: '0.76rem', color: '#475569', fontWeight: 700 }}>
                              🇯🇵 {m.name_ja}
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: '0.73rem', color: '#64748b' }}>{Number(m.price || 0).toFixed(2)} €</div>
                      </div>
                      {(() => {
                        const parentCat = (menuCategories || []).find(
                          (c) => String(c.id) === String(m.menu_category_id)
                        );
                        if (!parentCat?.has_subcategories) return null;
                        const subsForCat = (menuSubcategories || [])
                          .filter((s) => String(s.menu_category_id) === String(parentCat.id))
                          .sort((a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0));
                        return (
                          <select
                            className="settings-input"
                            style={{ width: 'auto', minWidth: '190px', padding: '6px 10px', fontSize: '0.8rem' }}
                            value={m.subcategory_id || ''}
                            onChange={async (e) => {
                              const nextSub = e.target.value || null;
                              const r = await updateMenuItem(m.id, { subcategory_id: nextSub });
                              if (r.success) showToast(`Subcategoría actualizada en "${m.name}"`);
                              else showToast(r.error || 'Error actualizando subcategoría', 'error');
                            }}
                          >
                            <option value="">Subcategoría: Sin clasificar</option>
                            {subsForCat.map((s) => (
                              <option key={s.id} value={s.id}>{s.name}</option>
                            ))}
                          </select>
                        );
                      })()}
                    </div>

                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                      <input
                        type="text"
                        className="settings-input"
                        style={{ flex: '1 1 180px', padding: '5px 9px', fontSize: '0.78rem' }}
                        value={draft.name_ja}
                        placeholder={
                          m.inherited_name_ja
                            ? `🇯🇵 ${m.inherited_name_ja} (${isJa ? 'レシピ継承' : 'heredado de receta'})`
                            : t('common.japaneseNameLabel')
                        }
                        onChange={(e) =>
                          setJaDrafts((prev) => ({
                            ...prev,
                            [m.id]: { ...draft, name_ja: e.target.value },
                          }))
                        }
                      />
                      <input
                        type="text"
                        className="settings-input"
                        style={{ flex: '2 1 220px', padding: '5px 9px', fontSize: '0.78rem' }}
                        value={draft.description_ja}
                        placeholder={
                          m.inherited_description_ja
                            ? `🇯🇵 ${m.inherited_description_ja}`
                            : t('common.japaneseDescLabel')
                        }
                        onChange={(e) =>
                          setJaDrafts((prev) => ({
                            ...prev,
                            [m.id]: { ...draft, description_ja: e.target.value },
                          }))
                        }
                      />
                      {hasJaChanges && (
                        <button
                          type="button"
                          className="settings-btn-primary"
                          style={{ padding: '5px 10px', fontSize: '0.75rem' }}
                          onClick={async () => {
                            const r = await updateMenuItem(m.id, {
                              name_ja: draft.name_ja.trim() || null,
                              description_ja: draft.description_ja.trim() || null,
                            });
                            if (r.success) {
                              setJaDrafts((prev) => {
                                const next = { ...prev };
                                delete next[m.id];
                                return next;
                              });
                              showToast(isJa ? `「${m.name}」の日本語表記を保存しました` : `Traducción japonesa guardada en "${m.name}"`);
                            } else {
                              showToast(r.error || 'Error guardando traducción', 'error');
                            }
                          }}
                        >
                          <Save size={13} /> {t('common.save')}
                        </button>
                      )}
                    </div>
                  </div>
                );
              };

              const isTextSearch = taxFilterText.trim().length > 0;
              const groupedByCat = [];
              if (!isTextSearch) {
                const catMap = new Map();
                (menuCategories || []).forEach((c) => {
                  catMap.set(String(c.id), { id: String(c.id), name: c.name, defaultTax: c.default_tax_category || 'food_standard', items: [] });
                });
                const uncategorized = { id: 'none', name: 'Sin categoría', defaultTax: 'food_standard', items: [] };
                filteredItems.forEach((m) => {
                  const key = m.menu_category_id ? String(m.menu_category_id) : 'none';
                  if (catMap.has(key)) catMap.get(key).items.push(m);
                  else uncategorized.items.push(m);
                });
                catMap.forEach((g) => {
                  if (g.items.length > 0) groupedByCat.push(g);
                });
                if (uncategorized.items.length > 0) groupedByCat.push(uncategorized);
              }

              return (
                <>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', marginBottom: '10px' }}>
                    <input
                      type="text"
                      className="settings-input"
                      placeholder={isJa ? 'メニュー名で絞り込み...' : 'Filtrar producto de carta por nombre...'}
                      value={taxFilterText}
                      onChange={(e) => setTaxFilterText(e.target.value)}
                      style={{ flex: '1 1 200px', minWidth: '180px' }}
                    />
                    <select
                      className="settings-input"
                      value={taxCategoryFilter}
                      onChange={(e) => setTaxCategoryFilter(e.target.value)}
                      style={{ width: 'auto', minWidth: '150px' }}
                    >
                      <option value="all">Todas las categorías</option>
                      {(menuCategories || []).map((c) => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                      <option value="none">Sin categoría</option>
                    </select>
                    <div style={{ display: 'inline-flex', gap: '4px', flexWrap: 'wrap' }}>
                      {[
                        { id: 'all', label: 'Todos' },
                        { id: 'missing', label: 'Sin traducir' },
                        { id: 'translated', label: 'Traducidos' },
                      ].map((pill) => (
                        <button
                          key={pill.id}
                          type="button"
                          onClick={() => setJaStatusFilter(pill.id)}
                          style={{
                            padding: '6px 10px',
                            borderRadius: '999px',
                            fontSize: '0.75rem',
                            fontWeight: 700,
                            border: `1px solid ${jaStatusFilter === pill.id ? '#0f172a' : '#cbd5e1'}`,
                            background: jaStatusFilter === pill.id ? '#0f172a' : '#ffffff',
                            color: jaStatusFilter === pill.id ? '#ffffff' : '#475569',
                            cursor: 'pointer',
                          }}
                        >
                          {pill.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '10px', padding: '8px 12px', background: '#f8fafc', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
                    <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#475569' }}>
                      Mostrando {filteredItems.length} de {allItems.length} platos · IVA de venta fijo: 10 %
                    </span>
                  </div>

                  <div style={{ maxHeight: '520px', overflowY: 'auto', border: '1px solid #e2e8f0', borderRadius: '12px', background: '#ffffff' }}>
                    {filteredItems.length === 0 ? (
                      <div style={{ padding: '24px', textAlign: 'center', color: '#64748b', fontSize: '0.84rem' }}>
                        No hay platos que coincidan con los filtros actuales.
                      </div>
                    ) : isTextSearch ? (
                      filteredItems.map(renderMenuItemRow)
                    ) : (
                      groupedByCat.map((group) => {
                        const isCollapsed = Boolean(collapsedTaxCats[group.id]);
                        return (
                          <div key={group.id} style={{ borderBottom: '1px solid #e2e8f0' }}>
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: '8px',
                                padding: '9px 12px',
                                background: '#f8fafc',
                                cursor: 'pointer',
                                flexWrap: 'wrap',
                              }}
                              onClick={() => setCollapsedTaxCats((prev) => ({ ...prev, [group.id]: !prev[group.id] }))}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 800, fontSize: '0.85rem', color: '#0f172a' }}>
                                <span>{isCollapsed ? '▸' : '▾'}</span>
                                <span>{group.name}</span>
                                <span style={{ fontSize: '0.72rem', fontWeight: 700, color: '#64748b', background: '#e2e8f0', padding: '2px 8px', borderRadius: '999px' }}>
                                  {group.items.length}
                                </span>
                              </div>
                            </div>
                            {!isCollapsed && group.items.map(renderMenuItemRow)}
                          </div>
                        );
                      })
                    )}
                  </div>
                </>
              );
            })()}

            <div className="settings-divider" />

            <h3 className="settings-subhead">Mesas y Zonas del Local (Plano TPV)</h3>
            <p className="settings-section-desc" style={{ marginTop: '-6px', marginBottom: '12px' }}>
              Configura las mesas de Interior, Terraza y Barra disponibles para cuentas abiertas en el TPV.
            </p>

            <div
              style={{ display: 'grid', gridTemplateColumns: 'minmax(70px, 0.7fr) minmax(130px, 1.3fr) minmax(110px, 1fr) minmax(70px, 0.6fr) auto', gap: '8px', alignItems: 'end', marginBottom: '14px' }}
            >
              <div className="settings-field" style={{ margin: 0 }}>
                <label>Código</label>
                <input
                  type="text"
                  className="settings-input"
                  placeholder="M8"
                  maxLength={8}
                  value={newTableForm.code}
                  onChange={(e) => setNewTableForm((p) => ({ ...p, code: e.target.value.toUpperCase() }))}
                />
              </div>
              <div className="settings-field" style={{ margin: 0 }}>
                <label>Nombre</label>
                <input
                  type="text"
                  className="settings-input"
                  placeholder="Mesa 8"
                  value={newTableForm.label}
                  onChange={(e) => setNewTableForm((p) => ({ ...p, label: e.target.value }))}
                />
              </div>
              <div className="settings-field" style={{ margin: 0 }}>
                <label>Zona</label>
                <select
                  className="settings-input"
                  value={newTableForm.zone}
                  onChange={(e) => setNewTableForm((p) => ({ ...p, zone: e.target.value }))}
                >
                  {TABLE_ZONES.map((z) => (
                    <option key={z.id} value={z.id}>{z.label}</option>
                  ))}
                </select>
              </div>
              <div className="settings-field" style={{ margin: 0 }}>
                <label>Plazas</label>
                <input
                  type="number"
                  min="1"
                  max="30"
                  className="settings-input"
                  value={newTableForm.seats}
                  onChange={(e) => setNewTableForm((p) => ({ ...p, seats: e.target.value }))}
                />
              </div>
              <button type="button" onClick={handleAddRestaurantTable} className="settings-btn-primary" disabled={savingTable} style={{ height: '40px' }}>
                <Plus size={15} /> Añadir
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: '8px', marginBottom: '12px' }}>
              {restaurantTables.map((t) => {
                const isEditingThis = editingTableId === t.id;
                if (isEditingThis) {
                  return (
                    <div
                      key={t.id}
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '6px',
                        padding: '10px',
                        borderRadius: '12px',
                        border: '2px solid #3b82f6',
                        background: '#eff6ff',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                        <span style={{ fontWeight: 900, fontSize: '0.82rem', color: '#1e3a8a' }}>
                          Código: {t.code}
                        </span>
                        <span style={{ fontSize: '0.68rem', color: '#64748b' }}>Bloqueado</span>
                      </div>
                      <input
                        type="text"
                        className="settings-input"
                        value={editTableForm.label}
                        onChange={(e) => setEditTableForm((p) => ({ ...p, label: e.target.value }))}
                        placeholder="Nombre"
                        style={{ padding: '5px 8px', fontSize: '0.78rem' }}
                      />
                      <div style={{ display: 'flex', gap: '6px' }}>
                        <select
                          className="settings-input"
                          value={editTableForm.zone}
                          onChange={(e) => setEditTableForm((p) => ({ ...p, zone: e.target.value }))}
                          style={{ flex: 1, padding: '5px 6px', fontSize: '0.76rem' }}
                        >
                          {TABLE_ZONES.map((z) => (
                            <option key={z.id} value={z.id}>{z.label}</option>
                          ))}
                        </select>
                        <input
                          type="number"
                          min="1"
                          max="30"
                          className="settings-input"
                          value={editTableForm.seats}
                          onChange={(e) => setEditTableForm((p) => ({ ...p, seats: e.target.value }))}
                          style={{ width: '64px', padding: '5px 6px', fontSize: '0.76rem' }}
                        />
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '6px' }}>
                        <button
                          type="button"
                          className="settings-btn-ghost"
                          style={{ padding: '4px 8px', fontSize: '0.72rem' }}
                          onClick={() => setEditingTableId(null)}
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          className="settings-btn-primary"
                          style={{ padding: '4px 10px', fontSize: '0.72rem' }}
                          onClick={async () => {
                            const cleanLabel = editTableForm.label.trim();
                            if (!cleanLabel) return showToast('El nombre no puede estar vacío', 'error');
                            const seatsNum = Math.max(1, Math.min(30, Number(editTableForm.seats) || 2));
                            const res = await updateRestaurantTable(t.id, {
                              label: cleanLabel,
                              zone: editTableForm.zone,
                              seats: seatsNum,
                            });
                            if (res.success) {
                              showToast(`Mesa ${t.code} actualizada`);
                              setEditingTableId(null);
                            } else {
                              showToast(res.error || 'Error actualizando mesa', 'error');
                            }
                          }}
                        >
                          <Save size={12} /> Guardar
                        </button>
                      </div>
                    </div>
                  );
                }

                return (
                <div
                  key={t.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '8px',
                    padding: '9px 11px',
                    borderRadius: '12px',
                    border: '1px solid #e2e8f0',
                    background: t.is_active ? '#ffffff' : '#f8fafc',
                    opacity: t.is_active ? 1 : 0.6,
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 800, fontSize: '0.85rem', color: '#0f172a' }}>
                      {t.code} · {t.label}
                    </div>
                    <div style={{ fontSize: '0.72rem', color: '#64748b', fontWeight: 600 }}>
                      {TABLE_ZONES.find((z) => z.id === t.zone)?.label || t.zone} · {t.seats} pl.
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <button
                      type="button"
                      className="settings-btn-ghost"
                      style={{ padding: '4px 6px' }}
                      title="Editar mesa"
                      onClick={() => {
                        setEditingTableId(t.id);
                        setEditTableForm({
                          label: t.label || '',
                          zone: t.zone || 'interior',
                          seats: Number(t.seats || 2),
                        });
                      }}
                    >
                      <Edit2 size={13} />
                    </button>
                    <button
                      type="button"
                      className="settings-btn-ghost"
                      style={{ padding: '4px 8px', fontSize: '0.72rem' }}
                      onClick={async () => {
                        const res = await updateRestaurantTable(t.id, { is_active: !t.is_active });
                        if (res.success) showToast(`${t.label} ${t.is_active ? 'desactivada' : 'activada'}`);
                      }}
                    >
                      {t.is_active ? 'Activa' : 'Inactiva'}
                    </button>
                    <button
                      type="button"
                      className="settings-btn-ghost"
                      style={{ padding: '4px 6px', color: '#ef4444' }}
                      title="Eliminar mesa"
                      onClick={async () => {
                        if (!window.confirm(`¿Eliminar ${t.label} (${t.code}) del plano?`)) return;
                        const res = await deleteRestaurantTable(t.id);
                        if (res.success) showToast(`${t.label} eliminada`);
                        else showToast(res.error || 'Error eliminando mesa', 'error');
                      }}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
                );
              })}
            </div>

            <div style={{ marginTop: '14px', padding: '12px', borderRadius: '14px', border: '1px solid #e2e8f0', background: '#f8fafc' }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '10px' }}>
                <div>
                  <div style={{ fontWeight: 800, fontSize: '0.86rem', color: '#0f172a' }}>
                    Vista Previa y Asistente del Plano del Local
                  </div>
                  <div style={{ fontSize: '0.74rem', color: '#64748b' }}>
                    {floorPlanEditMode
                      ? 'Arrastra cualquier mesa sobre el plano para ajustar su posición.'
                      : 'Activa "Ajustar posiciones" para mover mesas o restaura la planta base del local.'}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={() => setShowFloorDimsPanel((v) => !v)}
                    className="settings-btn-ghost"
                    style={{ fontSize: '0.76rem', padding: '6px 10px' }}
                  >
                    {showFloorDimsPanel ? '▾ Dimensiones y Divisiones' : '▸ Dimensiones y Divisiones'}
                  </button>
                  <button
                    type="button"
                    disabled={restoringFloorPlan}
                    onClick={async () => {
                      setRestoringFloorPlan(true);
                      try {
                        for (const t of restaurantTables) {
                          const preset = DEFAULT_FLOORPLAN_COORDS[t.code];
                          if (preset) {
                            await updateRestaurantTable(t.id, { pos_x: preset.pos_x, pos_y: preset.pos_y });
                          }
                        }
                        const nextCfg = { ...businessDraft, floorplanLayout: DEFAULT_FLOORPLAN_LAYOUT };
                        setBusinessDraft(nextCfg);
                        await updateSetting('business_config', nextCfg);
                        setSelectedFloorLabelId(null);
                        showToast('Plano base vertical restaurado');
                      } finally {
                        setRestoringFloorPlan(false);
                      }
                    }}
                    className="settings-btn-ghost"
                    style={{ fontSize: '0.76rem', padding: '6px 10px' }}
                  >
                    Restaurar plano base vertical
                  </button>
                  <button
                    type="button"
                    onClick={() => setFloorPlanEditMode((v) => !v)}
                    className={floorPlanEditMode ? 'settings-btn-primary' : 'settings-btn-ghost'}
                    style={{ fontSize: '0.76rem', padding: '6px 10px' }}
                  >
                    {floorPlanEditMode ? '✓ Finalizar ajuste' : 'Ajustar posiciones (Arrastrar)'}
                  </button>
                </div>
              </div>

              {showFloorDimsPanel && (() => {
                const fp = normalizeFloorplanLayout(businessDraft.floorplanLayout);
                const patchFp = async (patch) => {
                  const nextFp = normalizeFloorplanLayout({ ...fp, ...patch });
                  const nextCfg = { ...businessDraft, floorplanLayout: nextFp };
                  setBusinessDraft(nextCfg);
                  await updateSetting('business_config', nextCfg);
                };
                return (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px', padding: '10px', marginBottom: '10px', background: '#ffffff', borderRadius: '10px', border: '1px solid #cbd5e1' }}>
                    <label style={{ fontSize: '0.74rem', fontWeight: 700, color: '#334155' }}>
                      Ancho ({fp.canvasWidth}px)
                      <input type="range" min="560" max="860" step="10" value={fp.canvasWidth} onChange={(e) => patchFp({ canvasWidth: Number(e.target.value) })} style={{ width: '100%' }} />
                    </label>
                    <label style={{ fontSize: '0.74rem', fontWeight: 700, color: '#334155' }}>
                      Alto ({fp.canvasHeight}px)
                      <input type="range" min="720" max="1150" step="10" value={fp.canvasHeight} onChange={(e) => patchFp({ canvasHeight: Number(e.target.value) })} style={{ width: '100%' }} />
                    </label>
                    <label style={{ fontSize: '0.74rem', fontWeight: 700, color: '#334155' }}>
                      Terraza ({fp.terraceHeightPct}%)
                      <input type="range" min="10" max="28" value={fp.terraceHeightPct} onChange={(e) => patchFp({ terraceHeightPct: Number(e.target.value) })} style={{ width: '100%' }} />
                    </label>
                    <label style={{ fontSize: '0.74rem', fontWeight: 700, color: '#334155' }}>
                      Sala / Barra ({fp.salaWidthPct}%)
                      <input type="range" min="45" max="75" value={fp.salaWidthPct} onChange={(e) => patchFp({ salaWidthPct: Number(e.target.value) })} style={{ width: '100%' }} />
                    </label>
                    <label style={{ fontSize: '0.74rem', fontWeight: 700, color: '#334155' }}>
                      Altura Barra ({fp.barHeightPct}%)
                      <input type="range" min="20" max="48" value={fp.barHeightPct} onChange={(e) => patchFp({ barHeightPct: Number(e.target.value) })} style={{ width: '100%' }} />
                    </label>
                    <label style={{ fontSize: '0.74rem', fontWeight: 700, color: '#334155' }}>
                      Fondo ({fp.backHeightPct}%)
                      <input type="range" min="8" max="22" value={fp.backHeightPct} onChange={(e) => patchFp({ backHeightPct: Number(e.target.value) })} style={{ width: '100%' }} />
                    </label>
                  </div>
                );
              })()}

              {floorPlanEditMode && (() => {
                const fp = normalizeFloorplanLayout(businessDraft.floorplanLayout);
                const selectedLbl = fp.labels.find((l) => l.id === selectedFloorLabelId) || null;
                const updateLabels = async (nextLabels) => {
                  const nextCfg = { ...businessDraft, floorplanLayout: { ...fp, labels: nextLabels } };
                  setBusinessDraft(nextCfg);
                  await updateSetting('business_config', nextCfg);
                };
                return (
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '8px', padding: '8px 10px', marginBottom: '10px', background: '#eff6ff', borderRadius: '10px', border: '1px solid #bfdbfe' }}>
                    {selectedLbl ? (
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px', flex: 1 }}>
                        <span style={{ fontSize: '0.74rem', fontWeight: 800, color: '#1e3a8a' }}>Etiqueta:</span>
                        <input
                          type="text"
                          className="settings-input"
                          value={selectedLbl.text}
                          onChange={(e) => updateLabels(fp.labels.map((l) => (l.id === selectedLbl.id ? { ...l, text: e.target.value } : l)))}
                          style={{ width: '160px', padding: '4px 8px', fontSize: '0.76rem' }}
                        />
                        <select
                          className="settings-input"
                          value={selectedLbl.arrowDirection}
                          onChange={(e) => updateLabels(fp.labels.map((l) => (l.id === selectedLbl.id ? { ...l, arrowDirection: e.target.value } : l)))}
                          style={{ width: 'auto', padding: '4px 6px', fontSize: '0.75rem' }}
                        >
                          <option value="none">Sin flecha</option>
                          <option value="left">← Izquierda</option>
                          <option value="right">→ Derecha</option>
                          <option value="up">↑ Arriba</option>
                          <option value="down">↓ Abajo</option>
                        </select>
                        <button
                          type="button"
                          className="settings-btn-ghost"
                          style={{ padding: '4px 8px', fontSize: '0.74rem' }}
                          onClick={() => updateLabels(fp.labels.map((l) => (l.id === selectedLbl.id ? { ...l, visible: !l.visible } : l)))}
                        >
                          {selectedLbl.visible ? 'Ocultar' : 'Mostrar'}
                        </button>
                      </div>
                    ) : (
                      <span style={{ fontSize: '0.75rem', color: '#1e40af', fontWeight: 600 }}>
                        Pulsa cualquier etiqueta o arrastra mesas/divisores sobre el plano.
                      </span>
                    )}
                    <button
                      type="button"
                      className="settings-btn-ghost"
                      style={{ padding: '4px 10px', fontSize: '0.74rem' }}
                      onClick={() => {
                        const newId = `lbl_custom_${Date.now()}`;
                        updateLabels([...fp.labels, { id: newId, text: 'Nueva etiqueta', x: 50, y: 50, visible: true, arrowDirection: 'none', variant: 'zone' }]);
                        setSelectedFloorLabelId(newId);
                      }}
                    >
                      + Añadir etiqueta
                    </button>
                  </div>
                );
              })()}

              <RestaurantFloorPlan
                tables={restaurantTables}
                layout={businessDraft.floorplanLayout}
                editable={floorPlanEditMode}
                selectedLabelId={selectedFloorLabelId}
                onSelectLabel={setSelectedFloorLabelId}
                onLayoutChange={async (nextFp) => {
                  const nextCfg = { ...businessDraft, floorplanLayout: nextFp };
                  setBusinessDraft(nextCfg);
                  await updateSetting('business_config', nextCfg);
                }}
                onMoveTable={async (table, x, y) => {
                  const res = await updateRestaurantTable(table.id, { pos_x: x, pos_y: y });
                  if (res.success) showToast(`${table.code} movida`);
                }}
              />
            </div>

            <div className="settings-divider" />

            <h3 className="settings-subhead">Opciones de Carta Pública</h3>

            <div className="settings-toggle-row">
              <div>
                <strong>Mostrar iconos y filtro de alérgenos (UE 1169/2011)</strong>
                <p>Permite al cliente filtrar platos por sus 14 alérgenos y ver las insignias en cada plato.</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={businessDraft.publicShowAllergens}
                className={`settings-switch ${businessDraft.publicShowAllergens ? 'is-on' : ''}`}
                onClick={() => setBusinessDraft(prev => ({ ...prev, publicShowAllergens: !prev.publicShowAllergens }))}
              >
                <span className="settings-switch-thumb" />
              </button>
            </div>

            <div className="settings-toggle-row">
              <div>
                <strong>Mostrar alérgenos en cartas del TPV</strong>
                <p>Muestra los iconos de alérgenos sobre cada plato en la parrilla del TPV (si se desactiva, el cálculo interno y el filtro de barra siguen activos).</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={businessDraft.tpvShowAllergens !== false}
                className={`settings-switch ${businessDraft.tpvShowAllergens !== false ? 'is-on' : ''}`}
                onClick={() => setBusinessDraft(prev => ({ ...prev, tpvShowAllergens: prev.tpvShowAllergens === false }))}
              >
                <span className="settings-switch-thumb" />
              </button>
            </div>

            <div className="settings-toggle-row">
              <div>
                <strong>Mostrar platos sin stock / agotados en carta</strong>
                <p>Si está desactivado, los artículos marcados sin stock quedan ocultos al cliente.</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={businessDraft.publicShowOutOfStock}
                className={`settings-switch ${businessDraft.publicShowOutOfStock ? 'is-on' : ''}`}
                onClick={() => setBusinessDraft(prev => ({ ...prev, publicShowOutOfStock: !prev.publicShowOutOfStock }))}
              >
                <span className="settings-switch-thumb" />
              </button>
            </div>

            <div className="settings-form-grid settings-hours-grid">
              <div className="settings-field">
                <label>Turno Comidas (Inicio)</label>
                <input
                  type="time"
                  className="settings-input"
                  value={businessDraft.publicLunchStart}
                  onChange={e => setBusinessDraft({ ...businessDraft, publicLunchStart: e.target.value })}
                />
              </div>
              <div className="settings-field">
                <label>Turno Comidas (Fin)</label>
                <input
                  type="time"
                  className="settings-input"
                  value={businessDraft.publicLunchEnd}
                  onChange={e => setBusinessDraft({ ...businessDraft, publicLunchEnd: e.target.value })}
                />
              </div>
              <div className="settings-field">
                <label>Turno Cenas (Inicio)</label>
                <input
                  type="time"
                  className="settings-input"
                  value={businessDraft.publicDinnerStart}
                  onChange={e => setBusinessDraft({ ...businessDraft, publicDinnerStart: e.target.value })}
                />
              </div>
              <div className="settings-field">
                <label>Turno Cenas (Fin)</label>
                <input
                  type="time"
                  className="settings-input"
                  value={businessDraft.publicDinnerEnd}
                  onChange={e => setBusinessDraft({ ...businessDraft, publicDinnerEnd: e.target.value })}
                />
              </div>
            </div>

            <div className="settings-card-footer">
              <button type="submit" className="settings-btn-primary" disabled={savingKey === 'business_config'}>
                {savingKey === 'business_config' ? <Loader2 size={16} className="settings-spin" /> : <Save size={16} />}
                <span>Guardar Configuración de Negocio</span>
              </button>
            </div>
          </div>
        </form>
      )}

      {activeSection === 'business' && (
        <div className="settings-card" style={{ marginTop: '18px' }}>
          <div className="settings-card-head">
            <div>
              <h2 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Printer size={18} /> Impresión TPV (Terminal Local)
              </h2>
              <p>
                Controla si este dispositivo lanza el diálogo de impresión automáticamente al marchar comandas o cobrar tickets. Desactívalo si operas sin impresora térmica conectada.
              </p>
            </div>
            <button
              type="button"
              className="settings-btn-secondary"
              onClick={() => {
                printCustomerReceipt(
                  {
                    id: 'test-print',
                    ticket_number: 0,
                    table_id: 'PRUEBA 80mm',
                    channel: 'local',
                    payment_method: 'cash',
                    items: [{ name: 'Bento Prueba Impresión', quantity: 1, price: 14.5 }],
                    subtotal: 13.18,
                    tax_amount: 1.32,
                    total: 14.5,
                    created_at: new Date().toISOString(),
                    staff_name: activeStaff?.name || 'Admin',
                  },
                  { businessConfig, brandName: businessConfig?.brandName || 'BaChan', taxRatePct: Number(businessConfig?.tpvTaxRatePct ?? 10) }
                );
              }}
            >
              <Printer size={15} />
              <span>Probar impresión</span>
            </button>
          </div>

          <div className="settings-form-grid" style={{ gridTemplateColumns: '1fr', gap: '12px' }}>
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '12px',
                padding: '12px 14px',
                borderRadius: '12px',
                border: '1px solid #e2e8f0',
                background: '#f8fafc',
                cursor: 'pointer',
              }}
            >
              <div>
                <div style={{ fontWeight: 800, fontSize: '0.9rem', color: '#0f172a' }}>
                  Impresión automática de comandas (Cocina / Barra)
                </div>
                <div style={{ fontSize: '0.78rem', color: '#64748b' }}>
                  Si está desactivada, pulsar «Marchar» guarda la ronda y muestra aviso sin abrir el diálogo de Windows.
                </div>
              </div>
              <input
                type="checkbox"
                checked={printSettings.autoPrintKitchen}
                onChange={(e) => {
                  const next = savePrintSettings({ autoPrintKitchen: e.target.checked });
                  setPrintSettings(next);
                  showToast(next.autoPrintKitchen ? 'Impresión automática de comandas activada' : 'Impresión automática de comandas desactivada');
                }}
                style={{ width: '20px', height: '20px', accentColor: '#0f172a' }}
              />
            </label>

            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '12px',
                padding: '12px 14px',
                borderRadius: '12px',
                border: '1px solid #e2e8f0',
                background: '#f8fafc',
                cursor: 'pointer',
              }}
            >
              <div>
                <div style={{ fontWeight: 800, fontSize: '0.9rem', color: '#0f172a' }}>
                  Impresión automática de tickets al cobrar
                </div>
                <div style={{ fontSize: '0.78rem', color: '#64748b' }}>
                  Si está desactivada, al cobrar no se abre el diálogo automático (siempre podrás usar «Imprimir Ticket» manualmente).
                </div>
              </div>
              <input
                type="checkbox"
                checked={printSettings.autoPrintReceipt}
                onChange={(e) => {
                  const next = savePrintSettings({ autoPrintReceipt: e.target.checked });
                  setPrintSettings(next);
                  showToast(next.autoPrintReceipt ? 'Impresión automática de tickets activada' : 'Impresión automática de tickets desactivada');
                }}
                style={{ width: '20px', height: '20px', accentColor: '#0f172a' }}
              />
            </label>
          </div>
        </div>
      )}

      {activeSection === 'business' && (
        <form className="settings-card" onSubmit={handleSaveExternalCatalogs} style={{ marginTop: '18px' }}>
          <div className="settings-card-head">
            <div>
              <h2>Catálogos Externos de Proveedores (Google Sheets)</h2>
              <p>
                Configura el enlace o ID de Google Sheets de cada tarifa externa para el importador masivo de Almacén (Comminport y Tokio Ya).
              </p>
            </div>
          </div>
          <div className="settings-card-body">
            {(externalCatalogsDraft?.catalogs || []).map((cat, idx) => (
              <div
                key={cat.id}
                style={{
                  padding: '14px',
                  borderRadius: '14px',
                  border: '1px solid #e2e8f0',
                  background: '#f8fafc',
                  marginBottom: '12px',
                }}
              >
                <div style={{ fontWeight: 900, fontSize: '0.88rem', color: '#0f172a', marginBottom: '10px' }}>
                  {cat.providerName} · <span style={{ fontWeight: 600, color: '#64748b' }}>{cat.label}</span>
                </div>
                <div className="settings-form-grid">
                  <div className="settings-field">
                    <label>Enlace o ID de Google Sheets</label>
                    <input
                      type="text"
                      className="settings-input"
                      value={cat.spreadsheetId || ''}
                      placeholder="Pega la URL completa o el ID de la hoja..."
                      onChange={(e) => {
                        const val = e.target.value;
                        setExternalCatalogsDraft((prev) => ({
                          ...prev,
                          catalogs: (prev?.catalogs || []).map((item, i) =>
                            i === idx ? { ...item, spreadsheetId: val } : item
                          ),
                        }));
                      }}
                    />
                  </div>
                  <div className="settings-field">
                    <label>Nombre de Pestaña</label>
                    <input
                      type="text"
                      className="settings-input"
                      value={cat.sheetName || ''}
                      placeholder="Catálogo Completo"
                      onChange={(e) => {
                        const val = e.target.value;
                        setExternalCatalogsDraft((prev) => ({
                          ...prev,
                          catalogs: (prev?.catalogs || []).map((item, i) =>
                            i === idx ? { ...item, sheetName: val } : item
                          ),
                        }));
                      }}
                    />
                  </div>
                </div>
              </div>
            ))}

            <div className="settings-card-footer">
              <button
                type="submit"
                className="settings-btn-primary"
                disabled={savingKey === 'external_catalogs_config'}
              >
                {savingKey === 'external_catalogs_config' ? (
                  <Loader2 size={16} className="settings-spin" />
                ) : (
                  <Save size={16} />
                )}
                <span>Guardar Catálogos Externos</span>
              </button>
            </div>
          </div>
        </form>
      )}

      {/* ═════════════════════════════════════════════════════════════
          SECCIÓN 5: INVENTARIO, PROVEEDORES, MRP Y PREFERENCIAS UX
          ═════════════════════════════════════════════════════════════ */}
      {activeSection === 'operations_ux' && (
        <div className="settings-panel-stack">
          {/* Tarjeta 5A: Reposición Inteligente (MRP) — Cobertura y Redondeo */}
          <form className="settings-card" onSubmit={handleSaveMrpConfig}>
            <div className="settings-card-head">
              <div>
                <h2>Reposición Inteligente de Stock (MRP) — Cobertura y Redondeo</h2>
                <p>
                  Define cuántos días de venta debe cubrir el Stock Mínimo y el Stock Máximo. Prioridad de aplicación: <strong>Proveedor → Categoría de Insumo → Global</strong>.
                </p>
              </div>
              <button
                type="button"
                className="settings-btn-secondary"
                onClick={async () => {
                  const res = await resetSetting('mrp_stock_config');
                  if (res.success) showToast('Reglas MRP restauradas (3 días mín / 7 días máx)');
                }}
              >
                <RotateCcw size={15} />
                <span>Restaurar</span>
              </button>
            </div>

            <div className="settings-form-grid">
              <div className="settings-field">
                <label>Días Stock Mínimo Global (por defecto)</label>
                <input
                  type="number"
                  step="0.5"
                  min="0.5"
                  max="180"
                  className="settings-input"
                  value={mrpDraft.defaultMinDays}
                  onChange={e => setMrpDraft({ ...mrpDraft, defaultMinDays: e.target.value })}
                />
                <span className="settings-field-help">Punto de alerta de reposición cuando no hay regla específica.</span>
              </div>

              <div className="settings-field">
                <label>Días Stock Máximo Global (por defecto)</label>
                <input
                  type="number"
                  step="0.5"
                  min="0.5"
                  max="365"
                  className="settings-input"
                  value={mrpDraft.defaultMaxDays}
                  onChange={e => setMrpDraft({ ...mrpDraft, defaultMaxDays: e.target.value })}
                />
                <span className="settings-field-help">Objetivo de cobertura total al realizar un pedido de reposición.</span>
              </div>
            </div>

            <div className="settings-toggle-row">
              <div>
                <strong>Redondear Mín/Máx hacia arriba al formato de compra (purchase_format)</strong>
                <p>
                  Si el cálculo exige 1.200 g y compras en bolsas de 1.000 g, redondea hacia arriba al múltiplo exacto del envase (2.000 g).
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={mrpDraft.roundToPurchaseFormat}
                className={`settings-switch ${mrpDraft.roundToPurchaseFormat ? 'is-on' : ''}`}
                onClick={() => setMrpDraft(prev => ({ ...prev, roundToPurchaseFormat: !prev.roundToPurchaseFormat }))}
              >
                <span className="settings-switch-thumb" />
              </button>
            </div>

            {/* Excepciones por Categoría de Insumo */}
            <div className="mrp-overrides-block">
              <div className="mrp-overrides-head">
                <h4>Cobertura por Categoría de Insumo</h4>
                <span>Deja vacío para usar los días globales ({mrpDraft.defaultMinDays}d / {mrpDraft.defaultMaxDays}d)</span>
              </div>
              <div className="mrp-overrides-table">
                {(categories || []).map(cat => {
                  const ov = mrpDraft.categoryOverrides?.[cat.id] || {};
                  return (
                    <div key={cat.id} className={`mrp-override-row ${(ov.minDays !== undefined || ov.maxDays !== undefined) ? 'is-custom' : ''}`}>
                      <span className="mrp-override-name">
                        <Folder size={14} /> {cat.name}
                      </span>
                      <div className="mrp-override-inputs">
                        <label>
                          <span>Mín (d)</span>
                          <input
                            type="number"
                            step="0.5"
                            min="0.5"
                            max="180"
                            placeholder={String(mrpDraft.defaultMinDays)}
                            value={ov.minDays ?? ''}
                            onChange={e => handleMrpOverrideChange('categoryOverrides', cat.id, 'minDays', e.target.value)}
                          />
                        </label>
                        <label>
                          <span>Máx (d)</span>
                          <input
                            type="number"
                            step="0.5"
                            min="0.5"
                            max="365"
                            placeholder={String(mrpDraft.defaultMaxDays)}
                            value={ov.maxDays ?? ''}
                            onChange={e => handleMrpOverrideChange('categoryOverrides', cat.id, 'maxDays', e.target.value)}
                          />
                        </label>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Excepciones por Proveedor (Prioridad 1) */}
            <div className="mrp-overrides-block">
              <div className="mrp-overrides-head">
                <h4>Cobertura por Proveedor (Prioridad máxima)</h4>
                <span>Si un proveedor tiene días definidos, prevalecen sobre la categoría y el global</span>
              </div>
              <div className="mrp-overrides-table">
                {(providers || []).map(prov => {
                  const ov = mrpDraft.providerOverrides?.[prov.id] || {};
                  return (
                    <div key={prov.id} className={`mrp-override-row ${(ov.minDays !== undefined || ov.maxDays !== undefined) ? 'is-custom' : ''}`}>
                      <span className="mrp-override-name">
                        <Truck size={14} /> {prov.name}
                      </span>
                      <div className="mrp-override-inputs">
                        <label>
                          <span>Mín (d)</span>
                          <input
                            type="number"
                            step="0.5"
                            min="0.5"
                            max="180"
                            placeholder="Cat / Global"
                            value={ov.minDays ?? ''}
                            onChange={e => handleMrpOverrideChange('providerOverrides', prov.id, 'minDays', e.target.value)}
                          />
                        </label>
                        <label>
                          <span>Máx (d)</span>
                          <input
                            type="number"
                            step="0.5"
                            min="0.5"
                            max="365"
                            placeholder="Cat / Global"
                            value={ov.maxDays ?? ''}
                            onChange={e => handleMrpOverrideChange('providerOverrides', prov.id, 'maxDays', e.target.value)}
                          />
                        </label>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="settings-card-footer">
              <button type="submit" className="settings-btn-primary" disabled={savingKey === 'mrp_stock_config'}>
                {savingKey === 'mrp_stock_config' ? <Loader2 size={16} className="settings-spin" /> : <Save size={16} />}
                <span>Guardar Reglas MRP</span>
              </button>
            </div>
          </form>

          {/* Tarjeta 5B: Reglas generales de Inventario, Proveedores y UX */}
          <form className="settings-card" onSubmit={handleSaveOpsUx}>
            <div className="settings-card-head">
              <div>
                <h2>Reglas de Inventario, Proveedores y Preferencias UX</h2>
                <p>Unifica alertas de stock mínimo, ventana de KPIs de proveedores y comportamiento de las listas.</p>
              </div>
              <button
                type="button"
                className="settings-btn-secondary"
                onClick={async () => {
                  const res = await resetSetting('operations_ux_config');
                  if (res.success) showToast('Preferencias de inventario y UX restauradas');
                }}
              >
                <RotateCcw size={15} />
                <span>Restaurar</span>
              </button>
            </div>

            <div className="settings-toggle-row">
              <div>
                <strong>Exigir stock mínimo &gt; 0 para alertas en Operaciones</strong>
                <p>Evita falsas alarmas `REP` en insumos cuyo stock mínimo todavía está en 0 (criterio unificado con Proveedores).</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={opsDraft.requirePositiveMinStock}
                className={`settings-switch ${opsDraft.requirePositiveMinStock ? 'is-on' : ''}`}
                onClick={() => setOpsDraft(prev => ({ ...prev, requirePositiveMinStock: !prev.requirePositiveMinStock }))}
              >
                <span className="settings-switch-thumb" />
              </button>
            </div>

            <div className="settings-form-grid">
              <div className="settings-field">
                <label>Ventana de Consumo KPI en Proveedores</label>
                <select
                  className="settings-input"
                  value={opsDraft.providerKpiWindowDays}
                  onChange={e => setOpsDraft({ ...opsDraft, providerKpiWindowDays: Number(e.target.value) })}
                >
                  <option value={15}>Últimos 15 días</option>
                  <option value={30}>Últimos 30 días (Por defecto)</option>
                  <option value={60}>Últimos 60 días</option>
                  <option value={90}>Últimos 90 días</option>
                </select>
              </div>

              <div className="settings-field">
                <label>Umbral de Alerta por Subida de Precio (%)</label>
                <input
                  type="number"
                  step="0.5"
                  min="0.5"
                  max="100"
                  className="settings-input"
                  value={opsDraft.priceIncreaseAlertPct}
                  onChange={e => setOpsDraft({ ...opsDraft, priceIncreaseAlertPct: e.target.value })}
                />
                <span className="settings-field-help">Destaca con aviso rojo los proveedores con subida media ≥ {opsDraft.priceIncreaseAlertPct}%.</span>
              </div>

              <div className="settings-field">
                <label>Ahorro Mínimo para Oportunidades (%)</label>
                <input
                  type="number"
                  step="0.5"
                  min="0.5"
                  max="50"
                  className="settings-input"
                  value={opsDraft.savingsMinPct}
                  onChange={e => setOpsDraft({ ...opsDraft, savingsMinPct: e.target.value })}
                />
                <span className="settings-field-help">Solo sugiere cambiar de proveedor si el ahorro supera este porcentaje.</span>
              </div>

              <div className="settings-field">
                <label>Vista Inicial en Elaboraciones y Bento&amp;Teishoku</label>
                <select
                  className="settings-input"
                  value={opsDraft.defaultListView}
                  onChange={e => setOpsDraft({ ...opsDraft, defaultListView: e.target.value })}
                >
                  <option value="auto">Automático (Cuadrícula en PC / Lista en Móvil)</option>
                  <option value="grid">Siempre Cuadrícula</option>
                  <option value="list">Siempre Lista compacta</option>
                </select>
              </div>
            </div>

            <div className="settings-toggle-row">
              <div>
                <strong>Confirmación de seguridad antes de eliminar registros</strong>
                <p>Muestra un diálogo de confirmación antes de borrar recetas o elaboraciones.</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={opsDraft.confirmBeforeDelete}
                className={`settings-switch ${opsDraft.confirmBeforeDelete ? 'is-on' : ''}`}
                onClick={() => setOpsDraft(prev => ({ ...prev, confirmBeforeDelete: !prev.confirmBeforeDelete }))}
              >
                <span className="settings-switch-thumb" />
              </button>
            </div>

            <div className="settings-subsection-divider" style={{ marginTop: 18, paddingTop: 16, borderTop: '1px solid #e2e8f0' }}>
              <h3 style={{ margin: '0 0 4px', fontSize: '0.96rem', fontWeight: 700, color: '#0f172a' }}>Visualización de Almacén</h3>
              <p style={{ margin: '0 0 12px', fontSize: '0.82rem', color: '#64748b' }}>
                Activa o desactiva elementos visuales del catálogo de insumos para reducir el ruido visual. Ningún dato subyacente se modifica.
              </p>

              <div className="settings-toggle-row">
                <div>
                  <strong>Mostrar descripción secundaria en tarjetas</strong>
                  <p>Muestra la línea de categoría y proveedor (ej. <code>DESPENSA · MERCADONA</code>) debajo del nombre del insumo.</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={opsDraft.warehouse_show_descriptions !== false}
                  className={`settings-switch ${opsDraft.warehouse_show_descriptions !== false ? 'is-on' : ''}`}
                  onClick={() => setOpsDraft(prev => ({ ...prev, warehouse_show_descriptions: prev.warehouse_show_descriptions === false }))}
                >
                  <span className="settings-switch-thumb" />
                </button>
              </div>

              <div className="settings-toggle-row">
                <div>
                  <strong>Mostrar etiquetas de alerta y estado en tarjetas</strong>
                  <p>Muestra etiquetas como <em>Huérfano</em>, <em>Sin proveedor</em>, <em>Revisar etiqueta</em>, variación de precio (▲ +X%) e iconos de alérgenos.</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={opsDraft.warehouse_show_status_badges !== false}
                  className={`settings-switch ${opsDraft.warehouse_show_status_badges !== false ? 'is-on' : ''}`}
                  onClick={() => setOpsDraft(prev => ({ ...prev, warehouse_show_status_badges: prev.warehouse_show_status_badges === false }))}
                >
                  <span className="settings-switch-thumb" />
                </button>
              </div>

              <div className="settings-toggle-row">
                <div>
                  <strong>Mostrar insignia Clase ABC en tarjetas</strong>
                  <p>Muestra la letra de clasificación Pareto (<code>A</code>, <code>B</code>, <code>C</code>) junto al nombre de cada insumo.</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={opsDraft.warehouse_show_abc_badge !== false}
                  className={`settings-switch ${opsDraft.warehouse_show_abc_badge !== false ? 'is-on' : ''}`}
                  onClick={() => setOpsDraft(prev => ({ ...prev, warehouse_show_abc_badge: prev.warehouse_show_abc_badge === false }))}
                >
                  <span className="settings-switch-thumb" />
                </button>
              </div>

              <div className="settings-toggle-row">
                <div>
                  <strong>Mostrar píldoras de filtro de estado y Clase ABC</strong>
                  <p>Muestra los filtros de diagnóstico (<em>Huérfanos</em>, <em>Incompletos</em>, <em>Subida precio</em>, <em>Sin foto</em>, <em>Alérgenos</em>) y <em>Clase A / B / C</em>. Siempre se mantienen <em>Todos</em> y <em>En uso</em>.</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={opsDraft.warehouse_show_filter_pills !== false}
                  className={`settings-switch ${opsDraft.warehouse_show_filter_pills !== false ? 'is-on' : ''}`}
                  onClick={() => setOpsDraft(prev => ({ ...prev, warehouse_show_filter_pills: prev.warehouse_show_filter_pills === false }))}
                >
                  <span className="settings-switch-thumb" />
                </button>
              </div>
            </div>

            {canAuditPhotos && (
              <div className="settings-toggle-row">
                <div>
                  <strong>Auditoría de fotos de insumos</strong>
                  <p>Revisa insumos sin foto, imágenes de baja resolución (&lt; 500 px) y enlaces rotos, y sustitúyelas por imágenes HD.</p>
                </div>
                <button
                  type="button"
                  className="settings-btn-secondary"
                  onClick={() => setPhotoAuditOpen(true)}
                  title="Auditar fotos de insumos (sin foto, baja resolución y enlaces rotos)"
                >
                  <Camera size={15} />
                  <span>Auditar fotos</span>
                  {missingPhotosCount > 0 && (
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        minWidth: 20,
                        height: 20,
                        padding: '0 6px',
                        borderRadius: 999,
                        background: '#dc2626',
                        color: '#ffffff',
                        fontSize: '0.72rem',
                        fontWeight: 700,
                      }}
                    >
                      {missingPhotosCount}
                    </span>
                  )}
                </button>
              </div>
            )}

            <div className="settings-toggle-row">
              <div>
                <strong>Saneamiento seguro de tickets de prueba</strong>
                <p>Archiva pedidos de prueba (ERR, NULL, Mantenimiento, Test) sin tocar el stock actual de inventario.</p>
              </div>
              <button
                type="button"
                className="settings-btn-danger-outline"
                disabled={archivingTests}
                onClick={() => setConfirmArchiveTests(true)}
              >
                {archivingTests ? <Loader2 size={15} className="settings-spin" /> : <Trash2 size={15} />}
                <span>Limpiar tickets de prueba</span>
              </button>
            </div>

            <div className="settings-card-footer">
              <button type="submit" className="settings-btn-primary" disabled={savingKey === 'operations_ux_config'}>
                {savingKey === 'operations_ux_config' ? <Loader2 size={16} className="settings-spin" /> : <Save size={16} />}
                <span>Guardar Preferencias</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ═════════════════════════════════════════════════════════════
          SECCIÓN 0: USUARIOS, PERFILES, PINS Y SEGURIDAD
          ═════════════════════════════════════════════════════════════ */}
      {activeSection === 'users_roles' && (
        <UsersRolesSettingsTab showToast={showToast} />
      )}

      {/* ═════════════════════════════════════════════════════════════
          SECCIÓN 6: SALUD Y SINCRONIZACIÓN GOOGLE SHEETS
          ═════════════════════════════════════════════════════════════ */}
      {activeSection === 'sheets' && (
        <div className="settings-panel-stack">
          <div className="settings-card">
            <div className="settings-card-head">
              <div>
                <h2>Centro de Salud — Google Sheets (“Bachan Escandallos”)</h2>
                <p>
                  Monitor en tiempo real de la cola Outbox (`sheets_sync_outbox`) y disparo seguro de resincronización vía RPC sin exponer secretos.
                </p>
              </div>
              <div className="settings-head-actions">
                <button
                  type="button"
                  className="settings-btn-secondary"
                  onClick={fetchSheetsHealth}
                  disabled={sheetsLoading}
                >
                  <RefreshCw size={15} className={sheetsLoading ? 'settings-spin' : ''} />
                  <span>Actualizar</span>
                </button>
                <a
                  href={sheetsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="settings-btn-primary"
                >
                  <ExternalLink size={15} />
                  <span>Abrir Google Sheet</span>
                </a>
              </div>
            </div>

            {sheetsLoading && !sheetsHealth ? (
              <div className="settings-center-loader">
                <Loader2 className="settings-spin" size={34} />
              </div>
            ) : sheetsHealth ? (
              <>
                <div className={`sheets-status-banner ${sheetsHealth.enabled ? 'is-ok' : 'is-paused'}`}>
                  <div className="sheets-status-left">
                    {sheetsHealth.enabled ? <CheckCircle2 size={20} /> : <AlertTriangle size={20} />}
                    <div>
                      <strong>
                        Motor de sincronización: {sheetsHealth.enabled ? 'ACTIVO' : 'PAUSADO'}
                      </strong>
                      <span>
                        Última sincronización completada: {formatDateTime(sheetsHealth.last_processed_at)} • Último aviso worker: {formatDateTime(sheetsHealth.last_wakeup_at)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="sheets-kpi-grid">
                  <div className="sheets-kpi-card is-done">
                    <span className="sheets-kpi-label">Sincronizados</span>
                    <strong>{sheetsHealth.done_count ?? 0}</strong>
                  </div>
                  <div className="sheets-kpi-card is-pending">
                    <span className="sheets-kpi-label">Pendientes / Curso</span>
                    <strong>{(sheetsHealth.pending_count ?? 0) + (sheetsHealth.processing_count ?? 0)}</strong>
                  </div>
                  <div className="sheets-kpi-card is-retry">
                    <span className="sheets-kpi-label">En Reintento</span>
                    <strong>{sheetsHealth.retry_count ?? 0}</strong>
                  </div>
                  <div className={`sheets-kpi-card ${(sheetsHealth.failed_count ?? 0) > 0 ? 'is-failed' : ''}`}>
                    <span className="sheets-kpi-label">Fallidos</span>
                    <strong>{sheetsHealth.failed_count ?? 0}</strong>
                  </div>
                </div>

                <div className="sheets-actions-bar">
                  <button
                    type="button"
                    className="settings-btn-primary"
                    disabled={!!sheetsActionMode}
                    onClick={() => handleTriggerSheetsSync('drain')}
                  >
                    {sheetsActionMode === 'drain' ? <Loader2 size={15} className="settings-spin" /> : <RefreshCw size={15} />}
                    <span>Procesar cola ahora</span>
                  </button>

                  <button
                    type="button"
                    className="settings-btn-secondary"
                    disabled={!!sheetsActionMode}
                    onClick={() => handleTriggerSheetsSync('retry_failed')}
                  >
                    {sheetsActionMode === 'retry_failed' ? <Loader2 size={15} className="settings-spin" /> : <RotateCcw size={15} />}
                    <span>Reintentar fallidos</span>
                  </button>

                  <button
                    type="button"
                    className="settings-btn-secondary"
                    disabled={!!sheetsActionMode}
                    onClick={() => handleTriggerSheetsSync('provider_kpis_sync')}
                  >
                    {sheetsActionMode === 'provider_kpis_sync' ? <Loader2 size={15} className="settings-spin" /> : <BarChart3 size={15} />}
                    <span>Sincronizar KPIs Proveedores</span>
                  </button>

                  <button
                    type="button"
                    className="settings-btn-danger-outline"
                    disabled={!!sheetsActionMode}
                    onClick={() => setConfirmFullSync(true)}
                  >
                    {sheetsActionMode === 'full_sync' ? <Loader2 size={15} className="settings-spin" /> : <FileSpreadsheet size={15} />}
                    <span>Resincronización completa</span>
                  </button>
                </div>

                {/* Lista de errores recientes si los hubiera */}
                <div className="sheets-errors-section">
                  <h3>Eventos recientes con error o reintento</h3>
                  {Array.isArray(sheetsHealth.recent_errors) && sheetsHealth.recent_errors.length > 0 ? (
                    <div className="sheets-errors-list">
                      {sheetsHealth.recent_errors.map(err => (
                        <div key={err.id} className="sheets-error-row">
                          <div>
                            <strong>{err.entity_type} · {err.operation}</strong>
                            <p>{err.last_error || 'Error sin detalle'}</p>
                          </div>
                          <span className="sheets-error-meta">
                            {err.status} (x{err.retry_count}) · {formatDateTime(err.updated_at)}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="sheets-healthy-box">
                      <CheckCircle2 size={18} />
                      <span>Cola limpia: no hay errores ni eventos atascados en Google Sheets.</span>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="settings-empty-note">No se encontraron datos en `v_sheets_sync_health`.</div>
            )}
          </div>
        </div>
      )}

      {/* Modales de confirmación */}
      <ConfirmationModal
        isOpen={!!confirmDelete}
        onClose={() => setConfirmDelete(null)}
        onConfirm={handleDeleteCategory}
        title={`¿Eliminar ${activeCatTab === 'subs' ? 'subcategoría' : 'categoría'}?`}
        message={`¿Estás seguro de eliminar "${confirmDelete?.name}"? Esto podría desligar elementos asociados.`}
      />

      <ConfirmationModal
        isOpen={confirmResetTicket}
        onClose={() => setConfirmResetTicket(false)}
        onConfirm={handleResetTicketCounter}
        title="¿Reiniciar contador de tickets?"
        message="El próximo ticket emitido en el TPV volverá a ser el #0001 en todos los dispositivos."
        confirmText="REINICIAR"
        cancelText="CANCELAR"
      />

      <ConfirmationModal
        isOpen={confirmFullSync}
        onClose={() => setConfirmFullSync(false)}
        onConfirm={() => handleTriggerSheetsSync('full_sync')}
        title="¿Lanzar resincronización completa?"
        message="Reescribirá y reconciliará proveedores, insumos, sub-recetas y recetas en 'Bachan Escandallos'. Úsalo solo si notas desajustes en la hoja."
        confirmText="RESINCRONIZAR"
        cancelText="CANCELAR"
      />
      <ConfirmationModal
        isOpen={confirmArchiveTests}
        onClose={() => setConfirmArchiveTests(false)}
        onConfirm={handleArchiveTestTickets}
        title="¿Limpiar tickets de prueba?"
        message="Archivará de forma segura los tickets de prueba (ERR, NULL, Mantenimiento, Test) para que no aparezcan en el historial ni en las métricas, sin modificar el stock actual de insumos."
        confirmText="LIMPIAR PRUEBAS"
        cancelText="CANCELAR"
      />

      {photoAuditOpen && (
        <PhotoAuditModal
          isOpen={photoAuditOpen}
          onClose={() => setPhotoAuditOpen(false)}
          ingredients={ingredients}
          onUpdateIngredient={updateIngredient}
          onRefresh={fetchIngredients}
        />
      )}
    </div>
  );
}
