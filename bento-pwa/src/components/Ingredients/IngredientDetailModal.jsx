import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Save,
  Loader2,
  Camera,
  Scale,
  Package,
  Store,
  AlertCircle,
  LineChart,
  Eye,
  ShieldAlert,
  MapPin,
  TrendingUp,
} from 'lucide-react';
import { supabase } from '../../lib/supabaseClient';
import { useAuth } from '../../hooks/useAuth';
import { useStaffSession } from '../../hooks/useStaffSession';
import { useAppSettings } from '../../hooks/useAppSettings';
import { useLanguage } from '../../i18n/LanguageContext';
import { useUnits } from '../../hooks/useUnits';
import { useProviders } from '../../hooks/useProviders';
import { useIngredientCategories } from '../../hooks/useIngredientCategories';
import AllergenSelector from '../Common/AllergenSelector';
import { AllergenBadges } from '../Common/AllergenBadges';
import NumPad from '../Common/NumPad';
import PhotoSelector from '../Common/PhotoSelector';
import PriceHistory from './PriceHistory';
import PriceImpactModal from './PriceImpactModal';
import {
  STORAGE_LOCATIONS,
  computePriceVariation,
  isPriceSurge,
} from '../../utils/inventoryAnalytics';
import { compressImage, prepareImageForUpload, uploadImage, blobToBase64 } from '../../lib/imageUtils';
import { scanProductWithNana } from '../../lib/geminiClient';
import { canUseNana } from '../../lib/staffPermissions';
import './IngredientDetailModal.css';

// ─── Shared Cost Calculation ──────────────────────────────────────────────────
export function computeNetCost(purchasePrice, purchaseFormat, calculationType, wastePercent) {
  const format = parseFloat(purchaseFormat) || 0;
  const price = parseFloat(purchasePrice) || 0;
  const waste = parseFloat(wastePercent) || 0;
  if (format <= 0) return 0;

  const grossCost =
    calculationType === 'unidad' ? price / format : (price / format) * 1000;

  const divisor =
    waste < 0
      ? 1 + Math.abs(waste) / 100
      : Math.max(1 - waste / 100, 0.01);

  return grossCost / divisor;
}

const RESTRICTED_ROLES = new Set([
  'cocinero',
  'cook',
  'kitchen_staff',
  'sala',
  'responsable_sala',
  'waiter',
  'staff',
]);

/**
 * Resuelve permisos de catálogo y precios a partir del perfil activo (si existe).
 * Por defecto devuelve true cuando no hay restricción activa.
 */
export function resolveIngredientPermissions(user, overrideCanViewPrices, overrideCanEditCatalog) {
  const roleRaw = String(
    user?.user_metadata?.role ||
      user?.app_metadata?.role ||
      user?.role_profile ||
      ''
  )
    .trim()
    .toLowerCase();

  const isRestrictedRole = roleRaw ? RESTRICTED_ROLES.has(roleRaw) : false;

  const canViewPrices =
    overrideCanViewPrices !== undefined ? Boolean(overrideCanViewPrices) : !isRestrictedRole;
  const canEditCatalog =
    overrideCanEditCatalog !== undefined ? Boolean(overrideCanEditCatalog) : !isRestrictedRole;

  return { canViewPrices, canEditCatalog };
}

const formatQty = (val, calcType) => {
  const n = Number(val || 0);
  if (calcType === 'unidad') {
    return `${Number.isInteger(n) ? n : n.toFixed(1).replace('.', ',')} ud`;
  }
  if (n >= 1000) {
    const kg = n / 1000;
    return `${Number.isInteger(kg) ? kg : kg.toFixed(2).replace(/\.?0+$/, '').replace('.', ',')} kg`;
  }
  return `${Math.round(n)} g`;
};

const formatPurchaseFormatLabel = (formatVal, calcType) => {
  const n = Number(formatVal || 0);
  if (!Number.isFinite(n) || n <= 0) return 'Sin formato definido';
  if (calcType === 'unidad') {
    return `${n} ${n === 1 ? 'ud' : 'uds / envase'}`;
  }
  if (n >= 1000) {
    const kg = n / 1000;
    return `${Number.isInteger(kg) ? kg : kg.toFixed(2).replace(/\.?0+$/, '').replace('.', ',')} kg (${Math.round(n)} g)`;
  }
  return `${n} g`;
};

export default function IngredientDetailModal({
  ingredient = {},
  onClose,
  onSave,
  loading = false,
  canViewPrices: canViewPricesProp,
  canEditCatalog: canEditCatalogProp,
}) {
  const { user } = useAuth();
  const { activeStaff, permissions: staffPerms } = useStaffSession();
  const resolvedBase = resolveIngredientPermissions(user, canViewPricesProp, canEditCatalogProp);
  const canViewPrices =
    canViewPricesProp !== undefined
      ? Boolean(canViewPricesProp)
      : activeStaff
      ? Boolean(staffPerms?.can_view_costs)
      : resolvedBase.canViewPrices;
  const canEditCatalog =
    canEditCatalogProp !== undefined
      ? Boolean(canEditCatalogProp)
      : activeStaff
      ? Boolean(staffPerms?.can_edit_catalog)
      : resolvedBase.canEditCatalog;

  const { units } = useUnits();
  const { providers, addProvider } = useProviders();
  const { categories } = useIngredientCategories();
  const { businessConfig } = useAppSettings();
  const { t, isJa, lang } = useLanguage();
  const nanaAllowed = canUseNana(activeStaff);
  const [duplicateWarning, setDuplicateWarning] = useState(null);
  const [scanAnalyzing, setScanAnalyzing] = useState(false);
  const [subcategories, setSubcategories] = useState([]);
  const [numPad, setNumPad] = useState(null);
  const [showAddProvider, setShowAddProvider] = useState(false);
  const [newProviderName, setNewProviderName] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const [brandSuggestions, setBrandSuggestions] = useState([]);

  useEffect(() => {
    let active = true;
    supabase
      .from('ingredients')
      .select('brand')
      .not('brand', 'is', null)
      .then(({ data }) => {
        if (!active || !Array.isArray(data)) return;
        const map = new Map();
        for (const row of data) {
          const clean = String(row?.brand || '').trim();
          if (!clean) continue;
          const key = clean.toLocaleLowerCase('es');
          if (!map.has(key)) map.set(key, clean);
        }
        const sorted = Array.from(map.values()).sort((a, b) =>
          a.localeCompare(b, 'es', { sensitivity: 'base' })
        );
        setBrandSuggestions(sorted);
      });
    return () => { active = false; };
  }, []);
  const [showImpactModal, setShowImpactModal] = useState(false);

  const isNew = !ingredient?.id;
  const priceSurgeThresholdPct = Number(businessConfig?.priceSurgeThresholdPct ?? 5);
  const priceVariation = computePriceVariation(ingredient);
  const hasPriceSurge = !isNew && isPriceSurge(ingredient, priceSurgeThresholdPct);

  const [form, setForm] = useState({
    name: ingredient.name || '',
    japanese_name: ingredient.japanese_name || '',
    purchase_format: ingredient.purchase_format || '',
    purchase_price: ingredient.purchase_price ?? '',
    cost_per_unit: ingredient.cost_per_unit ?? '',
    provider: ingredient.provider || '',
    provider_id: ingredient.provider_id || '',
    unit_id: ingredient.unit_id || '',
    category_id: ingredient.category_id || '',
    subcategory_id: ingredient.subcategory_id || '',
    image_url: ingredient.image_url || '',
    brand: ingredient.brand || '',
    barcode: ingredient.barcode || '',
    calculation_type: ingredient.calculation_type || 'peso',
    waste_percentage: ingredient.waste_percentage || 0,
    waste_type: ingredient.waste_type || 'Limpieza/Procesado',
    is_published: ingredient.is_published || false,
    sale_price: ingredient.sale_price || 0,
    provider_product_code: ingredient.provider_product_code || '',
    allergens: Array.isArray(ingredient.allergens) ? ingredient.allergens : [],
    allergens_reviewed: isNew ? true : Boolean(ingredient.allergens_reviewed),
    stock_mode: ingredient.stock_mode === 'manual' ? 'manual' : 'auto',
    stock: ingredient.stock ?? 0,
    min_stock: ingredient.min_stock ?? 0,
    max_stock: ingredient.max_stock ?? 0,
    storage_location: ingredient.storage_location || '',
  });

  const [scanning, setScanning] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [capturedImages, setCapturedImages] = useState([]);
  const [scanStep, setScanStep] = useState(0);

  // Cerrar con Escape (deteniendo propagación para no cerrar modales inferiores)
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (numPad) {
          setNumPad(null);
        } else {
          onClose?.();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose, numPad]);

  // Subcategorías
  useEffect(() => {
    if (!form.category_id) {
      setSubcategories([]);
      return;
    }
    async function load() {
      const { data } = await supabase
        .from('subcategories')
        .select('id, name, sort_order')
        .eq('category_id', form.category_id)
        .order('sort_order', { ascending: true })
        .order('name', { ascending: true });
      setSubcategories(data || []);
    }
    load();
  }, [form.category_id]);

  const set = (key, val) => setForm((f) => ({ ...f, [key]: val }));

  const handleUpload = async (file) => {
    setUploadingPhoto(true);
    try {
      const readyBlob = await prepareImageForUpload(file);
      const url = await uploadImage(readyBlob);
      set('image_url', url);
      return url;
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleRemoveImage = () => set('image_url', '');

  const startNanaScan = () => {
    if (!nanaAllowed) return;
    setDuplicateWarning(null);
    setScanAnalyzing(false);
    setScanning(true);
    setScanStep(1);
    setCapturedImages([]);
  };

  const analyzeCapturedPhotos = async (imgs) => {
    if (!imgs || imgs.length === 0) return;
    setScanAnalyzing(true);
    setScanStep(4);
    try {
      const response = await scanProductWithNana({
        staffId: activeStaff?.id,
        lang,
        imagesBase64: imgs,
      });

      const ext = response?.extracted || {};
      if (ext.name) set('name', ext.name);
      if (ext.japanese_name) set('japanese_name', ext.japanese_name);
      if (ext.brand) set('brand', ext.brand);
      if (ext.barcode) set('barcode', ext.barcode);
      if (ext.purchase_format !== null && ext.purchase_format !== undefined) {
        set('purchase_format', String(ext.purchase_format));
      }
      if (ext.calculation_type === 'peso' || ext.calculation_type === 'unidad') {
        set('calculation_type', ext.calculation_type);
      }
      if (ext.storage_location) {
        set('storage_location', ext.storage_location);
      }
      if (Array.isArray(ext.allergens) && ext.allergens.length > 0) {
        set('allergens', ext.allergens);
      }
      if (ext.category_name) {
        const cat = categories.find(
          (c) =>
            c.name.toUpperCase() === ext.category_name.toUpperCase() ||
            c.name.toUpperCase().includes(ext.category_name.toUpperCase())
        );
        if (cat) set('category_id', cat.id);
      }
      if (ext.unit_name) {
        const unit = units.find((u) => u.name.toLowerCase() === ext.unit_name.toLowerCase());
        if (unit) set('unit_id', unit.id);
      }

      if (response?.duplicateMatch) {
        setDuplicateWarning(response.duplicateMatch);
      }

      if (!form.image_url && imgs.length > 0) {
        const url = await uploadImage(
          await (await fetch(`data:image/jpeg;base64,${imgs[0]}`)).blob()
        );
        set('image_url', url);
      }

      setScanning(false);
      setScanStep(0);
    } catch (err) {
      alert('Error en el escaneo: ' + err.message);
      setScanning(false);
      setScanStep(0);
    } finally {
      setScanAnalyzing(false);
    }
  };

  const capturePhoto = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const compressed = await compressImage(file);
      const base64 = await blobToBase64(compressed);

      const newImages = [...capturedImages, base64];
      setCapturedImages(newImages);

      if (newImages.length < 3) {
        setScanStep(newImages.length + 1);
      } else {
        await analyzeCapturedPhotos(newImages);
      }
    } catch (err) {
      alert('Error al capturar foto: ' + err.message);
      setScanning(false);
      setScanStep(0);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    e.stopPropagation();

    if (!canEditCatalog) return;

    const format = form.purchase_format ? parseFloat(form.purchase_format) : null;
    const price = form.purchase_price !== '' ? parseFloat(form.purchase_price) : null;
    const wasteVal = parseFloat(form.waste_percentage) || 0;
    const stockVal = form.stock !== '' && form.stock !== null ? parseFloat(form.stock) : 0;
    const minStockVal = form.min_stock !== '' && form.min_stock !== null ? parseFloat(form.min_stock) : 0;
    const maxStockVal = form.max_stock !== '' && form.max_stock !== null ? parseFloat(form.max_stock) : 0;

    if (!form.name || form.name.trim() === '') {
      alert('Por favor, indica el nombre del ingrediente.');
      return;
    }
    if (canViewPrices && (form.purchase_price === '' || form.purchase_price === null)) {
      alert('Falta el precio de compra.');
      return;
    }
    if (!form.category_id) {
      alert('Selecciona una categoría.');
      return;
    }
    if (!form.subcategory_id) {
      alert('Selecciona una subcategoría.');
      return;
    }

    const payload = {
      name: form.name,
      japanese_name: (form.japanese_name || '').trim() || null,
      purchase_format: format,
      ...(canViewPrices ? { purchase_price: price } : {}),
      provider_id: form.provider_id || null,
      unit_id:
        form.calculation_type === 'peso'
          ? 'c39f0ea5-5325-4876-8395-940b4995ce4a'
          : '6b013d2c-2079-41fc-a210-2f8e1cb11e41',
      category_id: form.category_id || null,
      subcategory_id: form.subcategory_id || null,
      image_url: form.image_url || null,
      brand: form.brand || null,
      barcode: form.barcode || null,
      calculation_type: form.calculation_type,
      waste_percentage: wasteVal,
      waste_type: form.waste_type || null,
      ...(canViewPrices
        ? {
            is_published: form.is_published || false,
            sale_price: form.sale_price !== '' ? parseFloat(form.sale_price) : 0,
          }
        : {}),
      provider_product_code: form.provider_product_code || null,
      supplier_sku: form.provider_product_code || null,
      allergens: Array.isArray(form.allergens) ? form.allergens : [],
      allergens_reviewed: Boolean(form.allergens_reviewed),
      stock_mode: form.stock_mode === 'manual' ? 'manual' : 'auto',
      stock: Number.isFinite(stockVal) ? stockVal : 0,
      min_stock: Number.isFinite(minStockVal) ? minStockVal : 0,
      max_stock: Number.isFinite(maxStockVal) ? maxStockVal : 0,
      storage_location: (form.storage_location || '').trim() || null,
    };

    await onSave?.(payload);
  };

  const dynamicCost = computeNetCost(
    form.purchase_price,
    form.purchase_format,
    form.calculation_type,
    form.waste_percentage
  );

  const handlePvpClick = () => {
    setNumPad({
      field: 'sale_price',
      label: 'Precio de Venta (PVP)',
      value: form.sale_price,
    });
  };

  // ── MODO CONSULTA OPERATIVA (Sin permiso de edición de catálogo) ────────────
  if (!canEditCatalog && !isNew) {
    const categoryName =
      ingredient.category_name ||
      ingredient.categories?.name ||
      categories.find((c) => c.id === form.category_id)?.name ||
      'Sin categoría';
    const subcategoryName =
      ingredient.subcategory_name ||
      ingredient.subcategories?.name ||
      subcategories.find((s) => s.id === form.subcategory_id)?.name ||
      '—';
    const providerName =
      ingredient.provider_name ||
      (Array.isArray(ingredient.providers) ? ingredient.providers[0]?.name : ingredient.providers?.name) ||
      providers.find((p) => p.id === form.provider_id)?.name ||
      ingredient.provider ||
      'Sin proveedor';

    const numStock = Number(form.stock || 0);
    const numMin = Number(form.min_stock || 0);
    const isLow = numMin > 0 && numStock <= numMin;
    const initials = (form.name || 'IN').slice(0, 2).toUpperCase();

    return createPortal(
      <div
        className="idm-backdrop"
        onClick={(e) => {
          e.stopPropagation();
          onClose?.();
        }}
        role="dialog"
        aria-modal="true"
        aria-label={`Consulta operativa de ${form.name}`}
      >
        <div className="idm-card" onClick={(e) => e.stopPropagation()}>
          <header className="idm-ro-header">
            <div className="idm-ro-header-left">
              <div className="idm-ro-thumb">
                {form.image_url ? <img src={form.image_url} alt={form.name} /> : initials}
              </div>
              <div style={{ minWidth: 0 }}>
                <h2 className="idm-ro-title">{form.name}</h2>
                <span className="idm-ro-badge">
                  <Eye size={12} />
                  Consulta Operativa (Solo lectura)
                </span>
              </div>
            </div>
            <button type="button" className="idm-ro-close" onClick={onClose} aria-label="Cerrar">
              <X size={20} />
            </button>
          </header>

          <div className="idm-ro-body">
            {/* Niveles de Stock */}
            <div className="idm-ro-stock-strip">
              <div className={`idm-ro-stat ${isLow ? 'is-low' : ''}`}>
                <span className="idm-ro-stat-label">Stock Actual</span>
                <span className="idm-ro-stat-val">{formatQty(form.stock, form.calculation_type)}</span>
              </div>
              <div className="idm-ro-stat">
                <span className="idm-ro-stat-label">Stock Mínimo</span>
                <span className="idm-ro-stat-val">{formatQty(form.min_stock, form.calculation_type)}</span>
              </div>
              <div className="idm-ro-stat">
                <span className="idm-ro-stat-label">Stock Máximo</span>
                <span className="idm-ro-stat-val">{formatQty(form.max_stock, form.calculation_type)}</span>
              </div>
              <div className="idm-ro-stat">
                <span className="idm-ro-stat-label">Modo MRP</span>
                <span className="idm-ro-stat-val" style={{ fontSize: '0.92rem' }}>
                  {form.stock_mode === 'manual' ? 'Manual' : 'Automático'}
                </span>
              </div>
            </div>

            {/* Datos Operativos */}
            <div className="idm-ro-grid">
              <div className="idm-ro-field">
                <div className="idm-ro-field-label">Categoría / Subcategoría</div>
                <div className="idm-ro-field-value">
                  {categoryName} · {subcategoryName}
                </div>
              </div>

              <div className="idm-ro-field">
                <div className="idm-ro-field-label">Proveedor</div>
                <div className="idm-ro-field-value">{providerName}</div>
              </div>

              <div className="idm-ro-field">
                <div className="idm-ro-field-label">Formato de Compra</div>
                <div className="idm-ro-field-value">
                  {formatPurchaseFormatLabel(form.purchase_format, form.calculation_type)}
                </div>
              </div>

              <div className="idm-ro-field">
                <div className="idm-ro-field-label">Marca / Ref. Proveedor</div>
                <div className="idm-ro-field-value">
                  {form.brand || '—'}
                  {form.provider_product_code ? ` · Ref: ${form.provider_product_code}` : ''}
                </div>
              </div>

              <div className="idm-ro-field" style={{ gridColumn: '1 / -1' }}>
                <div className="idm-ro-field-label" style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                  <MapPin size={12} /> Ubicación en Almacén
                </div>
                <div className="idm-ro-field-value">{form.storage_location || 'Sin ubicación asignada'}</div>
              </div>
            </div>

            {/* 14 Alérgenos UE 1169/2011 */}
            <div className="idm-ro-allergens-box">
              <div
                className="idm-ro-field-label"
                style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '10px' }}
              >
                <ShieldAlert size={14} />
                <span>Alérgenos declarados (UE 1169/2011)</span>
              </div>
              {Array.isArray(form.allergens) && form.allergens.length > 0 ? (
                <AllergenBadges allergens={form.allergens} />
              ) : (
                <span style={{ fontSize: '0.86rem', color: '#64748b', fontWeight: 600 }}>
                  {form.allergens_reviewed
                    ? 'Sin alérgenos declarados (etiqueta revisada).'
                    : 'Pendiente de revisión de etiqueta de alérgenos.'}
                </span>
              )}
            </div>
          </div>

          <div className="idm-ro-footer">
            <button type="button" className="btn-secondary" onClick={onClose}>
              Cerrar
            </button>
          </div>
        </div>
      </div>,
      document.body
    );
  }

  // ── MODO EDICIÓN COMPLETA (Administrador / Jefe de Cocina) ──────────────────
  return createPortal(
    <div
      className="idm-backdrop"
      onClick={(e) => {
        e.stopPropagation();
        onClose?.();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={isNew ? 'Nuevo insumo' : `Editar ${form.name}`}
    >
      <div className="idm-card modal-card" style={{ paddingTop: '2rem' }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header border-b-0 pb-0">
          <div className="flex flex-col w-full pr-8">
            <div className="modal-title">
              <span className="text-slate-400 whitespace-nowrap">
                {isNew ? (isJa ? '新規:' : 'Añadir:') : (isJa ? '編集:' : 'Editar:')}
              </span>
              <input
                className="modal-title-input"
                value={form.name}
                onChange={(e) => set('name', e.target.value)}
                placeholder={t('warehouse.detail.name')}
                autoFocus={isNew}
              />
            </div>
            <div style={{ marginTop: '8px', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span style={{ fontSize: '0.72rem', fontWeight: 800, color: '#64748b', whiteSpace: 'nowrap' }}>
                🇯🇵 {t('common.japaneseNameLabel')}:
              </span>
              <input
                type="text"
                className="idm-modern-input idm-modern-input--ja"
                value={form.japanese_name}
                onChange={(e) => set('japanese_name', e.target.value)}
                placeholder={t('common.japaneseNamePlaceholder')}
              />
            </div>
            {!isNew && <p className="text-xs text-slate-400 mt-1">ID: {ingredient.id.substring(0, 8)}</p>}
          </div>
          <button type="button" className="modal-close-btn" onClick={onClose} aria-label="Cerrar">
            <X size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="modal-form pt-4">
          {/* SECCIÓN DE IMAGEN Y NANA SCAN */}
          <div className="mb-8 p-1">
            <PhotoSelector
              imageUrl={form.image_url}
              onUpload={handleUpload}
              onRemove={handleRemoveImage}
              onNanaScan={nanaAllowed && canEditCatalog ? startNanaScan : null}
              uploading={uploadingPhoto}
              label="Foto del Insumo"
              placeholder="Haz clic para subir foto"
            />

            {scanning && createPortal(
              <div
                className="fixed inset-0 bg-slate-900/95 flex flex-col items-center justify-center text-white p-6 text-center animate-in fade-in zoom-in duration-300"
                style={{ zIndex: 10210 }}
                onClick={(e) => e.stopPropagation()}
              >
                {scanStep < 4 ? (
                  <>
                    <div className="w-20 h-20 bg-sky-500/20 rounded-full flex items-center justify-center mb-6 animate-pulse border-2 border-sky-500/30">
                      <Camera size={40} className="text-sky-400" />
                    </div>
                    <h3 className="text-2xl font-bold mb-3">
                      {scanStep === 1 && 'Paso 1: Foto Frontal'}
                      {scanStep === 2 && 'Paso 2: Tabla Nutricional'}
                      {scanStep === 3 && 'Paso 3: Código de Barras'}
                    </h3>
                    <p className="text-slate-400 text-sm mb-8 max-w-xs">
                      {scanStep === 1 && 'Muestra el envase de frente para reconocer marca y nombre.'}
                      {scanStep === 2 && 'Asegura que el texto de la tabla sea legible.'}
                      {scanStep === 3 && 'Céntralo bien para extraer el código EAN.'}
                    </p>
                    <label className="bg-sky-500 text-white px-10 py-5 rounded-3xl font-black text-lg flex items-center gap-4 cursor-pointer hover:bg-sky-600 transition-all shadow-xl active:scale-95">
                      <Camera size={28} />
                      CAPTURA {scanStep}/3
                      <input type="file" accept="image/*" capture="environment" style={{ display: 'none' }} onChange={capturePhoto} />
                    </label>
                    {capturedImages.length >= 1 && (
                      <button
                        type="button"
                        disabled={scanAnalyzing}
                        onClick={() => analyzeCapturedPhotos(capturedImages)}
                        className="mt-4 bg-emerald-500 text-white px-8 py-3.5 rounded-2xl font-extrabold text-sm hover:bg-emerald-600 transition-all shadow-lg"
                      >
                        Analizar ahora con Nana ({capturedImages.length} {capturedImages.length === 1 ? 'foto' : 'fotos'})
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setScanning(false);
                        setScanStep(0);
                      }}
                      className="mt-10 text-slate-500 font-bold hover:text-white transition-colors underline underline-offset-8"
                    >
                      Descartar escaneo
                    </button>
                  </>
                ) : (
                  <div className="flex flex-col items-center">
                    <div className="w-20 h-20 border-4 border-sky-500 border-t-transparent rounded-full animate-spin mb-6" />
                    <h3 className="text-2xl font-bold mb-2">Nana está procesando...</h3>
                    <p className="text-slate-400 text-sm">Extrayendo datos con IA de bajo coste</p>
                  </div>
                )}
              </div>,
              document.body
            )}
          </div>

          {duplicateWarning && (
            <div
              style={{
                marginBottom: '12px',
                padding: '10px 14px',
                borderRadius: '12px',
                background: '#fffbeb',
                border: '1px solid #f59e0b',
                color: '#92400e',
                fontSize: '0.84rem',
                fontWeight: 700,
              }}
            >
              ⚠️ Posible duplicado en Almacén: <strong>{duplicateWarning.name}</strong>
              {duplicateWarning.barcode ? ` (EAN: ${duplicateWarning.barcode})` : ''}. Revisa antes de guardar para evitar duplicar la ficha.
            </div>
          )}

          {/* Fila: Marca, Proveedor y Código de Barras */}
          <div className="idm-meta-grid">
            <div className="form-group" style={{ minWidth: 0 }}>
              <label className="form-label text-slate-500">Marca</label>
              <input
                className="idm-modern-input"
                type="text"
                list="idm-brand-suggestions"
                placeholder="Ej: Gallo"
                value={form.brand}
                onChange={(e) => set('brand', e.target.value)}
              />
              <datalist id="idm-brand-suggestions">
                {brandSuggestions.map((b) => (
                  <option key={b} value={b} />
                ))}
              </datalist>
            </div>
            <div className="form-group" style={{ minWidth: 0 }}>
              <label className="form-label text-slate-500">Ref. Proveedor</label>
              <input
                className="idm-modern-input"
                type="text"
                placeholder="Cód. Producto"
                value={form.provider_product_code}
                onChange={(e) => set('provider_product_code', e.target.value)}
              />
            </div>
            <div className="form-group" style={{ minWidth: 0 }}>
              <label className="form-label text-slate-500">Código de Barras</label>
              <input
                className="idm-modern-input uppercase"
                type="text"
                inputMode="numeric"
                placeholder="EAN"
                value={form.barcode}
                onChange={(e) => set('barcode', e.target.value)}
              />
            </div>
          </div>

          {/* Fila 1: Clasificación */}
          <div className="flex flex-col md:flex-row gap-4 mb-4">
            <div className="flex-1 min-w-0">
              <label className="form-label text-slate-500 font-bold text-[10px] uppercase tracking-wider mb-1">Categoría *</label>
              <div className="provider-filter-premium mt-0">
                <select
                  style={{ height: '42px', fontSize: '11px' }}
                  value={form.category_id}
                  onChange={(e) => {
                    set('category_id', e.target.value);
                    set('subcategory_id', '');
                  }}
                >
                  <option value="">— Elegir Categoría —</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex-1 min-w-0">
              <label className="form-label text-slate-500 font-bold text-[10px] uppercase tracking-wider mb-1">Subcategoría *</label>
              <div className="provider-filter-premium mt-0">
                <select
                  style={{ height: '42px', fontSize: '11px' }}
                  value={form.subcategory_id}
                  onChange={(e) => set('subcategory_id', e.target.value)}
                  disabled={!form.category_id}
                >
                  <option value="">— Elegir Subcategoría —</option>
                  {subcategories.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Fila 1.5: Ubicación en Almacén */}
          <div className="mb-4">
            <label className="form-label text-slate-500 font-bold text-[10px] uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
              <MapPin size={12} /> Ubicación en Almacén
            </label>
            <div className="flex flex-wrap gap-1.5 mb-2">
              {STORAGE_LOCATIONS.map((loc) => (
                <button
                  key={loc}
                  type="button"
                  onClick={() => set('storage_location', form.storage_location === loc ? '' : loc)}
                  style={{
                    padding: '5px 10px',
                    borderRadius: '999px',
                    fontSize: '11px',
                    fontWeight: 700,
                    border: `1px solid ${form.storage_location === loc ? '#0f172a' : '#cbd5e1'}`,
                    background: form.storage_location === loc ? '#0f172a' : '#f8fafc',
                    color: form.storage_location === loc ? '#f5e6c8' : '#475569',
                    cursor: 'pointer',
                  }}
                >
                  {loc}
                </button>
              ))}
            </div>
            <input
              type="text"
              className="idm-modern-input"
              placeholder="Ubicación personalizada (opcional, ej. Cámara 2 - Balda media)..."
              value={form.storage_location}
              onChange={(e) => set('storage_location', e.target.value)}
            />
          </div>

          {/* Fila 2: Datos de Factura */}
          <div className="form-row mb-4">
            <div className="form-group">
              <label className="form-label text-slate-500">
                Formato de Compra{' '}
                <span className="text-slate-400 font-normal text-[10px]">
                  {form.calculation_type === 'unidad' ? '(unidades/piezas)' : '(en gramos)'}
                </span>
              </label>
              <div
                className="numpad-control bg-slate-50"
                data-keypad-trigger="true"
                tabIndex={0}
                onClick={() => setNumPad({ field: 'purchase_format', label: 'Formato de Compra', value: form.purchase_format })}
              >
                {form.purchase_format || <span className="numpad-placeholder">Ej: 5.000</span>}
              </div>
            </div>

            {canViewPrices && (
              <div className="form-group">
                <label className="form-label text-slate-500">Precio de Compra (€)</label>
                <div
                  className="numpad-control bg-slate-50"
                  data-keypad-trigger="true"
                  tabIndex={0}
                  onClick={() => setNumPad({ field: 'purchase_price', label: 'Precio de Compra', value: form.purchase_price })}
                >
                  {form.purchase_price !== '' && form.purchase_price !== null
                    ? form.purchase_price
                    : <span className="numpad-placeholder">Ej: 8.50</span>}
                </div>
              </div>
            )}
          </div>

          {/* Fila 3: Logística */}
          <div className="form-row mb-6">
            <div className="form-group mb-6">
              <label className="form-label text-slate-500">Escenario de Salida</label>
              <div className="segmented-control">
                <button
                  type="button"
                  className={`segment-btn ${form.calculation_type === 'peso' ? 'active' : ''}`}
                  onClick={() => set('calculation_type', 'peso')}
                >
                  <div className="icon-bg">
                    <Scale size={18} />
                  </div>
                  <span className="segment-label">Peso (Kg/L)</span>
                </button>
                <button
                  type="button"
                  className={`segment-btn ${form.calculation_type === 'unidad' ? 'active' : ''}`}
                  onClick={() => set('calculation_type', 'unidad')}
                >
                  <div className="icon-bg">
                    <Package size={18} />
                  </div>
                  <span className="segment-label">Unidades (Pzs)</span>
                </button>
              </div>
            </div>
            <div className="form-group relative">
              <label className="form-label text-slate-500">Proveedor</label>
              <div className="provider-filter-premium mt-1">
                <select value={form.provider_id} onChange={(e) => set('provider_id', e.target.value)}>
                  <option value="">— Elegir Proveedor —</option>
                  {providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              {showAddProvider && (
                <div className="absolute top-full left-0 right-0 mt-1 p-3 bg-white shadow-2xl border border-slate-200 rounded-xl z-10 scale-in">
                  <input
                    className="form-input mb-2"
                    placeholder="Nombre del proveedor..."
                    value={newProviderName}
                    onChange={(e) => setNewProviderName(e.target.value)}
                    autoFocus
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className="btn-primary py-1 text-xs flex-1"
                      onClick={async () => {
                        if (!newProviderName) return;
                        const res = await addProvider(newProviderName);
                        if (res.success) {
                          set('provider_id', res.data.id);
                          setShowAddProvider(false);
                          setNewProviderName('');
                        }
                      }}
                    >
                      Guardar
                    </button>
                    <button
                      type="button"
                      className="btn-secondary py-1 text-xs"
                      onClick={() => setShowAddProvider(false)}
                    >
                      X
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {form.calculation_type === 'peso' && (
            <div className="space-y-4 mb-6 p-4 bg-sky-50/50 rounded-2xl border border-sky-100/50 scale-in">
              <div className="form-group">
                <div className="flex justify-between items-center mb-3">
                  <label className="form-label text-slate-500 font-bold m-0">% Merma / Cocción</label>
                  <div className="provider-filter-premium w-44" style={{ height: '36px' }}>
                    <select
                      style={{ fontSize: '10px', height: '100%', padding: '0 24px 0 12px' }}
                      value={form.waste_type}
                      onChange={(e) => set('waste_type', e.target.value)}
                    >
                      <option value="Limpieza/Procesado">⚡ PROCESADO</option>
                      <option value="Cocción/Evaporación">🔥 COCCIÓN</option>
                      <option value="Fritura">🍳 FRITURA</option>
                      <option value="Desperdicio/Rotura">🗑️ ROTURA</option>
                    </select>
                  </div>
                </div>

                <div className="waste-adjuster-row flex items-center gap-4">
                  <div className="waste-adjuster">
                    <button
                      type="button"
                      className="waste-btn"
                      onClick={() => set('waste_percentage', Math.max(-100, form.waste_percentage - 1))}
                    >
                      -
                    </button>
                    <div className="waste-input-wrapper">
                      <input
                        type="number"
                        className="waste-input"
                        value={form.waste_percentage}
                        onChange={(e) => {
                          const val = parseInt(e.target.value, 10);
                          set('waste_percentage', isNaN(val) ? 0 : Math.min(100, Math.max(-100, val)));
                        }}
                      />
                      <span className="waste-input-symbol">%</span>
                    </div>
                    <button
                      type="button"
                      className="waste-btn"
                      onClick={() => set('waste_percentage', Math.min(100, form.waste_percentage + 1))}
                    >
                      +
                    </button>
                  </div>

                  <div className="flex-1">
                    <input
                      type="range"
                      min="-100"
                      max="100"
                      step="1"
                      value={form.waste_percentage}
                      onChange={(e) => set('waste_percentage', Number(e.target.value))}
                      className="w-full accent-navy"
                      style={{ height: '4px' }}
                    />
                    <div className="flex justify-between mt-1 px-1">
                      <span className="text-[9px] font-bold text-sky-600">HIDRATACIÓN (-)</span>
                      <span className="text-[9px] font-bold text-slate-400">0%</span>
                      <span className="text-[9px] font-bold text-red-400">MERMA (+)</span>
                    </div>
                  </div>
                </div>
                {form.waste_percentage > 45 && (
                  <div className="mt-3 flex items-center gap-1.5 text-rose-600 bg-rose-50 px-3 py-1.5 rounded-lg border border-rose-100 animate-pulse">
                    <AlertCircle size={14} />
                    <span className="text-[10px] font-black uppercase tracking-tight">Atención: Merma elevada detectada</span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Bloque Coste Neto Calculado (oculto si !canViewPrices) */}
          {canViewPrices && (
            <div
              className="relative"
              style={{
                backgroundColor: form.waste_percentage < -45 ? '#fff7ed' : '#f0f7ff',
                border: form.waste_percentage < -45 ? '1px solid #fed7aa' : '1px solid #bae6fd',
                borderRadius: '16px',
                padding: '20px',
                marginTop: '20px',
                display: 'flex',
                flexDirection: 'column',
                boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.05)',
                transition: 'all 0.3s ease',
              }}
            >
              {!isNew && (
                <button
                  type="button"
                  className="absolute top-4 right-4 p-2 bg-white/50 hover:bg-white rounded-full transition-colors text-sky-600 shadow-sm"
                  onClick={() => setShowHistory(!showHistory)}
                  title="Ver histórico de precios"
                >
                  <LineChart size={18} />
                </button>
              )}

              <span
                style={{
                  fontSize: '11px',
                  fontWeight: 900,
                  color: form.waste_percentage < -45 ? '#9a3412' : '#64748b',
                  textTransform: 'uppercase',
                  letterSpacing: '0.05em',
                  marginBottom: '4px',
                }}
              >
                COSTE NETO CALCULADO {form.calculation_type === 'peso' ? '(€/KG)' : '(€/UD)'}
              </span>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '10px',
                }}
              >
                <div
                  style={{
                    fontSize: '32px',
                    fontWeight: 900,
                    color: form.waste_percentage < -45 ? '#c2410c' : '#0c4a6e',
                    lineHeight: 1,
                  }}
                >
                  {(Number(dynamicCost) || 0).toLocaleString('es-ES', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                  €
                  <span style={{ fontSize: '14px', opacity: 0.6, marginLeft: '4px' }}>
                    {form.calculation_type === 'peso' ? '/ KG' : '/ UD'}
                  </span>
                </div>
                {hasPriceSurge && (
                  <button
                    type="button"
                    onClick={() => setShowImpactModal(true)}
                    title="Ver impacto de esta subida en elaboraciones y carta"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      padding: '5px 10px',
                      borderRadius: '999px',
                      background: '#fee2e2',
                      border: '1px solid #fca5a5',
                      color: '#b91c1c',
                      fontSize: '12px',
                      fontWeight: 900,
                      cursor: 'pointer',
                    }}
                  >
                    <TrendingUp size={13} />
                    <span>▲ +{priceVariation.pct.toFixed(1).replace('.', ',')}%</span>
                  </button>
                )}
                {!isNew && (
                  <button
                    type="button"
                    onClick={() => setShowImpactModal(true)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      padding: '5px 10px',
                      borderRadius: '999px',
                      background: '#ffffff',
                      border: '1px solid #bae6fd',
                      color: '#0369a1',
                      fontSize: '11px',
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    Ver impacto en carta
                  </button>
                )}
              </div>
              {form.waste_percentage !== 0 && (
                <span style={{ fontSize: '10px', marginTop: '8px', fontWeight: 600, color: '#ef4444' }}>
                  Impacto de {form.waste_type.toLowerCase()}: {Math.abs(form.waste_percentage)}%
                </span>
              )}

              {showHistory && !isNew && (
                <div className="mt-4 pt-4 border-t border-sky-100 animate-in slide-in-from-top-2 duration-300">
                  <PriceHistory ingredientId={ingredient.id} />
                </div>
              )}
            </div>
          )}

          {/* Niveles de Stock (Mín / Máx / Stock actual) */}
          <div className="idm-stock-edit-box">
            <div className="idm-stock-edit-title">
              <span>Niveles de Stock ({form.calculation_type === 'unidad' ? 'ud' : 'g'})</span>
            </div>
            <div className="idm-stock-edit-grid">
              <div className="idm-stock-edit-field">
                <label>Stock Actual</label>
                <input
                  type="number"
                  step="any"
                  value={form.stock}
                  onChange={(e) => set('stock', e.target.value)}
                />
              </div>
              <div className="idm-stock-edit-field">
                <label>Stock Mínimo</label>
                <input
                  type="number"
                  step="any"
                  value={form.min_stock}
                  onChange={(e) => set('min_stock', e.target.value)}
                />
              </div>
              <div className="idm-stock-edit-field">
                <label>Stock Máximo</label>
                <input
                  type="number"
                  step="any"
                  value={form.max_stock}
                  onChange={(e) => set('max_stock', e.target.value)}
                />
              </div>
            </div>
          </div>

          {/* Selector de Alérgenos (UE 1169/2011) */}
          <div className="mt-6">
            <AllergenSelector
              mode="ingredient"
              value={form.allergens}
              onChange={(next) => setForm((f) => ({ ...f, allergens: next, allergens_reviewed: true }))}
              reviewed={form.allergens_reviewed}
              onToggleReviewed={(val) => set('allergens_reviewed', val)}
            />
          </div>

          {/* Selector Modo Stock MRP: Automático vs Manual */}
          <div className="stock-mode-card">
            <div className="stock-mode-header">
              <label className="stock-mode-title">Cálculo de Stock Mín / Máx (MRP)</label>
              <span className={`stock-mode-pill ${form.stock_mode === 'manual' ? 'is-manual' : 'is-auto'}`}>
                {form.stock_mode === 'manual' ? 'Manual (Protegido)' : 'Automático (MRP)'}
              </span>
            </div>
            <div className="stock-mode-segmented">
              <button
                type="button"
                className={`stock-mode-btn ${form.stock_mode === 'auto' ? 'active' : ''}`}
                onClick={() => set('stock_mode', 'auto')}
              >
                Automático (MRP)
              </button>
              <button
                type="button"
                className={`stock-mode-btn ${form.stock_mode === 'manual' ? 'active is-manual' : ''}`}
                onClick={() => set('stock_mode', 'manual')}
              >
                Manual
              </button>
            </div>
            <p className="stock-mode-help">
              {form.stock_mode === 'manual'
                ? 'Protegido: no se sobrescribirá al aplicar recálculos masivos desde Analítica.'
                : 'Se recalculará automáticamente según previsión de ventas y días de cobertura.'}
            </p>
          </div>

          {/* Fila 4: PVP y Estado Tienda (oculto si !canViewPrices) */}
          {canViewPrices && (
            <div className="mt-6 p-4 bg-sky-50 rounded-2xl border border-sky-100">
              <div className="flex justify-between items-center mb-3">
                <label className="form-label text-sky-700 font-black uppercase text-[10px] tracking-widest flex items-center gap-2 m-0">
                  <Store size={14} /> Precio de Venta (PVP)
                </label>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-bold text-slate-400 uppercase">Visible TPV</span>
                  <button
                    type="button"
                    onClick={() => set('is_published', !form.is_published)}
                    className={`w-10 h-5 rounded-full transition-all duration-300 relative ${form.is_published ? 'bg-sky-500' : 'bg-slate-200'}`}
                  >
                    <div className={`absolute top-0.5 w-4 h-4 bg-white rounded-full shadow-sm transition-all duration-300 ${form.is_published ? 'left-5.5' : 'left-0.5'}`} />
                  </button>
                </div>
              </div>
              <div
                className="numpad-control bg-white border-sky-100 text-sky-700 font-black text-xl text-center shadow-inner"
                onClick={handlePvpClick}
              >
                {form.sale_price ? `${(Number(form.sale_price) || 0).toFixed(2)}€` : <span className="text-sky-200">0.00€</span>}
              </div>
            </div>
          )}

          <div className="modal-actions">
            <button type="button" className="btn-secondary" onClick={onClose}>
              Cancelar
            </button>
            <button type="submit" className="btn-primary" disabled={loading || uploadingPhoto}>
              {loading || uploadingPhoto ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
              {uploadingPhoto ? 'Subiendo foto...' : isNew ? 'Añadir' : 'Guardar'}
            </button>
          </div>
        </form>

        {numPad && (
          <NumPad
            label={numPad.label}
            value={numPad.value}
            onClose={() => setNumPad(null)}
            onChange={(val) => {
              set(numPad.field, val);
              setNumPad((prev) => ({ ...prev, value: val }));
            }}
          />
        )}

        {showImpactModal && (
          <PriceImpactModal
            ingredient={ingredient}
            onClose={() => setShowImpactModal(false)}
          />
        )}
      </div>
    </div>,
    document.body
  );
}
