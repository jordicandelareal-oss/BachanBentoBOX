import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { supabase } from '../lib/supabaseClient';
import { useProviders } from '../hooks/useProviders';
import { useAppSettings } from '../hooks/useAppSettings';
import {
  Truck, Phone, Mail, Package, AlertCircle, Loader2,
  ChevronDown, Search, Plus, X, Euro, CheckCircle2,
  AlertTriangle, User, ArrowRight, Trash2, MapPin, Globe,
  Save, MessageCircle, TrendingUp, TrendingDown, BarChart3,
  Link2, Unlink, Sparkles, Check, History, Upload
} from 'lucide-react';
import ConfirmationModal from '../components/Common/ConfirmationModal';
import './Providers.css';

// ─── Helpers de formato ───────────────────────────────────────
const DELIVERY_DAY_OPTIONS = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
const PHONE_LABELS = ['Comercial', 'Reparto', 'Centralita', 'Administración'];
const EMAIL_LABELS = ['Pedidos / Comercial', 'Facturación / Administración', 'General'];
const PAYMENT_METHODS = ['Transferencia', 'Domiciliación bancaria', 'Tarjeta', 'Efectivo', 'Otro'];

const formatEur = (value) => {
  const num = Number(value || 0);
  return `${num.toFixed(2).replace('.', ',')} €`;
};

const formatPct = (value) => {
  const num = Number(value || 0);
  const sign = num > 0 ? '+' : '';
  return `${sign}${num.toFixed(1).replace('.', ',')}%`;
};

const formatShortDate = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: '2-digit' });
};

const computeNetCostPreview = (price, format, wastePct, calculationType) => {
  const p = Number(price);
  const f = Number(format);
  if (!Number.isFinite(p) || !Number.isFinite(f) || p < 0 || f <= 0) return 0;
  const waste = Math.min(Math.max(Number(wastePct) || 0, 0), 99);
  const multiplier = calculationType === 'unidad' ? 1 : 1000;
  return ((p / f) * multiplier) / (1 - waste / 100);
};

const optimizeProviderLogo = (file) =>
  new Promise((resolve, reject) => {
    if (file.type === 'image/svg+xml') {
      return resolve({ blob: file, ext: 'svg', contentType: 'image/svg+xml' });
    }
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      const maxDim = 400;
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        const scale = Math.min(maxDim / width, maxDim / height);
        width = Math.max(1, Math.round(width * scale));
        height = Math.max(1, Math.round(height * scale));
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob(
        (blob) => {
          if (blob) return resolve({ blob, ext: 'webp', contentType: 'image/webp' });
          canvas.toBlob(
            (pngBlob) => {
              if (!pngBlob) return reject(new Error('No se pudo optimizar el logo'));
              resolve({ blob: pngBlob, ext: 'png', contentType: 'image/png' });
            },
            'image/png'
          );
        },
        'image/webp',
        0.9
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Archivo de imagen no válido'));
    };
    img.src = objectUrl;
  });

const uploadProviderLogoFile = async (file, keyPrefix = 'provider') => {
  const { blob, ext, contentType } = await optimizeProviderLogo(file);
  const path = `${keyPrefix}_${Date.now()}.${ext}`;
  const { error } = await supabase.storage
    .from('provider-logos')
    .upload(path, blob, { contentType, upsert: true });
  if (error) throw error;
  const { data } = supabase.storage.from('provider-logos').getPublicUrl(path);
  return data?.publicUrl || '';
};

// ─── Componente Toast Interno (Vanilla CSS) ──────────────────
const Toast = ({ message, type, onClose }) => {
  useEffect(() => {
    const timer = setTimeout(onClose, 3200);
    return () => clearTimeout(timer);
  }, [onClose]);

  return createPortal(
    <div className={`providers-toast ${type === 'success' ? 'is-success' : 'is-error'}`} role="status">
      {type === 'success' ? <CheckCircle2 size={18} /> : <AlertTriangle size={18} />}
      <span>{message}</span>
    </div>,
    document.body
  );
};

export default function Providers({ embedded = false }) {
  const {
    providers,
    loading,
    addProvider,
    updateProvider,
    fetchProviderDetails,
    fetchProviders,
    updateIngredientPricing,
    linkIngredientToProvider,
    unlinkIngredientFromProvider,
    deleteProvider,
  } = useProviders();

  const { operationsUxConfig } = useAppSettings();
  const kpiWindowDays = Number(operationsUxConfig?.providerKpiWindowDays ?? 30);
  const priceIncreaseAlertPct = Number(operationsUxConfig?.priceIncreaseAlertPct ?? 5);
  const savingsMinPct = Number(operationsUxConfig?.savingsMinPct ?? 1);

  const [searchTerm, setSearchTerm] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [details, setDetails] = useState(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsError, setDetailsError] = useState(null);
  const requestSeqRef = useRef(0);

  // Acordeón independiente dentro del modal de ficha
  const [openSections, setOpenSections] = useState({
    info: false,
    kpis: false,
    ingredients: true,
  });

  // Formulario editable de Datos del Proveedor (Sección 1)
  const [editForm, setEditForm] = useState(null);
  const [savingProvider, setSavingProvider] = useState(false);

  // Búsqueda interna y edición inline de precios (Sección 3)
  const [ingredientSearch, setIngredientSearch] = useState('');
  const [priceDrafts, setPriceDrafts] = useState({});
  const [savingIngIds, setSavingIngIds] = useState({});
  const [unlinkingIngIds, setUnlinkingIngIds] = useState({});

  // Selector de vinculación rápida de insumos
  const [showLinkPicker, setShowLinkPicker] = useState(false);
  const [linkSearch, setLinkSearch] = useState('');
  const [linkingIngIds, setLinkingIngIds] = useState({});

  // Modales auxiliares y Toast
  const [showAdd, setShowAdd] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [toast, setToast] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(null);

  const [formData, setFormData] = useState({
    name: '',
    contact_person: '',
    phone: '',
    email: '',
    address: '',
    website: '',
    contact_info: '',
    min_order: 0,
    logo_url: '',
  });
  const [failedLogos, setFailedLogos] = useState({});
  const [uploadingLogo, setUploadingLogo] = useState(false);

  const toggleSection = useCallback((key) => {
    setOpenSections(prev => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const filteredProviders = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return providers;
    return providers.filter((p) => {
      const phonesStr = Array.isArray(p.phones) ? p.phones.map((x) => `${x?.label || ''} ${x?.number || ''}`).join(' ') : '';
      const emailsStr = Array.isArray(p.emails) ? p.emails.map((x) => `${x?.label || ''} ${x?.email || ''}`).join(' ') : '';
      return (
        (p.name || '').toLowerCase().includes(q) ||
        (p.legal_name || '').toLowerCase().includes(q) ||
        (p.tax_id || '').toLowerCase().includes(q) ||
        (p.customer_code || '').toLowerCase().includes(q) ||
        (p.contact_person || '').toLowerCase().includes(q) ||
        (p.phone || '').toLowerCase().includes(q) ||
        (p.landline_phone || '').toLowerCase().includes(q) ||
        (p.email || '').toLowerCase().includes(q) ||
        phonesStr.toLowerCase().includes(q) ||
        emailsStr.toLowerCase().includes(q) ||
        (p.contact_info || '').toLowerCase().includes(q)
      );
    });
  }, [providers, searchTerm]);

  const hydrateDrafts = useCallback((ingredientsList) => {
    const drafts = {};
    (ingredientsList || []).forEach(ing => {
      drafts[ing.id] = {
        purchase_price: ing.purchase_price !== null && ing.purchase_price !== undefined ? String(ing.purchase_price) : '0',
        purchase_format: ing.purchase_format !== null && ing.purchase_format !== undefined ? String(ing.purchase_format) : '1',
      };
    });
    setPriceDrafts(drafts);
  }, []);

  const closeToast = useCallback(() => setToast(null), []);

  const loadDetails = useCallback(async (id, { silent = false } = {}) => {
    const reqId = ++requestSeqRef.current;
    if (!silent) {
      setDetailsLoading(true);
      setDetailsError(null);
    }
    const res = await fetchProviderDetails(id, {
      windowDays: kpiWindowDays,
      savingsMinPct,
    });
    if (reqId !== requestSeqRef.current) return;

    if (res.success) {
      setDetails(res);
      setDetailsError(null);
      const initEmails =
        Array.isArray(res.provider.emails) && res.provider.emails.length > 0
          ? res.provider.emails
          : res.provider.email
            ? [{ label: 'Pedidos / Comercial', email: res.provider.email }]
            : [];
      setEditForm({
        name: res.provider.name || '',
        contact_person: res.provider.contact_person || '',
        phone: res.provider.phone || '',
        landline_phone: res.provider.landline_phone || '',
        phones: Array.isArray(res.provider.phones) ? res.provider.phones : [],
        email: res.provider.email || '',
        emails: initEmails,
        address: res.provider.address || '',
        website: res.provider.website || '',
        contact_info: res.provider.contact_info || '',
        min_order: res.provider.min_order ?? 0,
        logo_url: res.provider.logo_url || '',
        legal_name: res.provider.legal_name || '',
        tax_id: res.provider.tax_id || '',
        customer_code: res.provider.customer_code || '',
        delivery_days: Array.isArray(res.provider.delivery_days) ? res.provider.delivery_days : [],
        lead_time_days: res.provider.lead_time_days ?? 1,
        payment_method: res.provider.payment_method || '',
        payment_terms_days: res.provider.payment_terms_days ?? 0,
        notes: res.provider.notes || '',
      });
      hydrateDrafts(res.ingredients);
    } else {
      setDetailsError(res.error || 'No se pudo cargar la ficha');
      setToast({ message: 'Error al cargar la ficha del proveedor', type: 'error' });
    }
    if (!silent) setDetailsLoading(false);
  }, [fetchProviderDetails, hydrateDrafts, kpiWindowDays, savingsMinPct]);

  // Abrir/cerrar ficha del proveedor
  useEffect(() => {
    if (selectedId) {
      setDetails(null);
      setDetailsError(null);
      setOpenSections({ info: false, kpis: false, ingredients: true });
      setIngredientSearch('');
      setShowLinkPicker(false);
      setLinkSearch('');
      loadDetails(selectedId);
    } else {
      requestSeqRef.current += 1;
      setDetails(null);
      setDetailsError(null);
      setDetailsLoading(false);
      setEditForm(null);
      setPriceDrafts({});
      setShowLinkPicker(false);
    }
  }, [selectedId, loadDetails]);

  // Cierre con Esc y bloqueo de scroll del body mientras el modal está abierto
  useEffect(() => {
    if (!selectedId && !showAdd) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (showAdd) setShowAdd(false);
        else if (selectedId) setSelectedId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [selectedId, showAdd]);

  const handleEditSubmit = async (e) => {
    e.preventDefault();
    if (!editForm?.name?.trim()) {
      setToast({ message: 'El nombre del proveedor es obligatorio', type: 'error' });
      return;
    }
    const cleanEmails = (editForm.emails || [])
      .map((em) => ({ label: em.label || 'General', email: String(em.email || '').trim() }))
      .filter((em) => em.email);
    const cleanPhones = (editForm.phones || [])
      .map((ph) => ({ label: ph.label || 'Comercial', number: String(ph.number || '').trim() }))
      .filter((ph) => ph.number);
    const primaryEmail = cleanEmails[0]?.email || editForm.email.trim() || null;

    setSavingProvider(true);
    const res = await updateProvider(selectedId, {
      name: editForm.name.trim(),
      contact_person: editForm.contact_person.trim() || null,
      phone: editForm.phone.trim() || null,
      landline_phone: editForm.landline_phone?.trim() || null,
      phones: cleanPhones,
      email: primaryEmail,
      emails: cleanEmails,
      address: editForm.address.trim() || null,
      website: editForm.website.trim() || null,
      contact_info: editForm.contact_info.trim() || null,
      min_order: parseFloat(editForm.min_order) || 0,
      logo_url: editForm.logo_url || null,
      legal_name: editForm.legal_name?.trim() || null,
      tax_id: editForm.tax_id?.trim().toUpperCase() || null,
      customer_code: editForm.customer_code?.trim() || null,
      delivery_days: Array.isArray(editForm.delivery_days) ? editForm.delivery_days : [],
      lead_time_days: Math.max(0, parseInt(editForm.lead_time_days, 10) || 1),
      payment_method: editForm.payment_method || null,
      payment_terms_days: Math.max(0, parseInt(editForm.payment_terms_days, 10) || 0),
      notes: editForm.notes?.trim() || null,
    });
    setSavingProvider(false);

    if (res.success) {
      setToast({ message: 'Datos del proveedor actualizados', type: 'success' });
      await Promise.all([loadDetails(selectedId, { silent: true }), fetchProviders()]);
    } else {
      setToast({ message: 'Error al actualizar: ' + res.error, type: 'error' });
    }
  };

  const handleDraftChange = (ingId, field, value) => {
    setPriceDrafts(prev => ({
      ...prev,
      [ingId]: {
        ...(prev[ingId] || {}),
        [field]: value,
      },
    }));
  };

  const isIngredientDirty = (ing) => {
    const draft = priceDrafts[ing.id];
    if (!draft) return false;
    const origPrice = Number(ing.purchase_price || 0);
    const origFormat = Number(ing.purchase_format || 1);
    const nextPrice = Number(draft.purchase_price);
    const nextFormat = Number(draft.purchase_format);
    if (!Number.isFinite(nextPrice) || !Number.isFinite(nextFormat)) return false;
    return Math.abs(nextPrice - origPrice) > 0.0001 || Math.abs(nextFormat - origFormat) > 0.0001;
  };

  const handleSaveIngredientPrice = async (ing) => {
    const draft = priceDrafts[ing.id];
    if (!draft) return;

    const nextPrice = parseFloat(draft.purchase_price);
    const nextFormat = parseFloat(draft.purchase_format);

    if (Number.isNaN(nextPrice) || nextPrice < 0) {
      setToast({ message: 'Introduce un precio de compra válido', type: 'error' });
      return;
    }
    if (Number.isNaN(nextFormat) || nextFormat <= 0) {
      setToast({ message: 'El formato de compra debe ser mayor que 0', type: 'error' });
      return;
    }

    setSavingIngIds(prev => ({ ...prev, [ing.id]: true }));
    const res = await updateIngredientPricing(ing.id, {
      purchase_price: nextPrice,
      purchase_format: nextFormat,
    });
    setSavingIngIds(prev => ({ ...prev, [ing.id]: false }));

    if (res.success) {
      setToast({ message: `Precio de ${ing.name} actualizado y sincronizado`, type: 'success' });
      await Promise.all([loadDetails(selectedId, { silent: true }), fetchProviders()]);
    } else {
      setToast({ message: 'Error al actualizar precio: ' + res.error, type: 'error' });
    }
  };

  const handleLinkIngredient = async (ing) => {
    if (!details?.provider) return;
    setLinkingIngIds(prev => ({ ...prev, [ing.id]: true }));
    const res = await linkIngredientToProvider(ing.id, details.provider.id, details.provider.name);
    setLinkingIngIds(prev => ({ ...prev, [ing.id]: false }));

    if (res.success) {
      setToast({ message: `${ing.name} vinculado a ${details.provider.name}`, type: 'success' });
      await Promise.all([loadDetails(selectedId, { silent: true }), fetchProviders()]);
    } else {
      setToast({ message: 'No se pudo vincular el insumo', type: 'error' });
    }
  };

  const handleUnlinkIngredient = async (ing) => {
    setUnlinkingIngIds(prev => ({ ...prev, [ing.id]: true }));
    const res = await unlinkIngredientFromProvider(ing.id);
    setUnlinkingIngIds(prev => ({ ...prev, [ing.id]: false }));

    if (res.success) {
      setToast({ message: `${ing.name} desvinculado del proveedor`, type: 'success' });
      await Promise.all([loadDetails(selectedId, { silent: true }), fetchProviders()]);
    } else {
      setToast({ message: 'Error al desvincular el insumo', type: 'error' });
    }
  };

  const handleAddSubmit = async (e) => {
    e.preventDefault();
    if (!formData.name.trim()) {
      setToast({ message: 'El nombre es obligatorio', type: 'error' });
      return;
    }

    const res = await addProvider({
      name: formData.name.trim(),
      contact_person: formData.contact_person.trim() || null,
      phone: formData.phone.trim() || null,
      email: formData.email.trim() || null,
      address: formData.address.trim() || null,
      website: formData.website.trim() || null,
      contact_info: formData.contact_info.trim() || null,
      min_order: parseFloat(formData.min_order) || 0,
    });

    if (res.success) {
      setToast({ message: '¡Proveedor guardado con éxito!', type: 'success' });
      setFormData({
        name: '',
        contact_person: '',
        phone: '',
        email: '',
        address: '',
        website: '',
        contact_info: '',
        min_order: 0,
      });

      setIsClosing(true);
      setTimeout(() => {
        setShowAdd(false);
        setIsClosing(false);
        fetchProviders();
      }, 250);
    } else {
      console.error('❌ RLS/DB Error:', res.error);
      setToast({
        message: res.error?.includes('RLS') ? 'Error de Permisos (RLS)' : 'No se pudo guardar el proveedor',
        type: 'error',
      });
    }
  };

  const handleDelete = async () => {
    if (!confirmDelete) return;

    const provider = providers.find(p => p.id === confirmDelete);
    if (provider && provider.ingredients_count > 0) {
      setToast({
        message: `No se puede eliminar: este proveedor tiene ${provider.ingredients_count} insumos asociados. Desvincula o cambia los insumos primero.`,
        type: 'error',
      });
      setConfirmDelete(null);
      return;
    }

    const res = await deleteProvider(confirmDelete);
    if (res.success) {
      setToast({ message: 'Proveedor eliminado correctamente', type: 'success' });
      if (selectedId === confirmDelete) setSelectedId(null);
    } else {
      setToast({ message: 'Error al eliminar: ' + res.error, type: 'error' });
    }
    setConfirmDelete(null);
  };

  const filteredLinkedIngredients = useMemo(() => {
    const list = details?.ingredients || [];
    const q = ingredientSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(ing =>
      (ing.name || '').toLowerCase().includes(q) ||
      (ing.categories?.name || '').toLowerCase().includes(q)
    );
  }, [details?.ingredients, ingredientSearch]);

  const filteredLinkableIngredients = useMemo(() => {
    const list = details?.availableToLink || [];
    const q = linkSearch.trim().toLowerCase();
    const matches = q
      ? list.filter(ing =>
          (ing.name || '').toLowerCase().includes(q) ||
          (ing.provider || '').toLowerCase().includes(q)
        )
      : list;
    return matches.slice(0, 30);
  }, [details?.availableToLink, linkSearch]);

  const cleanPhone = (details?.provider?.phone || '').replace(/[^0-9+]/g, '');
  const cleanWebsite = details?.provider?.website
    ? (details.provider.website.startsWith('http') ? details.provider.website : `https://${details.provider.website}`)
    : '';

  const kpis = details?.kpis || {
    restock_30d_cost: 0,
    restock_month_cost: 0,
    restock_total_cost: 0,
    low_stock_count: 0,
    avg_price_variation_pct: 0,
    price_changes_count: 0,
  };

  const minOrderVal = Number(details?.provider?.min_order || 0);
  const minOrderDiff = minOrderVal > 0 ? Math.max(minOrderVal - kpis.restock_30d_cost, 0) : 0;

  return (
    <div className={embedded ? 'fade-in providers-dashboard' : 'page-container fade-in providers-dashboard'}>
      {toast && <Toast {...toast} onClose={closeToast} />}

      {embedded ? (
        <div className="hub-embedded-toolbar">
          <span className="hub-embedded-summary">
            {providers.length} proveedores registrados · Pulsa una tarjeta para abrir ficha, precios y KPIs
          </span>
          <button type="button" className="provider-new-btn" onClick={() => setShowAdd(true)}>
            <Plus size={18} strokeWidth={2.5} />
            <span>Nuevo Proveedor</span>
          </button>
        </div>
      ) : (
        <div className="page-header">
          <div>
            <h1 className="page-title">Proveedores</h1>
            <p className="page-subtitle">Gestiona tu red de suministros, precios y KPIs de compra</p>
          </div>
          <button type="button" className="provider-new-btn" onClick={() => setShowAdd(true)}>
            <Plus size={18} strokeWidth={2.5} />
            <span>Nuevo Proveedor</span>
          </button>
        </div>
      )}

      {/* Buscador Principal */}
      <div className="search-container-premium">
        <input
          type="text"
          placeholder="Buscar proveedores por nombre, contacto o teléfono..."
          className="search-input-premium"
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
        />
        <Search className="search-icon-premium" size={22} />
      </div>

      {/* Grid de Tarjetas */}
      {loading && providers.length === 0 ? (
        <div className="providers-grid">
          {[1, 2, 3, 4, 5, 6].map(i => (
            <div key={i} className="provider-skeleton-card" />
          ))}
        </div>
      ) : filteredProviders.length > 0 ? (
        <div className="providers-grid">
          {filteredProviders.map(p => {
            const contactSummary = p.contact_person || p.phone || p.contact_info || 'Sin contacto';
            const hasLowStock = Number(p.low_stock_count || 0) > 0;
            const hasPriceChanges = Number(p.price_changes_count || 0) > 0;
            const avgVar = Number(p.avg_price_variation_pct || 0);

            return (
              <div
                key={p.id}
                className="provider-card-premium"
                onClick={() => setSelectedId(p.id)}
              >
                <button
                  className="btn-delete-card"
                  onClick={(e) => {
                    e.stopPropagation();
                    setConfirmDelete(p.id);
                  }}
                  title="Eliminar Proveedor"
                >
                  <Trash2 size={18} />
                </button>

                <div className="card-top">
                  {p.logo_url && !failedLogos[p.id] ? (
                    <div className="provider-logo-box">
                      <img
                        src={p.logo_url}
                        alt={p.name}
                        onError={() => setFailedLogos((prev) => ({ ...prev, [p.id]: true }))}
                      />
                    </div>
                  ) : (
                    <div className="icon-box">
                      <Truck size={24} />
                    </div>
                  )}
                  <div className="badge-count">
                    <Package size={12} />
                    <span>{p.ingredients_count} insumos</span>
                  </div>
                </div>

                <div className="card-body">
                  <h3 className="name">{p.name}</h3>
                  <div className="contact-bits">
                    <div className="bit">
                      <User size={12} />
                      <span>{contactSummary}</span>
                    </div>
                    <div className="bit">
                      <Euro size={12} />
                      <span>Mín: {formatEur(p.min_order)}</span>
                    </div>
                    {p.landline_phone && (
                      <div className="bit">
                        <Phone size={12} />
                        <span>Fijo: {p.landline_phone}</span>
                      </div>
                    )}
                    {Array.isArray(p.emails) && p.emails.length > 1 && (
                      <div className="bit">
                        <Mail size={12} />
                        <span>{p.emails.length} correos</span>
                      </div>
                    )}
                  </div>
                  {Array.isArray(p.delivery_days) && p.delivery_days.length > 0 && (
                    <div className="provider-delivery-pills">
                      {p.delivery_days.map((d) => (
                        <span key={d} className="provider-day-badge">{d}</span>
                      ))}
                    </div>
                  )}

                  {(hasLowStock || hasPriceChanges || Number(p.restock_30d_cost || 0) > 0) && (
                    <div className="provider-card-kpis">
                      {Number(p.restock_30d_cost || 0) > 0 && (
                        <span className="provider-mini-pill is-info">
                          30d: {formatEur(p.restock_30d_cost)}
                        </span>
                      )}
                      {hasLowStock && (
                        <span className="provider-mini-pill is-warn">
                          Bajo mín: {p.low_stock_count}
                        </span>
                      )}
                      {hasPriceChanges && (
                        <span className={`provider-mini-pill ${avgVar > 0 ? 'is-danger' : avgVar < 0 ? 'is-success' : 'is-muted'}`}>
                          Var: {formatPct(avgVar)}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <div className="card-footer">
                  <span className="card-footer-label">Ficha, precios y KPIs</span>
                  <ArrowRight size={16} className="card-footer-arrow" />
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="empty-state">
          <Truck size={64} strokeWidth={1} />
          <h3>No hay proveedores</h3>
          <p>Configura tus suministradores para empezar a comprar</p>
        </div>
      )}

      {/* ─── Modal Central de Ficha de Proveedor (Portal) ─── */}
      {selectedId && createPortal(
        <div
          className="provider-modal-overlay"
          onClick={() => setSelectedId(null)}
          role="dialog"
          aria-modal="true"
          aria-label="Ficha de proveedor"
        >
          <div
            className="provider-modal-card"
            onClick={e => e.stopPropagation()}
          >
            {/* Header Fijo */}
            <div className="provider-modal-header">
              <div className="provider-modal-header-main">
                {details?.provider?.logo_url && !failedLogos[details.provider.id] ? (
                  <div className="provider-logo-box is-modal">
                    <img
                      src={details.provider.logo_url}
                      alt={details.provider.name}
                      onError={() => setFailedLogos((prev) => ({ ...prev, [details.provider.id]: true }))}
                    />
                  </div>
                ) : (
                  <div className="provider-modal-avatar">
                    <Truck size={26} />
                  </div>
                )}
                <div className="provider-modal-title-wrap">
                  <h2>{details?.provider?.name || 'Cargando proveedor...'}</h2>
                  <div className="provider-modal-subtitle">
                    <span>Socio Comercial</span>
                    {details?.provider?.id && (
                      <span>• ID: {details.provider.id.slice(0, 8)}</span>
                    )}
                    {details?.ingredients && (
                      <span>• {details.ingredients.length} insumos</span>
                    )}
                  </div>
                </div>
              </div>

              <div className="provider-modal-header-actions">
                {cleanPhone && (
                  <>
                    <a
                      href={`tel:${cleanPhone}`}
                      className="provider-header-icon-btn"
                      title="Llamar"
                    >
                      <Phone size={17} />
                    </a>
                    <a
                      href={`https://wa.me/${cleanPhone}`}
                      target="_blank"
                      rel="noreferrer"
                      className="provider-header-icon-btn is-whatsapp"
                      title="WhatsApp"
                    >
                      <MessageCircle size={17} />
                    </a>
                  </>
                )}
                {details?.provider?.email && (
                  <a
                    href={`mailto:${details.provider.email}`}
                    className="provider-header-icon-btn"
                    title="Enviar correo"
                  >
                    <Mail size={17} />
                  </a>
                )}
                {cleanWebsite && (
                  <a
                    href={cleanWebsite}
                    target="_blank"
                    rel="noreferrer"
                    className="provider-header-icon-btn"
                    title="Abrir sitio web"
                  >
                    <Globe size={17} />
                  </a>
                )}
                <button
                  type="button"
                  className="provider-modal-close-btn"
                  onClick={() => setSelectedId(null)}
                  aria-label="Cerrar ficha de proveedor"
                >
                  <X size={20} />
                </button>
              </div>
            </div>

            {/* Cuerpo con Scroll Independiente */}
            <div className="provider-modal-body custom-scrollbar">
              {detailsLoading && !details ? (
                <div className="provider-modal-loading">
                  <Loader2 className="provider-spin" size={38} />
                  <p>Cargando ficha, precios y KPIs...</p>
                </div>
              ) : detailsError && !details ? (
                <div className="provider-modal-loading">
                  <AlertTriangle size={36} color="#e11d48" />
                  <p>No se pudo cargar la ficha ({detailsError})</p>
                  <button
                    type="button"
                    className="provider-save-btn"
                    onClick={() => loadDetails(selectedId)}
                  >
                    Reintentar
                  </button>
                </div>
              ) : details ? (
                <div className="provider-accordion-stack">

                  {/* ═══ SECCIÓN 1: DATOS DEL PROVEEDOR (Contraída por defecto) ═══ */}
                  <section className="provider-accordion-card">
                    <div
                      className="provider-accordion-header"
                      onClick={() => toggleSection('info')}
                    >
                      <button
                        type="button"
                        className="provider-accordion-trigger"
                        aria-expanded={openSections.info}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleSection('info');
                        }}
                      >
                        <div className="provider-accordion-title-group">
                          <span className="provider-accordion-icon">
                            <User size={16} />
                          </span>
                          <span className="provider-accordion-title">Datos del Proveedor</span>
                        </div>
                        {!openSections.info && (
                          <div className="provider-accordion-summary-pills">
                            <span className={`provider-pill ${details.provider.contact_person ? '' : 'is-muted'}`}>
                              {details.provider.contact_person || 'Sin contacto'}
                            </span>
                            {details.provider.phone && (
                              <span className="provider-pill is-info">
                                {details.provider.phone}
                              </span>
                            )}
                            <span className="provider-pill">
                              Mín: {formatEur(details.provider.min_order)}
                            </span>
                          </div>
                        )}
                      </button>

                      <div className="provider-accordion-actions">
                        {!openSections.info && cleanPhone && (
                          <a
                            href={`https://wa.me/${cleanPhone}`}
                            target="_blank"
                            rel="noreferrer"
                            className="provider-wa-pill-btn"
                            title="Abrir WhatsApp"
                            onClick={e => e.stopPropagation()}
                          >
                            <MessageCircle size={14} />
                            <span>WhatsApp</span>
                          </a>
                        )}
                        <span className={`provider-accordion-chevron ${openSections.info ? 'is-open' : ''}`}>
                          <ChevronDown size={17} />
                        </span>
                      </div>
                    </div>

                    <div className={`provider-accordion-body ${openSections.info ? 'is-open' : ''}`}>
                      <div className="provider-accordion-inner">
                        {editForm && (
                          <form className="provider-edit-form" onSubmit={handleEditSubmit}>
                            <div className="provider-logo-editor">
                              <div className="provider-logo-box is-editor">
                                {editForm.logo_url ? (
                                  <img src={editForm.logo_url} alt={editForm.name || 'Logo'} />
                                ) : (
                                  <Truck size={22} style={{ color: '#94a3b8' }} />
                                )}
                              </div>
                              <div className="provider-logo-editor-actions">
                                <label className="provider-logo-upload-btn">
                                  <Upload size={13} />
                                  <span>{uploadingLogo ? 'Subiendo...' : (editForm.logo_url ? 'Cambiar logo' : 'Subir logo')}</span>
                                  <input
                                    type="file"
                                    accept="image/png,image/jpeg,image/webp,image/svg+xml"
                                    hidden
                                    disabled={uploadingLogo}
                                    onChange={async (e) => {
                                      const file = e.target.files?.[0];
                                      if (!file) return;
                                      setUploadingLogo(true);
                                      try {
                                        const url = await uploadProviderLogoFile(file, selectedId || 'provider');
                                        setEditForm((prev) => (prev ? { ...prev, logo_url: url } : prev));
                                        setFailedLogos((prev) => ({ ...prev, [selectedId]: false }));
                                        setToast({ message: 'Logo optimizado y listo. Pulsa Guardar cambios.', type: 'success' });
                                      } catch (err) {
                                        setToast({ message: err?.message || 'Error subiendo logo', type: 'error' });
                                      } finally {
                                        setUploadingLogo(false);
                                        e.target.value = '';
                                      }
                                    }}
                                  />
                                </label>
                                {editForm.logo_url && (
                                  <button
                                    type="button"
                                    className="provider-logo-remove-btn"
                                    onClick={() => setEditForm((prev) => (prev ? { ...prev, logo_url: '' } : prev))}
                                  >
                                    Quitar
                                  </button>
                                )}
                              </div>
                            </div>
                            <div className="provider-edit-grid">
                              <div className="provider-field">
                                <label><Truck size={13} /> Nombre de la Empresa *</label>
                                <input
                                  className="provider-input"
                                  value={editForm.name}
                                  onChange={e => setEditForm({ ...editForm, name: e.target.value })}
                                  placeholder="Nombre del proveedor"
                                  required
                                />
                              </div>

                              <div className="provider-field">
                                <label><User size={13} /> Persona de Contacto</label>
                                <input
                                  className="provider-input"
                                  value={editForm.contact_person}
                                  onChange={e => setEditForm({ ...editForm, contact_person: e.target.value })}
                                  placeholder="Ej: Carlos (Comercial)"
                                />
                              </div>

                              <div className="provider-field">
                                <label><Phone size={13} /> Móvil / WhatsApp Principal</label>
                                <input
                                  className="provider-input"
                                  value={editForm.phone}
                                  onChange={e => setEditForm({ ...editForm, phone: e.target.value })}
                                  placeholder="+34 600 000 000"
                                />
                              </div>

                              <div className="provider-field">
                                <label><Phone size={13} /> Teléfono Fijo</label>
                                <input
                                  className="provider-input"
                                  value={editForm.landline_phone || ''}
                                  onChange={e => setEditForm({ ...editForm, landline_phone: e.target.value })}
                                  placeholder="965 000 000"
                                />
                              </div>

                              {/* Teléfonos Adicionales (JSONB) */}
                              <div className="provider-field is-full">
                                <div className="provider-dynamic-head">
                                  <label><Phone size={13} /> Teléfonos Adicionales</label>
                                  <button
                                    type="button"
                                    className="provider-add-row-btn"
                                    onClick={() =>
                                      setEditForm((prev) => ({
                                        ...prev,
                                        phones: [...(prev.phones || []), { label: 'Comercial', number: '' }],
                                      }))
                                    }
                                  >
                                    <Plus size={12} /> Añadir teléfono
                                  </button>
                                </div>
                                {(editForm.phones || []).map((ph, idx) => (
                                  <div key={idx} className="provider-dynamic-row">
                                    <select
                                      className="provider-input"
                                      value={ph.label || 'Comercial'}
                                      onChange={(e) => {
                                        const next = [...(editForm.phones || [])];
                                        next[idx] = { ...next[idx], label: e.target.value };
                                        setEditForm({ ...editForm, phones: next });
                                      }}
                                    >
                                      {PHONE_LABELS.map((lbl) => <option key={lbl} value={lbl}>{lbl}</option>)}
                                    </select>
                                    <input
                                      className="provider-input"
                                      value={ph.number || ''}
                                      onChange={(e) => {
                                        const next = [...(editForm.phones || [])];
                                        next[idx] = { ...next[idx], number: e.target.value };
                                        setEditForm({ ...editForm, phones: next });
                                      }}
                                      placeholder="Número de teléfono"
                                    />
                                    <button
                                      type="button"
                                      className="provider-remove-row-btn"
                                      onClick={() =>
                                        setEditForm((prev) => ({
                                          ...prev,
                                          phones: (prev.phones || []).filter((_, i) => i !== idx),
                                        }))
                                      }
                                      title="Eliminar teléfono"
                                    >
                                      <X size={14} />
                                    </button>
                                  </div>
                                ))}
                              </div>

                              {/* Correos Electrónicos (JSONB) */}
                              <div className="provider-field is-full">
                                <div className="provider-dynamic-head">
                                  <label><Mail size={13} /> Correos Electrónicos</label>
                                  <button
                                    type="button"
                                    className="provider-add-row-btn"
                                    onClick={() =>
                                      setEditForm((prev) => ({
                                        ...prev,
                                        emails: [...(prev.emails || []), { label: 'Pedidos / Comercial', email: '' }],
                                      }))
                                    }
                                  >
                                    <Plus size={12} /> Añadir correo
                                  </button>
                                </div>
                                {(editForm.emails || []).map((em, idx) => (
                                  <div key={idx} className="provider-dynamic-row">
                                    <select
                                      className="provider-input"
                                      value={em.label || 'General'}
                                      onChange={(e) => {
                                        const next = [...(editForm.emails || [])];
                                        next[idx] = { ...next[idx], label: e.target.value };
                                        setEditForm({ ...editForm, emails: next });
                                      }}
                                    >
                                      {EMAIL_LABELS.map((lbl) => <option key={lbl} value={lbl}>{lbl}</option>)}
                                    </select>
                                    <input
                                      type="email"
                                      className="provider-input"
                                      value={em.email || ''}
                                      onChange={(e) => {
                                        const next = [...(editForm.emails || [])];
                                        next[idx] = { ...next[idx], email: e.target.value };
                                        setEditForm({ ...editForm, emails: next });
                                      }}
                                      placeholder="correo@proveedor.com"
                                    />
                                    {em.email && (
                                      <a href={`mailto:${em.email}`} className="provider-quick-link" title="Enviar correo">
                                        <Mail size={14} />
                                      </a>
                                    )}
                                    <button
                                      type="button"
                                      className="provider-remove-row-btn"
                                      onClick={() =>
                                        setEditForm((prev) => ({
                                          ...prev,
                                          emails: (prev.emails || []).filter((_, i) => i !== idx),
                                        }))
                                      }
                                      title="Eliminar correo"
                                    >
                                      <X size={14} />
                                    </button>
                                  </div>
                                ))}
                              </div>

                              <div className="provider-field is-full">
                                <label><MapPin size={13} /> Dirección</label>
                                <input
                                  className="provider-input"
                                  value={editForm.address}
                                  onChange={e => setEditForm({ ...editForm, address: e.target.value })}
                                  placeholder="Calle, nave, código postal, ciudad"
                                />
                              </div>

                              <div className="provider-field">
                                <label><Globe size={13} /> Sitio Web</label>
                                <input
                                  className="provider-input"
                                  value={editForm.website}
                                  onChange={e => setEditForm({ ...editForm, website: e.target.value })}
                                  placeholder="https://..."
                                />
                              </div>

                              <div className="provider-field">
                                <label><Euro size={13} /> Pedido Mínimo (€)</label>
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  className="provider-input"
                                  value={editForm.min_order}
                                  onChange={e => setEditForm({ ...editForm, min_order: e.target.value })}
                                  placeholder="0.00"
                                />
                              </div>

                              {/* Bloque B — Datos Fiscales y Condiciones de Pago */}
                              <div className="provider-field">
                                <label>Razón Social</label>
                                <input
                                  className="provider-input"
                                  value={editForm.legal_name || ''}
                                  onChange={e => setEditForm({ ...editForm, legal_name: e.target.value })}
                                  placeholder="Nombre fiscal S.L."
                                />
                              </div>

                              <div className="provider-field">
                                <label>CIF / NIF</label>
                                <input
                                  className="provider-input"
                                  style={{ textTransform: 'uppercase' }}
                                  value={editForm.tax_id || ''}
                                  onChange={e => setEditForm({ ...editForm, tax_id: e.target.value.toUpperCase() })}
                                  placeholder="B00000000"
                                />
                              </div>

                              <div className="provider-field">
                                <label>Código de Cliente</label>
                                <input
                                  className="provider-input"
                                  value={editForm.customer_code || ''}
                                  onChange={e => setEditForm({ ...editForm, customer_code: e.target.value })}
                                  placeholder="Nuestro nº de cliente"
                                />
                              </div>

                              <div className="provider-field">
                                <label>Forma de Pago Habitual</label>
                                <select
                                  className="provider-input"
                                  value={editForm.payment_method || ''}
                                  onChange={e => setEditForm({ ...editForm, payment_method: e.target.value })}
                                >
                                  <option value="">Sin definir</option>
                                  {PAYMENT_METHODS.map((pm) => <option key={pm} value={pm}>{pm}</option>)}
                                </select>
                              </div>

                              <div className="provider-field">
                                <label>Días de Vencimiento</label>
                                <input
                                  type="number"
                                  min="0"
                                  step="1"
                                  className="provider-input"
                                  value={editForm.payment_terms_days ?? 0}
                                  onChange={e => setEditForm({ ...editForm, payment_terms_days: e.target.value })}
                                  placeholder="0, 15, 30, 60"
                                />
                              </div>

                              {/* Bloque C — Logística y Notas Operativas */}
                              <div className="provider-field">
                                <label>Plazo de Entrega (días)</label>
                                <input
                                  type="number"
                                  min="0"
                                  step="1"
                                  className="provider-input"
                                  value={editForm.lead_time_days ?? 1}
                                  onChange={e => setEditForm({ ...editForm, lead_time_days: e.target.value })}
                                  placeholder="1"
                                />
                              </div>

                              <div className="provider-field is-full">
                                <label>Días de Reparto</label>
                                <div className="provider-days-selector">
                                  {DELIVERY_DAY_OPTIONS.map((day) => {
                                    const active = (editForm.delivery_days || []).includes(day);
                                    return (
                                      <button
                                        key={day}
                                        type="button"
                                        className={`provider-day-pill ${active ? 'is-active' : ''}`}
                                        onClick={() => {
                                          const curr = editForm.delivery_days || [];
                                          const next = active ? curr.filter((d) => d !== day) : [...curr, day];
                                          setEditForm({ ...editForm, delivery_days: next });
                                        }}
                                      >
                                        {day}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>

                              <div className="provider-field is-full">
                                <label><AlertCircle size={13} /> Observaciones / Horario límite / IBAN</label>
                                <textarea
                                  rows={3}
                                  className="provider-input"
                                  value={editForm.notes || ''}
                                  onChange={e => setEditForm({ ...editForm, notes: e.target.value })}
                                  placeholder="Ej: Pedidos antes de las 14h, IBAN ES00..., acuerdos especiales..."
                                />
                              </div>

                              <div className="provider-field is-full">
                                <label><AlertCircle size={13} /> Notas / Condiciones de Entrega</label>
                                <input
                                  className="provider-input"
                                  value={editForm.contact_info}
                                  onChange={e => setEditForm({ ...editForm, contact_info: e.target.value })}
                                  placeholder="Ej: Pedidos antes de las 14h, reparto martes y viernes..."
                                />
                              </div>
                            </div>

                            <div className="provider-edit-footer">
                              <button
                                type="submit"
                                className="provider-save-btn"
                                disabled={savingProvider}
                              >
                                {savingProvider ? <Loader2 size={16} className="provider-spin" /> : <Save size={16} />}
                                <span>{savingProvider ? 'Guardando...' : 'Guardar datos del proveedor'}</span>
                              </button>
                            </div>
                          </form>
                        )}
                      </div>
                    </div>
                  </section>

                  {/* ═══ SECCIÓN 2: KPIS Y EVOLUCIÓN (Contraída por defecto) ═══ */}
                  <section className="provider-accordion-card">
                    <div
                      className="provider-accordion-header"
                      onClick={() => toggleSection('kpis')}
                    >
                      <button
                        type="button"
                        className="provider-accordion-trigger"
                        aria-expanded={openSections.kpis}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleSection('kpis');
                        }}
                      >
                        <div className="provider-accordion-title-group">
                          <span className="provider-accordion-icon is-kpi">
                            <BarChart3 size={16} />
                          </span>
                          <span className="provider-accordion-title">KPIs y Evolución</span>
                        </div>

                        <div className="provider-accordion-summary-pills">
                          <span className="provider-pill is-info">
                            Consumo {kpis.window_days || kpiWindowDays}d: {formatEur(kpis.restock_30d_cost)}
                          </span>
                          <span className={`provider-pill ${kpis.low_stock_count > 0 ? 'is-warn' : 'is-success'}`}>
                            Bajo mínimo: {kpis.low_stock_count}
                          </span>
                          <span
                            className={`provider-pill ${
                              kpis.price_changes_count === 0
                                ? 'is-muted'
                                : kpis.avg_price_variation_pct >= priceIncreaseAlertPct
                                  ? 'is-danger'
                                  : kpis.avg_price_variation_pct > 0
                                    ? 'is-warn'
                                    : kpis.avg_price_variation_pct < 0
                                      ? 'is-success'
                                      : 'is-muted'
                            }`}
                          >
                            Var. precio: {formatPct(kpis.avg_price_variation_pct)}
                            {kpis.avg_price_variation_pct >= priceIncreaseAlertPct ? ' ⚠' : ''}
                          </span>
                        </div>
                      </button>

                      <div className="provider-accordion-actions">
                        <span className={`provider-accordion-chevron ${openSections.kpis ? 'is-open' : ''}`}>
                          <ChevronDown size={17} />
                        </span>
                      </div>
                    </div>

                    <div className={`provider-accordion-body ${openSections.kpis ? 'is-open' : ''}`}>
                      <div className="provider-accordion-inner">
                        <div className="provider-kpis-content">
                          {/* Tarjetas de métricas principales */}
                          <div className="provider-kpi-grid">
                            <div className="provider-kpi-card">
                              <span className="provider-kpi-label">Consumo Reposición {kpis.window_days || kpiWindowDays}d</span>
                              <strong className="provider-kpi-value">{formatEur(kpis.restock_30d_cost)}</strong>
                              <span className="provider-kpi-sub">
                                {minOrderVal > 0
                                  ? (minOrderDiff === 0
                                    ? `Supera pedido mín. (${formatEur(minOrderVal)})`
                                    : `Faltan ${formatEur(minOrderDiff)} para mín.`)
                                  : `Mes actual: ${formatEur(kpis.restock_month_cost)}`}
                              </span>
                            </div>

                            <div className="provider-kpi-card">
                              <span className="provider-kpi-label">Reposición Acumulada</span>
                              <strong className="provider-kpi-value">{formatEur(kpis.restock_total_cost)}</strong>
                              <span className="provider-kpi-sub">
                                Mes actual: {formatEur(kpis.restock_month_cost)}
                              </span>
                            </div>

                            <div className={`provider-kpi-card ${kpis.low_stock_count > 0 ? 'is-warn-card' : ''}`}>
                              <span className="provider-kpi-label">Insumos Bajo Mínimo</span>
                              <strong className="provider-kpi-value">
                                {kpis.low_stock_count}
                                <small> / {details.ingredients.length}</small>
                              </strong>
                              <span className="provider-kpi-sub">
                                {kpis.low_stock_count > 0 ? 'Requieren reposición' : 'Stock dentro de margen'}
                              </span>
                            </div>

                            <div className="provider-kpi-card">
                              <span className="provider-kpi-label">Variación Media Precios</span>
                              <strong
                                className={`provider-kpi-value ${
                                  kpis.avg_price_variation_pct > 0
                                    ? 'is-danger-text'
                                    : kpis.avg_price_variation_pct < 0
                                      ? 'is-success-text'
                                      : ''
                                }`}
                              >
                                {formatPct(kpis.avg_price_variation_pct)}
                              </strong>
                              <span className="provider-kpi-sub">
                                {kpis.price_changes_count} {kpis.price_changes_count === 1 ? 'cambio registrado' : 'cambios registrados'}
                              </span>
                            </div>
                          </div>

                          {/* Detalle en 2 columnas: Evolución, Alertas, Ahorro y Reposiciones */}
                          <div className="provider-kpi-details-grid">
                            {/* Evolución de Precios */}
                            <div className="provider-kpi-panel">
                              <div className="provider-kpi-panel-head">
                                <h5><History size={14} /> Evolución de Precios</h5>
                                <span className="provider-panel-count">{details.priceHistory.length}</span>
                              </div>
                              {details.priceHistory.length > 0 ? (
                                <div className="provider-kpi-list">
                                  {details.priceHistory.slice(0, 8).map(h => {
                                    const pct = Number(h.variation_percent || 0);
                                    const isUp = pct > 0;
                                    const isDown = pct < 0;
                                    return (
                                      <div key={h.id} className="provider-kpi-list-row">
                                        <div className="provider-kpi-row-main">
                                          <span className="provider-kpi-row-name">
                                            {h.ingredient?.name || 'Insumo'}
                                          </span>
                                          <span className="provider-kpi-row-meta">
                                            {formatShortDate(h.changed_at)} • {formatEur(h.old_purchase_price)} → {formatEur(h.new_purchase_price)}
                                          </span>
                                        </div>
                                        <span className={`provider-var-badge ${isUp ? 'is-up' : isDown ? 'is-down' : ''}`}>
                                          {isUp ? <TrendingUp size={12} /> : isDown ? <TrendingDown size={12} /> : null}
                                          {formatPct(pct)}
                                        </span>
                                      </div>
                                    );
                                  })}
                                </div>
                              ) : (
                                <p className="provider-kpi-empty">
                                  Sin cambios de precio registrados aún. Cada edición de precio se registrará aquí automáticamente.
                                </p>
                              )}
                            </div>

                            {/* Alertas de Stock Mínimo */}
                            <div className="provider-kpi-panel">
                              <div className="provider-kpi-panel-head">
                                <h5><AlertTriangle size={14} /> Alertas de Stock Mínimo</h5>
                                <span className="provider-panel-count">{details.lowStockIngredients.length}</span>
                              </div>
                              {details.lowStockIngredients.length > 0 ? (
                                <div className="provider-kpi-list">
                                  {details.lowStockIngredients.map(item => (
                                    <div key={item.id} className="provider-kpi-list-row">
                                      <div className="provider-kpi-row-main">
                                        <span className="provider-kpi-row-name">{item.name}</span>
                                        <span className="provider-kpi-row-meta">
                                          Stock: {Number(item.stock || 0)} {item.unit_short} / Mín: {Number(item.min_stock || 0)} {item.unit_short}
                                        </span>
                                      </div>
                                      <span className="provider-restock-badge">
                                        Reponer +{Math.ceil(item.suggested_restock)} {item.unit_short}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <p className="provider-kpi-empty is-ok">
                                  Todos los insumos con stock mínimo configurado están por encima del umbral.
                                </p>
                              )}
                            </div>

                            {/* Oportunidades de Ahorro */}
                            <div className="provider-kpi-panel">
                              <div className="provider-kpi-panel-head">
                                <h5><Sparkles size={14} /> Oportunidades de Ahorro</h5>
                                <span className="provider-panel-count">{details.savingsOpportunities.length}</span>
                              </div>
                              {details.savingsOpportunities.length > 0 ? (
                                <div className="provider-kpi-list">
                                  {details.savingsOpportunities.map(opt => (
                                    <div key={opt.ingredient_id} className="provider-kpi-list-row">
                                      <div className="provider-kpi-row-main">
                                        <span className="provider-kpi-row-name">{opt.ingredient_name}</span>
                                        <span className="provider-kpi-row-meta">
                                          Actual: {Number(opt.current_net_cost).toFixed(2)} {opt.unit_label} vs {opt.alt_provider_name}: {Number(opt.alt_net_cost).toFixed(2)} {opt.unit_label}
                                        </span>
                                      </div>
                                      <span className="provider-var-badge is-down">
                                        -{Number(opt.savings_pct).toFixed(1)}%
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <p className="provider-kpi-empty">
                                  Sin alternativas más económicas detectadas en otros proveedores del catálogo o historial.
                                </p>
                              )}
                            </div>

                            {/* Últimas Reposiciones */}
                            <div className="provider-kpi-panel">
                              <div className="provider-kpi-panel-head">
                                <h5><Package size={14} /> Últimas Reposiciones</h5>
                                <span className="provider-panel-count">{details.restockLogs.length}</span>
                              </div>
                              {details.restockLogs.length > 0 ? (
                                <div className="provider-kpi-list">
                                  {details.restockLogs.slice(0, 8).map(log => {
                                    const unitShort = log.ingredient?.calculation_type === 'unidad' ? 'ud' : 'g';
                                    return (
                                      <div key={log.id} className="provider-kpi-list-row">
                                        <div className="provider-kpi-row-main">
                                          <span className="provider-kpi-row-name">
                                            {log.ingredient?.name || 'Insumo'}
                                          </span>
                                          <span className="provider-kpi-row-meta">
                                            {formatShortDate(log.created_at)} • +{Number(log.quantity_added || 0)} {unitShort}
                                          </span>
                                        </div>
                                        <span className="provider-cost-pill">
                                          {formatEur(log.total_cost)}
                                        </span>
                                      </div>
                                    );
                                  })}
                                </div>
                              ) : (
                                <p className="provider-kpi-empty">
                                  Aún no hay entradas de stock registradas. Las reposiciones en Operaciones aparecerán aquí automáticamente.
                                </p>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </section>

                  {/* ═══ SECCIÓN 3: INSUMOS ASOCIADOS (Expandida por defecto) ═══ */}
                  <section className="provider-accordion-card">
                    <div
                      className="provider-accordion-header"
                      onClick={() => toggleSection('ingredients')}
                    >
                      <button
                        type="button"
                        className="provider-accordion-trigger"
                        aria-expanded={openSections.ingredients}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleSection('ingredients');
                        }}
                      >
                        <div className="provider-accordion-title-group">
                          <span className="provider-accordion-icon is-ing">
                            <Package size={16} />
                          </span>
                          <span className="provider-accordion-title">Insumos Asociados</span>
                        </div>
                        <div className="provider-accordion-summary-pills">
                          <span className="provider-pill">
                            {details.ingredients.length} {details.ingredients.length === 1 ? 'insumo' : 'insumos'}
                          </span>
                          {kpis.low_stock_count > 0 && (
                            <span className="provider-pill is-warn">
                              {kpis.low_stock_count} bajo mín.
                            </span>
                          )}
                        </div>
                      </button>

                      <div className="provider-accordion-actions">
                        <button
                          type="button"
                          className={`provider-link-toggle-btn ${showLinkPicker ? 'is-active' : ''}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setOpenSections(prev => ({ ...prev, ingredients: true }));
                            setShowLinkPicker(prev => !prev);
                          }}
                        >
                          <Link2 size={14} />
                          <span>{showLinkPicker ? 'Cerrar selector' : 'Vincular insumo'}</span>
                        </button>
                        <span className={`provider-accordion-chevron ${openSections.ingredients ? 'is-open' : ''}`}>
                          <ChevronDown size={17} />
                        </span>
                      </div>
                    </div>

                    <div className={`provider-accordion-body ${openSections.ingredients ? 'is-open' : ''}`}>
                      <div className="provider-accordion-inner">
                        <div className="provider-ingredients-content">
                          {/* Panel rápido para vincular insumos existentes a este proveedor */}
                          {showLinkPicker && (
                            <div className="provider-link-picker">
                              <div className="provider-link-picker-head">
                                <span>Añadir insumo existente a <strong>{details.provider.name}</strong></span>
                                <span className="provider-link-picker-count">
                                  {details.availableToLink.length} disponibles
                                </span>
                              </div>
                              <div className="provider-inline-search">
                                <Search size={15} />
                                <input
                                  type="text"
                                  value={linkSearch}
                                  onChange={e => setLinkSearch(e.target.value)}
                                  placeholder="Buscar insumo para vincular (ej: Arroz, Salmón...)"
                                  autoFocus
                                />
                              </div>
                              <div className="provider-link-picker-list custom-scrollbar">
                                {filteredLinkableIngredients.length > 0 ? (
                                  filteredLinkableIngredients.map(avail => {
                                    const isLinking = !!linkingIngIds[avail.id];
                                    return (
                                      <div key={avail.id} className="provider-link-option">
                                        <div className="provider-link-option-info">
                                          <span className="provider-link-option-name">{avail.name}</span>
                                          <span className="provider-link-option-meta">
                                            {avail.provider ? `Actual: ${avail.provider}` : 'Sin proveedor'} • {formatEur(avail.purchase_price)}
                                          </span>
                                        </div>
                                        <button
                                          type="button"
                                          className="provider-link-add-btn"
                                          disabled={isLinking}
                                          onClick={() => handleLinkIngredient(avail)}
                                        >
                                          {isLinking ? <Loader2 size={13} className="provider-spin" /> : <Plus size={13} />}
                                          <span>Vincular</span>
                                        </button>
                                      </div>
                                    );
                                  })
                                ) : (
                                  <p className="provider-kpi-empty">No se encontraron insumos disponibles con ese filtro.</p>
                                )}
                              </div>
                            </div>
                          )}

                          {/* Búsqueda rápida interna de insumos vinculados */}
                          {details.ingredients.length > 0 && (
                            <div className="provider-ingredients-toolbar">
                              <div className="provider-inline-search">
                                <Search size={15} />
                                <input
                                  type="text"
                                  value={ingredientSearch}
                                  onChange={e => setIngredientSearch(e.target.value)}
                                  placeholder="Filtrar insumos de este proveedor..."
                                />
                                {ingredientSearch && (
                                  <button
                                    type="button"
                                    className="provider-inline-clear"
                                    onClick={() => setIngredientSearch('')}
                                    aria-label="Limpiar búsqueda"
                                  >
                                    <X size={14} />
                                  </button>
                                )}
                              </div>
                              <span className="provider-inline-hint">
                                Edita precio o formato y pulsa Guardar para recalcular escandallos y sincronizar Sheets
                              </span>
                            </div>
                          )}

                          {/* Lista con edición inline de precio y formato */}
                          {filteredLinkedIngredients.length > 0 ? (
                            <div className="provider-ing-list">
                              {filteredLinkedIngredients.map(ing => {
                                const draft = priceDrafts[ing.id] || {
                                  purchase_price: String(ing.purchase_price ?? 0),
                                  purchase_format: String(ing.purchase_format ?? 1),
                                };
                                const isUnit = ing.calculation_type === 'unidad';
                                const formatUnit = isUnit ? 'ud' : 'g';
                                const netUnitLabel = isUnit ? '€/ud' : '€/kg';
                                const dirty = isIngredientDirty(ing);
                                const isSaving = !!savingIngIds[ing.id];
                                const isUnlinking = !!unlinkingIngIds[ing.id];
                                const isLowStock = Number(ing.min_stock || 0) > 0 && Number(ing.stock || 0) <= Number(ing.min_stock || 0);
                                const liveNetCost = dirty
                                  ? computeNetCostPreview(draft.purchase_price, draft.purchase_format, ing.waste_percentage, ing.calculation_type)
                                  : Number(ing.net_cost_per_unit || ing.cost_per_unit || 0);

                                return (
                                  <div
                                    key={ing.id}
                                    className={`provider-ing-row ${dirty ? 'is-dirty' : ''} ${isLowStock ? 'is-low-stock' : ''}`}
                                  >
                                    <div className="provider-ing-info">
                                      <div className="provider-ing-name-line">
                                        <span className="provider-ing-name">{ing.name}</span>
                                        {ing.categories?.name && (
                                          <span className="provider-ing-cat">{ing.categories.name}</span>
                                        )}
                                        {isLowStock && (
                                          <span className="provider-ing-low-badge">
                                            <AlertTriangle size={11} />
                                            Stock: {Number(ing.stock || 0)}{formatUnit}
                                          </span>
                                        )}
                                      </div>
                                      <div className="provider-ing-meta">
                                        <span>Merma: {Number(ing.waste_percentage || 0)}%</span>
                                        <span>•</span>
                                        <span className="provider-ing-net-cost">
                                          Coste neto: <strong>{liveNetCost.toFixed(2).replace('.', ',')} {netUnitLabel}</strong>
                                        </span>
                                      </div>
                                    </div>

                                    <div className="provider-ing-editor">
                                      <div className="provider-ing-input-group">
                                        <label>Precio (€)</label>
                                        <div className="provider-ing-input-wrap">
                                          <input
                                            type="number"
                                            step="0.01"
                                            min="0"
                                            value={draft.purchase_price}
                                            onChange={e => handleDraftChange(ing.id, 'purchase_price', e.target.value)}
                                            onKeyDown={e => {
                                              if (e.key === 'Enter' && dirty) {
                                                e.preventDefault();
                                                handleSaveIngredientPrice(ing);
                                              }
                                            }}
                                            aria-label={`Precio de compra de ${ing.name}`}
                                          />
                                          <span className="provider-ing-unit">€</span>
                                        </div>
                                      </div>

                                      <div className="provider-ing-input-group">
                                        <label>Formato ({formatUnit})</label>
                                        <div className="provider-ing-input-wrap">
                                          <input
                                            type="number"
                                            step={isUnit ? '1' : '10'}
                                            min="1"
                                            value={draft.purchase_format}
                                            onChange={e => handleDraftChange(ing.id, 'purchase_format', e.target.value)}
                                            onKeyDown={e => {
                                              if (e.key === 'Enter' && dirty) {
                                                e.preventDefault();
                                                handleSaveIngredientPrice(ing);
                                              }
                                            }}
                                            aria-label={`Formato de compra de ${ing.name}`}
                                          />
                                          <span className="provider-ing-unit">{formatUnit}</span>
                                        </div>
                                      </div>

                                      <div className="provider-ing-row-actions">
                                        <button
                                          type="button"
                                          className={`provider-ing-save-btn ${dirty ? 'is-ready' : ''}`}
                                          disabled={!dirty || isSaving}
                                          onClick={() => handleSaveIngredientPrice(ing)}
                                          title={dirty ? 'Guardar nuevo precio' : 'Sin cambios pendientes'}
                                        >
                                          {isSaving ? (
                                            <Loader2 size={14} className="provider-spin" />
                                          ) : (
                                            <Check size={14} />
                                          )}
                                          <span>Guardar</span>
                                        </button>

                                        <button
                                          type="button"
                                          className="provider-ing-unlink-btn"
                                          disabled={isUnlinking}
                                          onClick={() => handleUnlinkIngredient(ing)}
                                          title="Desvincular de este proveedor"
                                        >
                                          {isUnlinking ? (
                                            <Loader2 size={14} className="provider-spin" />
                                          ) : (
                                            <Unlink size={14} />
                                          )}
                                        </button>
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          ) : details.ingredients.length > 0 ? (
                            <p className="provider-kpi-empty">
                              Ningún insumo coincide con “{ingredientSearch}”.
                            </p>
                          ) : (
                            <div className="provider-ing-empty">
                              <Package size={28} strokeWidth={1.5} />
                              <p>No hay insumos asociados a este proveedor todavía.</p>
                              <button
                                type="button"
                                className="provider-link-toggle-btn is-active"
                                onClick={() => setShowLinkPicker(true)}
                              >
                                <Link2 size={14} />
                                <span>Vincular primer insumo</span>
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </section>

                </div>
              ) : null}
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Modal Alta (Bachan Style) */}
      {showAdd && createPortal(
        <div className="modal-overlay" onClick={() => setShowAdd(false)}>
          <div
            className={`modal-content-styled ${isClosing ? 'scale-out' : 'scale-in'}`}
            onClick={e => e.stopPropagation()}
          >
            <form onSubmit={handleAddSubmit}>
              <div className="modal-head">
                <div>
                  <h3>Alta de Proveedor</h3>
                  <p>Añade un nuevo suministrador a tu red</p>
                </div>
                <div className="icon-head">
                  <Plus size={24} />
                </div>
              </div>

              <div className="modal-body-form">
                <div className="form-group">
                  <label>Nombre de la Empresa *</label>
                  <input
                    className="styled-input"
                    placeholder="Ej: Mayorista Bachan S.L."
                    value={formData.name}
                    onChange={e => setFormData({ ...formData, name: e.target.value })}
                    autoFocus
                    required
                  />
                </div>

                <div className="providers-form-grid-2">
                  <div className="form-group">
                    <label>Persona de Contacto</label>
                    <input
                      className="styled-input"
                      placeholder="Ej: Paco"
                      value={formData.contact_person}
                      onChange={e => setFormData({ ...formData, contact_person: e.target.value })}
                    />
                  </div>
                  <div className="form-group">
                    <label>Teléfono (WhatsApp)</label>
                    <input
                      className="styled-input"
                      placeholder="+34 600 000 000"
                      value={formData.phone}
                      onChange={e => setFormData({ ...formData, phone: e.target.value })}
                    />
                  </div>
                </div>

                <div className="form-group">
                  <label>Correo Electrónico</label>
                  <input
                    className="styled-input"
                    type="email"
                    placeholder="ejemplo@proveedor.com"
                    value={formData.email}
                    onChange={e => setFormData({ ...formData, email: e.target.value })}
                  />
                </div>

                <div className="form-group">
                  <label>Dirección Física</label>
                  <input
                    className="styled-input"
                    placeholder="Calle, Ciudad, CP"
                    value={formData.address}
                    onChange={e => setFormData({ ...formData, address: e.target.value })}
                  />
                </div>

                <div className="providers-form-grid-2">
                  <div className="form-group">
                    <label>Sitio Web</label>
                    <input
                      className="styled-input"
                      placeholder="https://..."
                      value={formData.website}
                      onChange={e => setFormData({ ...formData, website: e.target.value })}
                    />
                  </div>
                  <div className="form-group">
                    <label>Pedido Mínimo (€)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      className="styled-input"
                      placeholder="0.00"
                      value={formData.min_order}
                      onChange={e => setFormData({ ...formData, min_order: e.target.value })}
                    />
                  </div>
                </div>
              </div>

              <div className="modal-footer-styled">
                <button type="button" className="btn-ghost" onClick={() => setShowAdd(false)}>Cancelar</button>
                <button type="submit" className="btn-submit-styled">GUARDAR PROVEEDOR</button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* Modal Confirmación Borrado */}
      <ConfirmationModal
        isOpen={!!confirmDelete}
        onClose={() => setConfirmDelete(null)}
        onConfirm={handleDelete}
        title="¿Eliminar proveedor?"
        message="Esta acción no se puede deshacer y fallará si hay insumos vinculados."
        confirmText="ELIMINAR"
        cancelText="CANCELAR"
      />
    </div>
  );
}
