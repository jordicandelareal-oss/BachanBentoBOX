import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Plus,
  FileText,
  Upload,
  Sparkles,
  Loader2,
  X,
  CheckCircle2,
  Trash2,
  Edit3,
  ExternalLink,
  Layers,
  AlertCircle,
  Calendar as CalendarIcon,
  List as ListIcon,
  Eye,
  EyeOff,
  RotateCw,
} from 'lucide-react';
import { supabase } from '../../lib/supabaseClient';
import { useStaffSession } from '../../hooks/useStaffSession';
import { useAppSettings } from '../../hooks/useAppSettings';
import { useLanguage } from '../../i18n/LanguageContext';
import { canUseNana } from '../../lib/staffPermissions';
import { parseInvoiceHybridWithNana, archiveInvoiceToDrive } from '../../lib/geminiClient';
import { compressImage, blobToBase64 } from '../../lib/imageUtils';
import InvoiceCalendarView from './InvoiceCalendarView';
import IngredientSearchCombobox from './IngredientSearchCombobox';

function cleanIngredientName(raw) {
  let s = String(raw || '')
    // Eliminar caracteres CJK (chino/japonés/coreano)
    .replace(/[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+/g, ' ')
    // Eliminar sufijos de peso/volumen/pack
    .replace(/\b\d+(?:[.,]\d+)?\s*(?:kg|kilos?|g|gr|grs|ml|l|litros?|uds?|unidades?)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return String(raw || '').trim();
  // Capitalizar suavemente si venía todo en mayúsculas
  if (s === s.toUpperCase()) {
    s = s
      .toLowerCase()
      .split(' ')
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
  }
  return s;
}

const fmtEur = (n) => `${Number(n || 0).toFixed(2).replace('.', ',')} €`;

const mapProviderPaymentMethod = (raw) => {
  if (!raw) return null;
  const s = String(raw).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (s.includes('domicilia')) return 'domiciliacion';
  if (s.includes('tarjeta')) return 'tarjeta';
  if (s.includes('efectivo')) return 'efectivo';
  if (s.includes('transfer')) return 'transferencia';
  return null;
};

const addDaysIso = (isoDate, days) => {
  const n = parseInt(days, 10);
  if (!isoDate || Number.isNaN(n) || n < 0) return '';
  const parts = String(isoDate).slice(0, 10).split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return '';
  const d = new Date(parts[0], parts[1] - 1, parts[2] + n);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const EMPTY_FORM = {
  id: null,
  document_type: 'factura',
  supplier_id: '',
  supplier_name: '',
  invoice_number: '',
  issue_date: new Date().toISOString().slice(0, 10),
  due_date: '',
  base_amount: '',
  vat_rate: '10',
  vat_amount: '',
  total_amount: '',
  status: 'pendiente',
  payment_method: 'transferencia',
  attachment_url: '',
  attachment_name: '',
  storage_path: '',
  supplier_tax_id: '',
  prices_include_vat: false,
  tax_breakdown: [],
  parsed_by_nana: false,
  pdf_totals_balanced: null,
  notes: '',
};

const WEIGHT_PACK_OPTIONS = [
  { value: 1000, label: 'Bolsa / Envase 1 kg (1.000 g)', shortLabel: 'Bolsa 1 kg' },
  { value: 500, label: 'Envase 500 g', shortLabel: 'Envase 500 g' },
  { value: 2000, label: 'Envase 2 kg (2.000 g)', shortLabel: 'Envase 2 kg' },
  { value: 5000, label: 'Saco / Garrafa 5 kg (5.000 g)', shortLabel: 'Saco 5 kg' },
  { value: 10000, label: 'Saco 10 kg (10.000 g)', shortLabel: 'Saco 10 kg' },
  { value: 20000, label: 'Saco 20 kg (20.000 g)', shortLabel: 'Saco 20 kg' },
  { value: 1, label: '1 g (suelto)', shortLabel: '1 g (suelto)' },
];

const UNIT_PACK_OPTIONS = [
  { value: 1, label: '1 ud (suelto)', shortLabel: '1 ud (suelto)' },
  { value: 6, label: 'Pack / Caja 6 uds', shortLabel: 'Caja 6 uds' },
  { value: 12, label: 'Caja 12 uds', shortLabel: 'Caja 12 uds' },
  { value: 24, label: 'Caja 24 uds', shortLabel: 'Caja 24 uds' },
];

function formatPackLabel(factor, isWeight) {
  const num = Number(factor || 1);
  const opts = isWeight ? WEIGHT_PACK_OPTIONS : UNIT_PACK_OPTIONS;
  const hit = opts.find((o) => o.value === num);
  if (hit) return hit.shortLabel;
  return isWeight
    ? `${num.toLocaleString('es-ES', { maximumFractionDigits: 2 })} g`
    : `${num.toLocaleString('es-ES', { maximumFractionDigits: 2 })} ud`;
}

function deducePackFactorClient(detectedFromText, calcType, purchaseFormat) {
  const fmtStr = String(purchaseFormat || '').toLowerCase().replace(',', '.').trim();
  // Regla estricta: si el ingrediente destino es 'unidad', NUNCA aplicar pesos (ej. 1KG -> 1000).
  if (calcType === 'unidad') {
    const m = fmtStr.match(/(?:caja|pack|x)\s*(\d+(?:\.\d+)?)/i) || fmtStr.match(/(\d+(?:\.\d+)?)\s*ud/i);
    if (m) return Number(m[1]) || 1;
    return 1;
  }
  const txtFactor = Number(detectedFromText);
  if (Number.isFinite(txtFactor) && txtFactor > 0) {
    return txtFactor;
  }
  if (fmtStr) {
    const kg = fmtStr.match(/(\d+(?:\.\d+)?)\s*(?:kg|l)\b/i);
    if (kg) return Math.round(Number(kg[1]) * 1000);
    const g = fmtStr.match(/(\d+(?:\.\d+)?)\s*(?:g|gr|ml)\b/i);
    if (g) return Math.round(Number(g[1]));
    const rawNum = Number(fmtStr);
    if (Number.isFinite(rawNum) && rawNum > 0) {
      return rawNum <= 50 ? Math.round(rawNum * 1000) : rawNum;
    }
  }
  return 1;
}

function evaluateLineSlip(it, ingredientsList) {
  if (it.classification !== 'ingredient_existing' || !it.ingredient_id) {
    return { isSlip: false };
  }
  const ing = ingredientsList.find((x) => x.id === it.ingredient_id);
  if (!ing) return { isSlip: false };
  const isWeight = ing.calculation_type === 'peso';
  const cf = Math.max(0.0001, Number(it.conversion_factor || 1));
  const unitPriceNet = Number(it.unit_price_net || 0);
  if (unitPriceNet <= 0) return { isSlip: false };

  const prevCost = Number(ing.net_cost_per_unit || 0);
  if (prevCost <= 0) return { isSlip: false };

  const newCost = isWeight ? (unitPriceNet / cf) * 1000 : unitPriceNet / cf;
  const ratio = newCost / prevCost;
  const isSlip = ratio >= 3 || ratio <= 0.33;
  return {
    isSlip,
    isTooHigh: ratio >= 3,
    isTooLow: ratio <= 0.33,
    newCost,
    prevCost,
    ratio,
    isWeight,
    unitSuffix: isWeight ? '€/kg' : '€/ud',
  };
}

export default function SupplierInvoicesTab({ providers = [] }) {
  const { activeStaff, permissions } = useStaffSession();
  const { businessConfig } = useAppSettings();
  const { t } = useLanguage();
  const canViewPrices = Boolean(permissions?.can_view_costs);
  const nanaAllowed = canUseNana(activeStaff);
  const priceSurgeThresholdPct = Number(businessConfig?.priceSurgeThresholdPct ?? 5);

  const [invoices, setInvoices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState('list'); // 'list' | 'calendar'
  const [ingredientsList, setIngredientsList] = useState([]);
  const [categoriesList, setCategoriesList] = useState([]);

  // Filtros
  const [filterProvider, setFilterProvider] = useState('ALL');
  const [filterType, setFilterType] = useState('ALL');
  const [filterStatus, setFilterStatus] = useState('ALL');
  const [filterMonth, setFilterMonth] = useState('');

  // Selección para agrupar albaranes
  const [selectedDeliveryIds, setSelectedDeliveryIds] = useState(() => new Set());
  const [consolidatingIds, setConsolidatingIds] = useState([]);

  // Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [localFileData, setLocalFileData] = useState(null); // { base64, mimeType }
  const [scanningAi, setScanningAi] = useState(false);
  const [detectedTemplateBadge, setDetectedTemplateBadge] = useState('');
  const [invoiceItems, setInvoiceItems] = useState([]); // preview lines
  const [readingPdf, setReadingPdf] = useState(false);
  const [pdfNotice, setPdfNotice] = useState(''); // error o aviso visible en modal
  const [pdfDebugSnippet, setPdfDebugSnippet] = useState('');
  const [isDuplicateWarning, setIsDuplicateWarning] = useState(false);
  const [mathDiffInfo, setMathDiffInfo] = useState(null); // { ok, diff }
  const [suggestedNewProvider, setSuggestedNewProvider] = useState(null);
  const [summaryToast, setSummaryToast] = useState('');
  const [showDocViewer, setShowDocViewer] = useState(false);
  const [docSignedUrl, setDocSignedUrl] = useState('');
  const [docCacheHit, setDocCacheHit] = useState(false);
  const [currentCacheKey, setCurrentCacheKey] = useState('');
  const [expandedInvoiceId, setExpandedInvoiceId] = useState(null);
  const [expandedItemsById, setExpandedItemsById] = useState({});
  const [loadingExpandedId, setLoadingExpandedId] = useState(null);

  const fetchInvoices = async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from('supplier_invoices')
      .select('*')
      .order('issue_date', { ascending: false })
      .order('created_at', { ascending: false });
    if (!error) setInvoices(data || []);
    setLoading(false);
  };

  useEffect(() => {
    fetchInvoices();
  }, []);

  useEffect(() => {
    if (!modalOpen || ingredientsList.length > 0) return;
    supabase
      .from('ingredients')
      .select('id, name, stock, purchase_price, purchase_format, net_cost_per_unit, unit_id, calculation_type, waste_percentage')
      .order('name')
      .then(({ data }) => {
        if (Array.isArray(data)) setIngredientsList(data);
      })
      .catch(() => {});
    supabase
      .from('ingredient_categories')
      .select('id, name')
      .order('name')
      .then(({ data }) => {
        if (Array.isArray(data)) setCategoriesList(data);
      })
      .catch(() => {});
  }, [modalOpen, ingredientsList.length]);

  const todayIso = new Date().toISOString().slice(0, 10);
  const currentMonth = todayIso.slice(0, 7);
  const currentMonthLabel = useMemo(() => {
    const [y, m] = currentMonth.split('-').map(Number);
    const monthsEs = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
    return `${monthsEs[(m || 1) - 1]} ${y}`;
  }, [currentMonth]);

  const hasActiveFilters =
    filterProvider !== 'ALL' ||
    filterType !== 'ALL' ||
    filterStatus !== 'ALL' ||
    Boolean(filterMonth);

  const filtered = useMemo(() => {
    return invoices.filter((inv) => {
      if (filterProvider !== 'ALL' && inv.supplier_id !== filterProvider && inv.supplier_name !== filterProvider) return false;
      if (filterType !== 'ALL' && inv.document_type !== filterType) return false;
      const effectiveStatus =
        inv.status === 'pendiente' && inv.due_date && inv.due_date < todayIso ? 'vencida' : inv.status;
      if (filterStatus !== 'ALL' && effectiveStatus !== filterStatus) return false;
      if (filterMonth && !String(inv.issue_date || '').startsWith(filterMonth)) return false;
      return true;
    });
  }, [invoices, filterProvider, filterType, filterStatus, filterMonth, todayIso]);

  // Totales exactos del listado visible (excluye albaranes agrupados para no duplicar gasto)
  const visibleTotals = useMemo(() => {
    let base = 0;
    let vat = 0;
    let total = 0;
    for (const inv of filtered) {
      if (inv.document_type === 'albaran' && Boolean(inv.parent_invoice_id)) continue;
      base += Number(inv.base_amount || 0);
      vat += Number(inv.vat_amount || 0);
      total += Number(inv.total_amount || 0);
    }
    return { base, vat, total };
  }, [filtered]);

  // KPIs contables: si hay filtros activos, sobre el listado filtrado; si no, sobre el mes actual
  const kpis = useMemo(() => {
    const source = hasActiveFilters ? filtered : invoices;
    let periodBase = 0;
    let periodTotal = 0;
    let pendingTotal = 0;
    let overdueTotal = 0;
    let unbilledDeliveries = 0;

    for (const inv of source) {
      const isGroupedChild = inv.document_type === 'albaran' && Boolean(inv.parent_invoice_id);
      if (inv.document_type === 'albaran' && !inv.parent_invoice_id) {
        unbilledDeliveries += 1;
      }
      if (isGroupedChild) continue;

      const baseAmt = Number(inv.base_amount || 0);
      const totalAmt = Number(inv.total_amount || 0);
      const matchesPeriod = hasActiveFilters || String(inv.issue_date || '').startsWith(currentMonth);
      if (matchesPeriod) {
        periodBase += baseAmt;
        periodTotal += totalAmt;
      }
      const isOverdue =
        inv.status === 'vencida' ||
        (inv.status === 'pendiente' && inv.due_date && inv.due_date < todayIso);
      if (isOverdue) {
        overdueTotal += totalAmt;
      } else if (inv.status === 'pendiente') {
        pendingTotal += totalAmt;
      }
    }
    return { periodBase, periodTotal, pendingTotal, overdueTotal, unbilledDeliveries };
  }, [invoices, filtered, hasActiveFilters, currentMonth, todayIso]);

  const handleToggleExpandInvoice = async (invId) => {
    if (expandedInvoiceId === invId) {
      setExpandedInvoiceId(null);
      return;
    }
    setExpandedInvoiceId(invId);
    if (expandedItemsById[invId]) return;
    setLoadingExpandedId(invId);
    try {
      const { data, error } = await supabase
        .from('supplier_invoice_items')
        .select('id, description, quantity, unit_price_net, line_total_net, vat_rate, conversion_factor, unit_label, classification, ingredient:ingredients(id, name, calculation_type)')
        .eq('invoice_id', invId)
        .order('line_order', { ascending: true });
      if (!error) {
        setExpandedItemsById((prev) => ({ ...prev, [invId]: data || [] }));
      }
    } finally {
      setLoadingExpandedId(null);
    }
  };

  // Albaranes seleccionados para consolidar
  const selectedDeliveries = useMemo(
    () => invoices.filter((i) => selectedDeliveryIds.has(i.id)),
    [invoices, selectedDeliveryIds]
  );

  const canConsolidate = useMemo(() => {
    if (selectedDeliveries.length === 0) return false;
    const keys = new Set(selectedDeliveries.map((d) => d.supplier_id || d.supplier_name));
    return keys.size === 1;
  }, [selectedDeliveries]);

  const openNewModal = () => {
    setConsolidatingIds([]);
    setLocalFileData(null);
    setDetectedTemplateBadge('');
    setInvoiceItems([]);
    setPdfNotice('');
    setPdfDebugSnippet('');
    setReadingPdf(false);
    setIsDuplicateWarning(false);
    setMathDiffInfo(null);
    setSuggestedNewProvider(null);
    setForm({ ...EMPTY_FORM, issue_date: todayIso });
    setModalOpen(true);
  };

  const openEditModal = (inv) => {
    setConsolidatingIds([]);
    setLocalFileData(null);
    setForm({
      id: inv.id,
      document_type: inv.document_type || 'factura',
      supplier_id: inv.supplier_id || '',
      supplier_name: inv.supplier_name || '',
      invoice_number: inv.invoice_number || '',
      issue_date: inv.issue_date || todayIso,
      due_date: inv.due_date || '',
      base_amount: String(inv.base_amount ?? ''),
      vat_rate: String(inv.vat_rate ?? '10'),
      vat_amount: String(inv.vat_amount ?? ''),
      total_amount: String(inv.total_amount ?? ''),
      status: inv.status || 'pendiente',
      payment_method: inv.payment_method || 'transferencia',
      attachment_url: inv.attachment_url || '',
      attachment_name: inv.attachment_name || '',
      notes: inv.notes || '',
    });
    setModalOpen(true);
  };

  const handleConsolidateDeliveries = () => {
    if (!canConsolidate) return;
    const first = selectedDeliveries[0];
    const sumBase = selectedDeliveries.reduce((s, d) => s + Number(d.base_amount || 0), 0);
    const sumVat = selectedDeliveries.reduce((s, d) => s + Number(d.vat_amount || 0), 0);
    const sumTotal = selectedDeliveries.reduce((s, d) => s + Number(d.total_amount || 0), 0);
    const docsList = selectedDeliveries.map((d) => d.invoice_number).join(', ');

    setConsolidatingIds(selectedDeliveries.map((d) => d.id));
    setLocalFileData(null);
    setForm({
      ...EMPTY_FORM,
      document_type: 'factura',
      supplier_id: first.supplier_id || '',
      supplier_name: first.supplier_name || '',
      invoice_number: '',
      issue_date: todayIso,
      base_amount: sumBase.toFixed(2),
      vat_rate: sumBase > 0 ? String(Math.round((sumVat / sumBase) * 100)) : '10',
      vat_amount: sumVat.toFixed(2),
      total_amount: sumTotal.toFixed(2),
      notes: `Agrupa albaranes: ${docsList}`,
    });
    setModalOpen(true);
  };

  // Cálculo bidireccional Base <-> IVA <-> Total
  const handleBaseOrRateChange = (nextBase, nextRate) => {
    const b = parseFloat(nextBase);
    const r = parseFloat(nextRate);
    if (!Number.isFinite(b)) {
      setForm((prev) => ({ ...prev, base_amount: nextBase, vat_rate: nextRate }));
      return;
    }
    if (nextRate === 'mixto') {
      const vat = parseFloat(form.vat_amount) || 0;
      setForm((prev) => ({
        ...prev,
        base_amount: nextBase,
        vat_rate: '0',
        total_amount: (b + vat).toFixed(2),
      }));
      return;
    }
    const rateNum = Number.isFinite(r) ? r : 0;
    const vat = b * (rateNum / 100);
    setForm((prev) => ({
      ...prev,
      base_amount: nextBase,
      vat_rate: nextRate,
      vat_amount: vat.toFixed(2),
      total_amount: (b + vat).toFixed(2),
    }));
  };

  const handleTotalChange = (nextTotal) => {
    const tot = parseFloat(nextTotal);
    const rate = parseFloat(form.vat_rate);
    if (!Number.isFinite(tot) || !Number.isFinite(rate)) {
      setForm((prev) => ({ ...prev, total_amount: nextTotal }));
      return;
    }
    const base = tot / (1 + rate / 100);
    const vat = tot - base;
    setForm((prev) => ({
      ...prev,
      total_amount: nextTotal,
      base_amount: base.toFixed(2),
      vat_amount: vat.toFixed(2),
    }));
  };

  const applyParsedInvoiceResult = (res, fromCache = false) => {
    const h = res?.header || {};
    const mp = res?.matched_provider || null;
    const docType = ['factura', 'albaran', 'ticket'].includes(h.document_type)
      ? h.document_type
      : 'factura';
    const normCif = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').trim();
    const detectedProv =
      (mp?.id && providers.find((p) => p.id === mp.id)) ||
      (h.supplier_cif && providers.find((p) => normCif(p.tax_id) === normCif(h.supplier_cif))) ||
      mp ||
      null;
    const resolvedProviderId = detectedProv?.id || '';
    const computedDue =
      detectedProv &&
      detectedProv.payment_terms_days !== null &&
      detectedProv.payment_terms_days !== undefined &&
      (h.issue_date || form.issue_date)
        ? addDaysIso(h.issue_date || form.issue_date, detectedProv.payment_terms_days)
        : '';
    setForm((prev) => ({
      ...prev,
      document_type: docType === 'albaran' ? 'albaran' : 'factura',
      supplier_id: resolvedProviderId,
      supplier_name: detectedProv?.name || h.supplier_name || prev.supplier_name,
      supplier_tax_id: h.supplier_cif || detectedProv?.tax_id || '',
      invoice_number: h.invoice_number || prev.invoice_number,
      issue_date: h.issue_date || prev.issue_date,
      due_date: computedDue || prev.due_date,
      payment_method: mapProviderPaymentMethod(detectedProv?.payment_method) || prev.payment_method,
      base_amount: Number(h.subtotal_net || 0).toFixed(2),
      vat_rate: String(h.tax_breakdown?.[0]?.rate ?? (h.subtotal_net > 0 ? Math.round((h.total_vat / h.subtotal_net) * 100) : 21)),
      vat_amount: Number(h.total_vat || 0).toFixed(2),
      total_amount: Number(h.total_gross || 0).toFixed(2),
      prices_include_vat: Boolean(h.prices_include_vat),
      tax_breakdown: Array.isArray(h.tax_breakdown) ? h.tax_breakdown : [],
      parsed_by_nana: true,
      pdf_totals_balanced: Boolean(h.math_ok),
    }));
    setIsDuplicateWarning(Boolean(h.is_duplicate));
    setMathDiffInfo({ ok: Boolean(h.math_ok), diff: Number(h.math_diff || 0) });
    setSuggestedNewProvider(
      resolvedProviderId
        ? null
        : res?.suggested_new_provider ||
            (h.supplier_name
              ? {
                  name: h.supplier_name,
                  legal_name: h.supplier_name,
                  tax_id: h.supplier_cif || null,
                }
              : null)
    );
    setDocCacheHit(fromCache);
    setDetectedTemplateBadge(
      detectedProv
        ? `Nana IA${fromCache ? ' (caché)' : ''} · ${detectedProv.name}`
        : `Nana IA${fromCache ? ' (caché)' : ''} · Revisa proveedor y líneas`
    );
    setInvoiceItems(
      (res?.lines || []).map((ln, idx) => {
        const linkedIng = ln.ingredient_id
          ? ingredientsList.find((x) => x.id === ln.ingredient_id)
          : null;
        const calcType = linkedIng?.calculation_type || (['kg', 'g', 'l', 'ml'].includes(String(ln.unit_label || '').toLowerCase()) ? 'peso' : 'unidad');
        const safeFactor =
          ln.match_source === 'mapping'
            ? Number(ln.conversion_factor || 1)
            : linkedIng
            ? deducePackFactorClient(ln.detected_pack_factor, linkedIng.calculation_type, linkedIng.purchase_format)
            : calcType === 'unidad'
            ? 1
            : Number(ln.conversion_factor || ln.detected_pack_factor || 1);
        return {
          ...ln,
          description: ln.raw_description || '',
          new_name: cleanIngredientName(ln.raw_description || ''),
          vat_rate: ln.tax_rate ?? 21,
          conversion_factor: safeFactor,
          _key: `nana-${idx}-${Date.now()}`,
          _editingPack: false,
          _customPack: false,
          _confirmExtremePrice: false,
          new_category_id: '',
          new_unit: calcType === 'peso' ? 'KG' : 'UD',
          new_waste: '0',
        };
      })
    );
  };

  const runHybridParse = async ({
    base64 = null,
    storagePath = null,
    mimeType = 'application/pdf',
    cacheKey = '',
    forceRefresh = false,
  }) => {
    if (!nanaAllowed || (!base64 && !storagePath)) return;
    if (cacheKey && !forceRefresh) {
      try {
        const cached = sessionStorage.getItem(cacheKey);
        if (cached) {
          applyParsedInvoiceResult(JSON.parse(cached), true);
          return;
        }
      } catch {
        // ignore cache error
      }
    }
    setReadingPdf(true);
    setScanningAi(true);
    setPdfNotice('');
    setDetectedTemplateBadge('');
    setIsDuplicateWarning(false);
    setMathDiffInfo(null);
    setSuggestedNewProvider(null);
    setDocCacheHit(false);
    try {
      const res = await parseInvoiceHybridWithNana({
        staffId: activeStaff?.id,
        fileBase64: storagePath ? null : base64,
        storagePath: storagePath || null,
        mimeType,
      });
      if (cacheKey) {
        try {
          sessionStorage.setItem(cacheKey, JSON.stringify(res));
        } catch {
          // ignore quota error
        }
      }
      applyParsedInvoiceResult(res, false);
    } catch (err) {
      console.error('[parse_invoice_hybrid]', err);
      setPdfNotice(`Error leyendo con Nana IA: ${err?.message || err}. Puedes completar los campos manualmente.`);
    } finally {
      setReadingPdf(false);
      setScanningAi(false);
    }
  };

  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploadingFile(true);
    try {
      let uploadBlob = file;
      let mimeType = file.type || 'application/octet-stream';
      const isPdf = mimeType === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');

      if (!isPdf && mimeType.startsWith('image/')) {
        uploadBlob = await compressImage(file, 1500, 0.86);
        mimeType = 'image/jpeg';
      } else if (isPdf) {
        mimeType = 'application/pdf';
      }

      const ext = isPdf ? 'pdf' : 'jpg';
      const storagePath = `invoices/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;

      try {
        const { error: upErr } = await supabase.storage
          .from('supplier-invoices')
          .upload(storagePath, uploadBlob, { contentType: mimeType, upsert: true });
        if (upErr) throw upErr;
      } catch (storageErr) {
        alert('Error subiendo archivo a Storage: ' + (storageErr?.message || storageErr));
        return;
      }

      // Enviar siempre storagePath (JSON ligero < 300 bytes) para que la Edge Function
      // descargue el archivo directamente desde el bucket privado supplier-invoices.
      const cacheKey = `nana_ocr_${file.name}_${file.size}_${file.lastModified}`;
      setCurrentCacheKey(cacheKey);
      setDocSignedUrl('');
      setLocalFileData({ base64: null, storagePath, mimeType });

      setForm((prev) => ({
        ...prev,
        storage_path: storagePath,
        attachment_url: '',
        attachment_name: file.name,
      }));

      // Análisis automático universal con Nana IA (con caché de sesión 0 tokens)
      if (nanaAllowed) {
        await runHybridParse({
          base64: null,
          storagePath,
          mimeType,
          cacheKey,
          forceRefresh: false,
        });
      }
    } catch (err) {
      alert('Error subiendo archivo: ' + (err.message || err));
    } finally {
      setUploadingFile(false);
    }
  };

  const handleNanaAutocomplete = async (forceRefresh = false) => {
    if (!nanaAllowed) return;
    const storagePath = form.storage_path || localFileData?.storagePath || null;
    const b64 = localFileData?.base64 || null;
    if (!b64 && !storagePath) return;
    await runHybridParse({
      base64: storagePath ? null : b64,
      storagePath,
      mimeType: localFileData?.mimeType || 'application/pdf',
      cacheKey: currentCacheKey,
      forceRefresh,
    });
  };

  const handleToggleDocViewer = async () => {
    const next = !showDocViewer;
    setShowDocViewer(next);
    if (next && !docSignedUrl) {
      if (form.storage_path) {
        const { data } = await supabase.storage
          .from('supplier-invoices')
          .createSignedUrl(form.storage_path, 3600);
        if (data?.signedUrl) setDocSignedUrl(data.signedUrl);
      } else if (form.attachment_url) {
        setDocSignedUrl(form.attachment_url);
      }
    }
  };

  const handleQuickCreateProvider = async () => {
    if (!suggestedNewProvider?.name) return;
    try {
      const { data, error } = await supabase
        .from('providers')
        .insert([{
          name: suggestedNewProvider.name,
          legal_name: suggestedNewProvider.legal_name || suggestedNewProvider.name,
          tax_id: suggestedNewProvider.tax_id || null,
        }])
        .select('id, name, tax_id')
        .single();
      if (error) throw error;
      setForm((prev) => ({
        ...prev,
        supplier_id: data.id,
        supplier_name: data.name,
        supplier_tax_id: data.tax_id || prev.supplier_tax_id,
      }));
      setSuggestedNewProvider(null);
      setSummaryToast(`Proveedor "${data.name}" creado correctamente`);
      setTimeout(() => setSummaryToast(''), 3500);
    } catch (err) {
      alert('No se pudo crear el proveedor: ' + (err?.message || err));
    }
  };

  const openAttachment = async (inv) => {
    try {
      if (inv.storage_path) {
        const { data, error } = await supabase.storage
          .from('supplier-invoices')
          .createSignedUrl(inv.storage_path, 3600);
        if (!error && data?.signedUrl) {
          window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
          return;
        }
      }
      if (inv.attachment_url) {
        window.open(inv.attachment_url, '_blank', 'noopener,noreferrer');
      }
    } catch (err) {
      alert('No se pudo abrir el archivo: ' + (err?.message || err));
    }
  };

  const handleSave = async (e) => {
    e.preventDefault();
    const provObj = providers.find((p) => p.id === form.supplier_id);
    const resolvedName = (provObj?.name || form.supplier_name || '').trim();
    if (!resolvedName || !form.invoice_number.trim()) {
      alert('Indica proveedor y número de documento.');
      return;
    }

    setSaving(true);
    try {
      // Cálculo automático de vencimiento según plazo del proveedor (evitar marcar como vencida el mismo día)
      let resolvedDueDate = form.due_date || null;
      if (!resolvedDueDate && form.status !== 'pagada') {
        const termsDays = Number(provObj?.payment_terms_days || 0);
        if (termsDays > 0 && (form.issue_date || todayIso)) {
          resolvedDueDate = addDaysIso(form.issue_date || todayIso, termsDays);
        }
      }

      const invoicePayload = {
        id: form.id || null,
        document_type: form.document_type,
        supplier_id: form.supplier_id || null,
        supplier_name: resolvedName,
        supplier_tax_id: form.supplier_tax_id || provObj?.tax_id || null,
        invoice_number: form.invoice_number.trim(),
        issue_date: form.issue_date || todayIso,
        due_date: resolvedDueDate,
        base_amount: parseFloat(form.base_amount) || 0,
        vat_rate: parseFloat(form.vat_rate) || 0,
        vat_amount: parseFloat(form.vat_amount) || 0,
        total_amount: parseFloat(form.total_amount) || 0,
        status: form.status,
        payment_method: form.payment_method,
        attachment_url: form.attachment_url || null,
        attachment_name: form.attachment_name || null,
        storage_path: form.storage_path || null,
        prices_include_vat: Boolean(form.prices_include_vat),
        tax_breakdown: Array.isArray(form.tax_breakdown) ? form.tax_breakdown : [],
        parsed_by_nana: Boolean(form.parsed_by_nana),
        pdf_totals_balanced:
          form.pdf_totals_balanced === null || form.pdf_totals_balanced === undefined
            ? null
            : Boolean(form.pdf_totals_balanced),
        notes: form.notes || null,
      };

      const linesPayload = invoiceItems.map((it) => ({
        description: it.description,
        new_name: it.classification === 'ingredient_new' ? (it.new_name || cleanIngredientName(it.description)) : null,
        quantity: Number(it.quantity || 1),
        unit_price_gross: it.unit_price_gross ?? null,
        line_total_gross: it.line_total_gross ?? null,
        vat_rate: Number(it.vat_rate ?? 21),
        unit_price_net: Number(it.unit_price_net || 0),
        line_total_net: Number(it.line_total_net || 0),
        classification: it.classification || 'general_expense',
        ingredient_id: it.ingredient_id || null,
        supplier_code: it.supplier_code || null,
        ean: it.ean || null,
        discount_percent: Number(it.discount_percent || 0),
        unit_label: it.unit_label || 'ud',
        conversion_factor: Number(it.conversion_factor || 1),
        match_source: it.match_source || 'manual',
        confidence: it.confidence ?? null,
        new_category_id: it.new_category_id || null,
        new_unit: it.new_unit || 'UD',
        new_waste: Number(it.new_waste || 0),
      }));

      let savedId = form.id;
      let summaryMsg = 'Documento guardado correctamente';

      if (nanaAllowed && activeStaff?.id) {
        const { data: rpcData, error: rpcErr } = await supabase.rpc('confirm_supplier_invoice', {
          p_staff_id: activeStaff.id,
          p_invoice: invoicePayload,
          p_lines: linesPayload,
        });
        if (rpcErr) throw rpcErr;
        savedId = rpcData?.invoice_id || savedId;
        if (linesPayload.length > 0) {
          summaryMsg = `Confirmado · Actualizados: ${rpcData?.updated_count || 0} · Nuevos: ${rpcData?.created_count || 0} · Gastos: ${rpcData?.expense_count || 0}`;
        }
      } else {
        throw new Error('Acceso restringido: solo Administrador o Jefe de Cocina pueden confirmar facturas.');
      }

      if (consolidatingIds.length > 0 && savedId) {
        await supabase
          .from('supplier_invoices')
          .update({ parent_invoice_id: savedId })
          .in('id', consolidatingIds);
        setSelectedDeliveryIds(new Set());
        setConsolidatingIds([]);
      }

      setDetectedTemplateBadge('');
      setInvoiceItems([]);
      setIsDuplicateWarning(false);
      setMathDiffInfo(null);
      setSuggestedNewProvider(null);
      setModalOpen(false);
      setSummaryToast(summaryMsg);
      setTimeout(() => setSummaryToast(''), 4500);
      Promise.resolve(supabase.rpc('trigger_manual_sheets_sync', { p_mode: 'drain' })).catch(() => {});
      await fetchInvoices();

      // Archivado automático en Google Drive en segundo plano (no bloqueante)
      if (invoicePayload.storage_path && savedId && activeStaff?.id) {
        const archiveMeta = {
          staffId: activeStaff.id,
          invoiceId: savedId,
          storagePath: invoicePayload.storage_path,
          providerName: invoicePayload.supplier_name,
          issueDate: invoicePayload.issue_date,
          invoiceNumber: invoicePayload.invoice_number,
          documentType: invoicePayload.document_type,
        };
        archiveInvoiceToDrive(archiveMeta).then((driveRes) => {
          if (driveRes?.ok) {
            const folderLabel =
              driveRes.folder_path ||
              `${String(archiveMeta.issueDate || '').slice(0, 4) || new Date().getFullYear()}/${archiveMeta.providerName}`;
            setSummaryToast(`${summaryMsg} · Archivada en Drive (${folderLabel})`);
            setTimeout(() => setSummaryToast(''), 6000);
            fetchInvoices();
          } else if (driveRes?.warning) {
            setSummaryToast(`${summaryMsg} · Aviso Drive: ${driveRes.warning}`);
            setTimeout(() => setSummaryToast(''), 8500);
          }
        });
      }
    } catch (err) {
      alert('Error guardando documento: ' + (err.message || err));
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePaid = async (inv) => {
    const next = inv.status === 'pagada' ? 'pendiente' : 'pagada';
    await supabase.from('supplier_invoices').update({ status: next, updated_at: new Date().toISOString() }).eq('id', inv.id);
    fetchInvoices();
  };

  const handleDelete = async (inv) => {
    if (!window.confirm(`¿Eliminar ${inv.document_type} ${inv.invoice_number}?`)) return;
    await supabase.from('supplier_invoices').delete().eq('id', inv.id);
    fetchInvoices();
  };

  const toggleDeliveryCheck = (id) => {
    setSelectedDeliveryIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      {/* KPIs superiores */}
      {canViewPrices && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '12px' }}>
          <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '14px 16px' }}>
            <div style={{ fontSize: '0.76rem', color: '#64748b', fontWeight: 700 }}>
              {hasActiveFilters ? 'Facturado (Filtrado)' : `Facturado (${currentMonthLabel})`}
            </div>
            <div style={{ fontSize: '1.3rem', fontWeight: 800, color: '#0f172a', marginTop: '4px' }}>
              {fmtEur(kpis.periodBase)} <span style={{ fontSize: '0.72rem', fontWeight: 600, color: '#64748b' }}>base</span>
            </div>
            <div style={{ fontSize: '0.74rem', color: '#475569', fontWeight: 600, marginTop: '2px' }}>
              Total c/IVA: {fmtEur(kpis.periodTotal)}
            </div>
          </div>
          <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '14px 16px' }}>
            <div style={{ fontSize: '0.76rem', color: '#64748b', fontWeight: 700 }}>{t('invoices.kpiPending')}</div>
            <div style={{ fontSize: '1.3rem', fontWeight: 800, color: '#b45309', marginTop: '4px' }}>{fmtEur(kpis.pendingTotal)}</div>
          </div>
          <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '14px 16px' }}>
            <div style={{ fontSize: '0.76rem', color: '#64748b', fontWeight: 700 }}>{t('invoices.kpiOverdue')}</div>
            <div style={{ fontSize: '1.3rem', fontWeight: 800, color: '#b91c1c', marginTop: '4px' }}>{fmtEur(kpis.overdueTotal)}</div>
          </div>
          <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '14px 16px' }}>
            <div style={{ fontSize: '0.76rem', color: '#64748b', fontWeight: 700 }}>{t('invoices.kpiUnbilled')}</div>
            <div style={{ fontSize: '1.3rem', fontWeight: 800, color: '#0369a1', marginTop: '4px' }}>{kpis.unbilledDeliveries}</div>
          </div>
        </div>
      )}

      {/* Barra de filtros y acciones */}
      <div
        style={{
          background: '#ffffff',
          border: '1px solid #e2e8f0',
          borderRadius: '16px',
          padding: '14px 16px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '10px',
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
          <select value={filterProvider} onChange={(e) => setFilterProvider(e.target.value)} style={{ padding: '7px 10px', borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '0.83rem' }}>
            <option value="ALL">{t('purchases.allProviders')}</option>
            {providers.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>

          <select value={filterType} onChange={(e) => setFilterType(e.target.value)} style={{ padding: '7px 10px', borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '0.83rem' }}>
            <option value="ALL">{t('invoices.allTypes')}</option>
            <option value="factura">{t('invoices.typeInvoice')}</option>
            <option value="albaran">{t('invoices.typeDelivery')}</option>
          </select>

          <select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)} style={{ padding: '7px 10px', borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '0.83rem' }}>
            <option value="ALL">{t('invoices.allStatuses')}</option>
            <option value="pendiente">{t('invoices.statusPending')}</option>
            <option value="pagada">{t('invoices.statusPaid')}</option>
            <option value="vencida">{t('invoices.statusOverdue')}</option>
          </select>

          <input
            type="month"
            value={filterMonth}
            onChange={(e) => setFilterMonth(e.target.value)}
            style={{ padding: '6px 10px', borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '0.83rem' }}
          />
        </div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
          {/* Conmutador Listado | Calendario */}
          <div
            role="tablist"
            style={{
              display: 'inline-flex',
              padding: '3px',
              borderRadius: '10px',
              background: '#f1f5f9',
              border: '1px solid #e2e8f0',
              gap: '2px',
            }}
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'list'}
              onClick={() => setViewMode('list')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '6px 11px',
                borderRadius: '7px',
                border: 'none',
                background: viewMode === 'list' ? '#0f172a' : 'transparent',
                color: viewMode === 'list' ? '#ffffff' : '#475569',
                fontWeight: 700,
                fontSize: '0.8rem',
                cursor: 'pointer',
              }}
            >
              <ListIcon size={14} />
              <span>Listado</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'calendar'}
              onClick={() => setViewMode('calendar')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '6px 11px',
                borderRadius: '7px',
                border: 'none',
                background: viewMode === 'calendar' ? '#0f172a' : 'transparent',
                color: viewMode === 'calendar' ? '#ffffff' : '#475569',
                fontWeight: 700,
                fontSize: '0.8rem',
                cursor: 'pointer',
              }}
            >
              <CalendarIcon size={14} />
              <span>Calendario</span>
            </button>
          </div>

          {selectedDeliveryIds.size > 0 && (
            <button
              type="button"
              disabled={!canConsolidate}
              onClick={handleConsolidateDeliveries}
              title={!canConsolidate ? 'Selecciona albaranes del mismo proveedor' : ''}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '9px 14px',
                borderRadius: '10px',
                border: 'none',
                background: canConsolidate ? '#0369a1' : '#94a3b8',
                color: '#fff',
                fontWeight: 800,
                fontSize: '0.82rem',
                cursor: canConsolidate ? 'pointer' : 'not-allowed',
              }}
            >
              <Layers size={15} />
              <span>{t('invoices.consolidateBtn')} ({selectedDeliveryIds.size})</span>
            </button>
          )}

          <button
            type="button"
            onClick={openNewModal}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '9px 16px',
              borderRadius: '10px',
              border: 'none',
              background: '#0f172a',
              color: '#fff',
              fontWeight: 800,
              fontSize: '0.84rem',
              cursor: 'pointer',
            }}
          >
            <Plus size={16} />
            <span>{t('invoices.newBtn')}</span>
          </button>
        </div>
      </div>

      {viewMode === 'calendar' ? (
        <InvoiceCalendarView invoices={invoices} providers={providers} />
      ) : (
      /* Tabla de Facturas y Albaranes */
      <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '16px', overflow: 'hidden' }}>
        {loading ? (
          <div style={{ padding: '32px', textAlign: 'center', color: '#64748b' }}>Cargando facturas y albaranes...</div>
        ) : filtered.length === 0 ? (
          <div style={{ padding: '36px', textAlign: 'center', color: '#64748b', fontSize: '0.9rem' }}>
            {t('invoices.emptyState')}
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.84rem' }}>
              <thead>
                <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0', textAlign: 'left', color: '#475569' }}>
                  <th style={{ padding: '11px 12px' }}>{t('invoices.colDate')}</th>
                  <th style={{ padding: '11px 12px' }}>{t('invoices.colType')}</th>
                  <th style={{ padding: '11px 12px' }}>{t('invoices.colProvider')}</th>
                  <th style={{ padding: '11px 12px' }}>{t('invoices.colNumber')}</th>
                  {canViewPrices && <th style={{ padding: '11px 12px' }}>{t('invoices.colBase')}</th>}
                  {canViewPrices && <th style={{ padding: '11px 12px' }}>{t('invoices.colVat')}</th>}
                  {canViewPrices && <th style={{ padding: '11px 12px' }}>{t('invoices.colTotal')}</th>}
                  <th style={{ padding: '11px 12px' }}>{t('invoices.colDue')}</th>
                  <th style={{ padding: '11px 12px' }}>{t('invoices.colStatus')}</th>
                  <th style={{ padding: '11px 12px' }}>{t('invoices.colAttachment')}</th>
                  <th style={{ padding: '11px 12px', textAlign: 'right' }}>{t('invoices.colActions')}</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((inv) => {
                  const isDelivery = inv.document_type === 'albaran';
                  const canCheck = isDelivery && !inv.parent_invoice_id;
                  const effectiveStatus =
                    inv.status === 'pendiente' && inv.due_date && inv.due_date < todayIso ? 'vencida' : inv.status;
                  const breakdown = Array.isArray(inv.tax_breakdown) ? inv.tax_breakdown : [];
                  const distinctRates = Array.from(new Set(breakdown.map((b) => Number(b.rate))));
                  const isMixedVat = distinctRates.length > 1;
                  const vatTooltip = isMixedVat
                    ? breakdown.map((b) => `IVA ${b.rate}%: ${fmtEur(b.vat)}`).join(' · ')
                    : undefined;
                  const isExpanded = expandedInvoiceId === inv.id;
                  const expandedLines = expandedItemsById[inv.id] || [];
                  const colSpan = canViewPrices ? 11 : 8;

                  const statusColors =
                    effectiveStatus === 'pagada'
                      ? { bg: '#ecfdf5', color: '#047857', border: '#a7f3d0', label: t('invoices.statusPaid') }
                      : effectiveStatus === 'vencida'
                      ? { bg: '#fef2f2', color: '#b91c1c', border: '#fecaca', label: t('invoices.statusOverdue') }
                      : { bg: '#fffbeb', color: '#b45309', border: '#fde68a', label: t('invoices.statusPending') };

                  return (
                    <React.Fragment key={inv.id}>
                    <tr
                      onClick={() => handleToggleExpandInvoice(inv.id)}
                      style={{
                        borderBottom: isExpanded ? 'none' : '1px solid #f1f5f9',
                        cursor: 'pointer',
                        background: isExpanded ? '#f8fafc' : '#fff',
                      }}
                    >
                      <td style={{ padding: '11px 12px', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                          {canCheck && (
                            <input
                              type="checkbox"
                              checked={selectedDeliveryIds.has(inv.id)}
                              onClick={(e) => e.stopPropagation()}
                              onChange={() => toggleDeliveryCheck(inv.id)}
                            />
                          )}
                          <span>{inv.issue_date}</span>
                        </div>
                      </td>
                      <td style={{ padding: '11px 12px' }}>
                        <span
                          style={{
                            padding: '3px 9px',
                            borderRadius: '999px',
                            fontSize: '0.74rem',
                            fontWeight: 800,
                            background: isDelivery ? '#eff6ff' : '#f1f5f9',
                            color: isDelivery ? '#1d4ed8' : '#0f172a',
                          }}
                        >
                          {isDelivery ? t('invoices.typeDelivery') : t('invoices.typeInvoice')}
                        </span>
                        {inv.parent_invoice_id && (
                          <div style={{ fontSize: '0.7rem', color: '#64748b', marginTop: '2px' }}>Agrupado</div>
                        )}
                      </td>
                      <td style={{ padding: '11px 12px', fontWeight: 700, color: '#0f172a' }}>
                        {(() => {
                          const provMatch = (providers || []).find(
                            (p) =>
                              (inv.supplier_id && p.id === inv.supplier_id) ||
                              (inv.supplier_name && p.name?.toLowerCase() === inv.supplier_name.toLowerCase())
                          );
                          return (
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                              {provMatch?.logo_url && (
                                <img
                                  src={provMatch.logo_url}
                                  alt={inv.supplier_name}
                                  style={{
                                    width: '26px',
                                    height: '26px',
                                    background: '#ffffff',
                                    border: '1px solid #e2e8f0',
                                    borderRadius: '6px',
                                    padding: '2px',
                                    objectFit: 'contain',
                                    flexShrink: 0,
                                  }}
                                />
                              )}
                              <span>{inv.supplier_name}</span>
                            </div>
                          );
                        })()}
                      </td>
                      <td style={{ padding: '11px 12px', fontFamily: 'monospace' }}>{inv.invoice_number}</td>
                      {canViewPrices && <td style={{ padding: '11px 12px' }}>{fmtEur(inv.base_amount)}</td>}
                      {canViewPrices && (
                        <td style={{ padding: '11px 12px', color: '#64748b' }} title={vatTooltip}>
                          {fmtEur(inv.vat_amount)} {isMixedVat ? '(Mixto)' : `(${inv.vat_rate}%)`}
                        </td>
                      )}
                      {canViewPrices && <td style={{ padding: '11px 12px', fontWeight: 800 }}>{fmtEur(inv.total_amount)}</td>}
                      <td style={{ padding: '11px 12px', whiteSpace: 'nowrap', color: '#64748b' }}>{inv.due_date || '—'}</td>
                      <td style={{ padding: '11px 12px' }}>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleTogglePaid(inv);
                          }}
                          style={{
                            padding: '4px 10px',
                            borderRadius: '999px',
                            border: `1px solid ${statusColors.border}`,
                            background: statusColors.bg,
                            color: statusColors.color,
                            fontSize: '0.75rem',
                            fontWeight: 800,
                            cursor: 'pointer',
                          }}
                        >
                          {statusColors.label}
                        </button>
                      </td>
                      <td style={{ padding: '11px 12px', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                          {inv.storage_path || inv.attachment_url ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openAttachment(inv);
                              }}
                              style={{ background: 'none', border: 'none', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px', color: '#0284c7', fontWeight: 700, padding: 0 }}
                              title="Ver PDF / Foto original"
                            >
                              <FileText size={15} />
                              <ExternalLink size={12} />
                            </button>
                          ) : (
                            !inv.drive_web_view_link && <span style={{ color: '#cbd5e1' }}>—</span>
                          )}
                          {inv.drive_web_view_link && (
                            <a
                              href={inv.drive_web_view_link}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              title="Abrir archivo archivado en Google Drive"
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '3px',
                                padding: '2px 7px',
                                borderRadius: '999px',
                                background: '#eff6ff',
                                border: '1px solid #bfdbfe',
                                color: '#1d4ed8',
                                fontSize: '0.7rem',
                                fontWeight: 700,
                                textDecoration: 'none',
                              }}
                            >
                              <span>Drive</span>
                              <ExternalLink size={10} />
                            </a>
                          )}
                        </div>
                      </td>
                      <td style={{ padding: '11px 12px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleToggleExpandInvoice(inv.id);
                          }}
                          style={{ background: 'none', border: 'none', color: isExpanded ? '#0284c7' : '#475569', cursor: 'pointer', padding: '4px 6px' }}
                          title={isExpanded ? 'Ocultar líneas' : 'Ver productos de la factura'}
                        >
                          {isExpanded ? <EyeOff size={15} /> : <Eye size={15} />}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openEditModal(inv);
                          }}
                          style={{ background: 'none', border: 'none', color: '#475569', cursor: 'pointer', padding: '4px 6px' }}
                          title="Editar"
                        >
                          <Edit3 size={15} />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDelete(inv);
                          }}
                          style={{ background: 'none', border: 'none', color: '#dc2626', cursor: 'pointer', padding: '4px 6px' }}
                          title="Eliminar"
                        >
                          <Trash2 size={15} />
                        </button>
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                        <td colSpan={colSpan} style={{ padding: '8px 18px 14px' }}>
                          {loadingExpandedId === inv.id ? (
                            <div style={{ fontSize: '0.78rem', color: '#64748b', padding: '6px 0' }}>Cargando líneas de la factura...</div>
                          ) : expandedLines.length === 0 ? (
                            <div style={{ fontSize: '0.78rem', color: '#64748b', padding: '6px 0' }}>No hay líneas detalladas registradas para este documento.</div>
                          ) : (
                            <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '10px', overflowX: 'auto' }}>
                              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.76rem' }}>
                                <thead>
                                  <tr style={{ background: '#f1f5f9', textAlign: 'left', color: '#475569' }}>
                                    <th style={{ padding: '6px 10px' }}>Descripción</th>
                                    <th style={{ padding: '6px 10px' }}>Insumo vinculado</th>
                                    <th style={{ padding: '6px 10px' }}>Cant.</th>
                                    <th style={{ padding: '6px 10px' }}>Envase</th>
                                    <th style={{ padding: '6px 10px' }}>Neto u.</th>
                                    <th style={{ padding: '6px 10px' }}>Stock sumado</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {expandedLines.map((ln) => {
                                    const ing = Array.isArray(ln.ingredient) ? ln.ingredient[0] : ln.ingredient;
                                    const isW = ing?.calculation_type === 'peso';
                                    const cf = Number(ln.conversion_factor || 1);
                                    const delta = Number(ln.quantity || 0) * cf;
                                    return (
                                      <tr key={ln.id} style={{ borderTop: '1px solid #f1f5f9' }}>
                                        <td style={{ padding: '6px 10px', fontWeight: 600 }}>{ln.description}</td>
                                        <td style={{ padding: '6px 10px', color: '#334155' }}>
                                          {ing?.name
                                            ? `${ing.name} (${isW ? 'Gr' : 'Ud'})`
                                            : ln.classification === 'general_expense'
                                            ? 'Gasto general'
                                            : '—'}
                                        </td>
                                        <td style={{ padding: '6px 10px' }}>{ln.quantity}</td>
                                        <td style={{ padding: '6px 10px', color: '#64748b' }}>{formatPackLabel(cf, isW)}</td>
                                        <td style={{ padding: '6px 10px', fontWeight: 700 }}>{fmtEur(ln.unit_price_net)}</td>
                                        <td style={{ padding: '6px 10px', color: ln.classification === 'general_expense' ? '#94a3b8' : '#0369a1', fontWeight: 700 }}>
                                          {ln.classification === 'general_expense'
                                            ? 'No va a stock'
                                            : `+${delta.toLocaleString('es-ES', { maximumFractionDigits: 2 })} ${isW ? 'g' : 'ud'}`}
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                    </React.Fragment>
                  );
                })}
              </tbody>
              {canViewPrices && (
                <tfoot>
                  <tr style={{ background: '#f8fafc', borderTop: '2px solid #cbd5e1', fontWeight: 800, fontSize: '0.84rem', color: '#0f172a' }}>
                    <td colSpan={4} style={{ padding: '11px 12px', textAlign: 'right' }}>
                      Total del listado visible ({filtered.length} doc.):
                    </td>
                    <td style={{ padding: '11px 12px' }}>{fmtEur(visibleTotals.base)}</td>
                    <td style={{ padding: '11px 12px', color: '#475569' }}>{fmtEur(visibleTotals.vat)}</td>
                    <td style={{ padding: '11px 12px' }}>{fmtEur(visibleTotals.total)}</td>
                    <td colSpan={4}></td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
      </div>
      )}

      {/* Modal Nueva / Editar Factura o Albarán */}
      {modalOpen && createPortal(
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 10200,
            background: 'rgba(15, 23, 42, 0.72)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
          onClick={() => setModalOpen(false)}
        >
          <div
            style={{
              background: '#ffffff',
              borderRadius: '20px',
              width: 'min(1180px, 96vw)',
              maxWidth: '1180px',
              maxHeight: '93vh',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              boxShadow: '0 24px 60px rgba(0,0,0,0.35)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ padding: '12px 18px', background: '#0f172a', color: '#fff', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontWeight: 800, fontSize: '0.96rem' }}>
                {form.id ? t('invoices.editTitle') : t('invoices.newTitle')}
              </span>
              <button type="button" onClick={() => setModalOpen(false)} style={{ background: 'rgba(255,255,255,0.1)', border: 'none', color: '#fff', width: '30px', height: '30px', borderRadius: '8px', cursor: 'pointer' }}>
                <X size={17} />
              </button>
            </div>

            <form onSubmit={handleSave} style={{ padding: '14px 18px', overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: '11px' }}>
              {/* ── ZONA SUPERIOR COMPACTA · Fila 1: Tipo + Archivo + IA + Visor + Estado ── */}
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '8px', padding: '8px 10px', borderRadius: '12px', background: '#f8fafc', border: '1px solid #e2e8f0' }}>
                <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
                  <div style={{ display: 'inline-flex', borderRadius: '9px', overflow: 'hidden', border: '1px solid #cbd5e1' }}>
                    {['factura', 'albaran'].map((dt) => (
                      <button
                        key={dt}
                        type="button"
                        onClick={() => setForm((p) => ({ ...p, document_type: dt }))}
                        style={{
                          padding: '6px 11px',
                          border: 'none',
                          background: form.document_type === dt ? '#0f172a' : '#fff',
                          color: form.document_type === dt ? '#fff' : '#334155',
                          fontWeight: 800,
                          fontSize: '0.76rem',
                          cursor: 'pointer',
                        }}
                      >
                        {dt === 'factura' ? `🧾 ${t('invoices.typeInvoice')}` : `📄 ${t('invoices.typeDelivery')}`}
                      </button>
                    ))}
                  </div>

                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '6px 11px', borderRadius: '9px', background: '#fff', border: '1px solid #cbd5e1', fontWeight: 700, fontSize: '0.78rem', cursor: 'pointer', maxWidth: '240px' }}>
                    {uploadingFile || readingPdf ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {readingPdf ? 'Leyendo PDF...' : form.attachment_name || t('invoices.uploadAttachment')}
                    </span>
                    <input type="file" accept="application/pdf,image/*" style={{ display: 'none' }} onChange={handleFileUpload} />
                  </label>

                  {nanaAllowed && (
                    <>
                      <button
                        type="button"
                        disabled={(!localFileData?.base64 && !form.storage_path) || scanningAi}
                        onClick={() => handleNanaAutocomplete(false)}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '5px',
                          padding: '6px 11px',
                          borderRadius: '9px',
                          border: 'none',
                          background: localFileData?.base64 || form.storage_path ? '#0284c7' : '#cbd5e1',
                          color: '#fff',
                          fontWeight: 800,
                          fontSize: '0.76rem',
                          cursor: localFileData?.base64 || form.storage_path ? 'pointer' : 'not-allowed',
                        }}
                      >
                        {scanningAi ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
                        <span>Leer con IA</span>
                      </button>
                      {(docCacheHit || invoiceItems.length > 0) && form.storage_path && (
                        <button
                          type="button"
                          disabled={scanningAi}
                          onClick={() => handleNanaAutocomplete(true)}
                          title="Ignorar caché y re-leer con Nana IA"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            padding: '6px 9px',
                            borderRadius: '9px',
                            border: '1px solid #cbd5e1',
                            background: '#fff',
                            color: '#334155',
                            fontWeight: 700,
                            fontSize: '0.74rem',
                            cursor: 'pointer',
                          }}
                        >
                          <RotateCw size={12} />
                          <span>Re-leer</span>
                        </button>
                      )}
                    </>
                  )}

                  {(form.storage_path || form.attachment_url) && (
                    <button
                      type="button"
                      onClick={handleToggleDocViewer}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '5px',
                        padding: '6px 10px',
                        borderRadius: '9px',
                        border: '1px solid #cbd5e1',
                        background: showDocViewer ? '#0f172a' : '#fff',
                        color: showDocViewer ? '#fff' : '#0f172a',
                        fontWeight: 700,
                        fontSize: '0.75rem',
                        cursor: 'pointer',
                      }}
                    >
                      {showDocViewer ? <EyeOff size={13} /> : <Eye size={13} />}
                      <span>{showDocViewer ? 'Ocultar doc.' : 'Ver documento original'}</span>
                    </button>
                  )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                  {detectedTemplateBadge && (
                    <span style={{ fontSize: '0.73rem', fontWeight: 800, color: '#065f46', background: '#ecfdf5', border: '1px solid #a7f3d0', padding: '4px 9px', borderRadius: '999px' }}>
                      {detectedTemplateBadge}
                    </span>
                  )}
                  {mathDiffInfo && (
                    <span
                      style={{
                        padding: '4px 9px',
                        borderRadius: '999px',
                        fontSize: '0.72rem',
                        fontWeight: 800,
                        background: mathDiffInfo.ok ? '#dcfce7' : '#fef3c7',
                        color: mathDiffInfo.ok ? '#166534' : '#92400e',
                      }}
                    >
                      {mathDiffInfo.ok ? '🟢 Cuadre OK' : `🟡 Dif. ${mathDiffInfo.diff.toFixed(2)} €`}
                    </span>
                  )}
                </div>
              </div>

              {pdfNotice && !detectedTemplateBadge && (
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', padding: '8px 12px', borderRadius: '10px', background: '#fffbeb', border: '1px solid #fde68a', color: '#92400e', fontSize: '0.78rem', fontWeight: 600 }}>
                  <AlertCircle size={14} style={{ flexShrink: 0, marginTop: '2px' }} />
                  <div style={{ flex: 1 }}>{pdfNotice}</div>
                </div>
              )}

              {isDuplicateWarning && (
                <div style={{ padding: '8px 12px', borderRadius: '10px', background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', fontSize: '0.78rem', fontWeight: 800 }}>
                  ⚠️ Posible factura duplicada: ya existe este número de documento para el proveedor seleccionado.
                </div>
              )}

              {/* ── ZONA SUPERIOR COMPACTA · Fila 2: Cabecera fiscal horizontal ── */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '8px', padding: '10px 12px', borderRadius: '12px', background: '#fff', border: '1px solid #e2e8f0' }}>
                <div style={{ gridColumn: 'span 2', minWidth: '210px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '3px' }}>
                    <label style={{ fontSize: '0.71rem', fontWeight: 700, color: '#475569' }}>{t('invoices.colProvider')}</label>
                    {suggestedNewProvider && !form.supplier_id && (
                      <button
                        type="button"
                        onClick={handleQuickCreateProvider}
                        style={{ padding: '2px 8px', borderRadius: '6px', border: 'none', background: '#0f172a', color: '#fff', fontWeight: 700, fontSize: '0.67rem', cursor: 'pointer' }}
                      >
                        + Alta rápida &quot;{suggestedNewProvider.name}&quot;
                      </button>
                    )}
                  </div>
                  <select
                    value={form.supplier_id}
                    onChange={(e) => {
                      const p = providers.find((x) => x.id === e.target.value);
                      setForm((prev) => {
                        const mappedMethod = mapProviderPaymentMethod(p?.payment_method);
                        const computedDue =
                          p && p.payment_terms_days !== null && p.payment_terms_days !== undefined && prev.issue_date
                            ? addDaysIso(prev.issue_date, p.payment_terms_days)
                            : '';
                        return {
                          ...prev,
                          supplier_id: e.target.value,
                          supplier_name: p?.name || prev.supplier_name,
                          payment_method: mappedMethod || prev.payment_method,
                          due_date: computedDue || prev.due_date,
                        };
                      });
                    }}
                    style={{ width: '100%', padding: '6px 8px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.78rem' }}
                  >
                    <option value="">— Seleccionar proveedor —</option>
                    {providers.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.71rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>{t('invoices.colNumber')} *</label>
                  <input
                    type="text"
                    required
                    value={form.invoice_number}
                    onChange={(e) => setForm((p) => ({ ...p, invoice_number: e.target.value }))}
                    placeholder="FAC-2026-0041"
                    style={{ width: '100%', padding: '6px 8px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.78rem' }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.71rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>{t('invoices.colDate')}</label>
                  <input
                    type="date"
                    required
                    value={form.issue_date}
                    onChange={(e) => setForm((p) => ({ ...p, issue_date: e.target.value }))}
                    style={{ width: '100%', padding: '6px 8px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.78rem' }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.71rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>{t('invoices.colStatus')}</label>
                  <select
                    value={form.status}
                    onChange={(e) => setForm((p) => ({ ...p, status: e.target.value }))}
                    style={{ width: '100%', padding: '6px 8px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.78rem' }}
                  >
                    <option value="pendiente">{t('invoices.statusPending')}</option>
                    <option value="pagada">{t('invoices.statusPaid')}</option>
                    <option value="vencida">{t('invoices.statusOverdue')}</option>
                  </select>
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.71rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>{t('invoices.paymentMethod')}</label>
                  <select
                    value={form.payment_method}
                    onChange={(e) => setForm((p) => ({ ...p, payment_method: e.target.value }))}
                    style={{ width: '100%', padding: '6px 8px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.78rem' }}
                  >
                    <option value="transferencia">Transferencia</option>
                    <option value="domiciliacion">Domiciliación</option>
                    <option value="tarjeta">Tarjeta de crédito</option>
                    <option value="efectivo">Efectivo</option>
                  </select>
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.71rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>Base (€)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={form.base_amount}
                    onChange={(e) => handleBaseOrRateChange(e.target.value, form.vat_rate)}
                    style={{ width: '100%', padding: '6px 8px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.78rem', fontWeight: 700 }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.71rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>Cuota IVA (€)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={form.vat_amount}
                    onChange={(e) => {
                      const v = parseFloat(e.target.value) || 0;
                      const b = parseFloat(form.base_amount) || 0;
                      setForm((p) => ({ ...p, vat_amount: e.target.value, total_amount: (b + v).toFixed(2) }));
                    }}
                    style={{ width: '100%', padding: '6px 8px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.78rem' }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.71rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>Total (€)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={form.total_amount}
                    onChange={(e) => handleTotalChange(e.target.value)}
                    style={{ width: '100%', padding: '6px 8px', borderRadius: '8px', border: '1px solid #0f172a', fontSize: '0.78rem', fontWeight: 800 }}
                  />
                </div>
                {Array.isArray(form.tax_breakdown) && form.tax_breakdown.length > 0 && (
                  <div style={{ gridColumn: '1 / -1', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', paddingTop: '4px', borderTop: '1px dashed #e2e8f0', fontSize: '0.72rem', color: '#475569', fontWeight: 600 }}>
                    <span style={{ fontWeight: 800, color: '#0f172a' }}>Desglose Multi-IVA:</span>
                    {form.tax_breakdown.map((tb, i) => (
                      <span key={i} style={{ padding: '2px 8px', borderRadius: '999px', background: '#f1f5f9', color: '#334155' }}>
                        IVA {tb.rate}%: {fmtEur(tb.vat)} (base {fmtEur(tb.base)})
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* ── CUERPO PRINCIPAL (60% líneas / 40% visor documento si está activo) ── */}
              <div style={{ display: 'grid', gridTemplateColumns: showDocViewer ? 'minmax(0, 3fr) minmax(0, 2fr)' : '1fr', gap: '12px', alignItems: 'stretch' }}>
              {invoiceItems.length > 0 && (
                <div style={{ border: '1px solid #e2e8f0', borderRadius: '12px', overflow: 'hidden', flexShrink: 0, display: 'flex', flexDirection: 'column' }}>
                  <div style={{ padding: '8px 12px', background: '#f8fafc', borderBottom: '1px solid #e2e8f0', fontSize: '0.78rem', fontWeight: 800, color: '#0f172a', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '6px' }}>
                    <span>Validación semáforo de líneas ({invoiceItems.length} productos)</span>
                    <span style={{ fontSize: '0.68rem', color: '#64748b', fontWeight: 600 }}>
                      🟢 Memoria/EAN OK · 🟡 Revisar nuevo, Nana, gasto o +{priceSurgeThresholdPct}%
                    </span>
                  </div>
                  <div style={{ maxHeight: '52vh', overflowY: 'auto', overflowX: 'auto', paddingRight: '6px' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.76rem' }}>
                      <thead style={{ position: 'sticky', top: 0, zIndex: 2 }}>
                        <tr style={{ background: '#f8fafc', textAlign: 'left', color: '#475569', boxShadow: '0 1px 0 #e2e8f0' }}>
                          <th style={{ padding: '6px 5px', width: '24px' }}>●</th>
                          <th style={{ padding: '6px 7px', minWidth: '165px' }}>Producto / Origen</th>
                          <th style={{ padding: '6px 5px', width: '56px' }}>Cant.</th>
                          <th style={{ padding: '6px 5px', minWidth: '148px' }}>Envase</th>
                          <th style={{ padding: '6px 5px', width: '68px' }}>Neto u.</th>
                          <th style={{ padding: '6px 7px', minWidth: '250px' }}>Clasificación / Insumo</th>
                        </tr>
                      </thead>
                      <tbody>
                        {invoiceItems.map((it) => {
                          const hasSurge =
                            it.price_variation_pct !== null &&
                            it.price_variation_pct !== undefined &&
                            Number(it.price_variation_pct) >= priceSurgeThresholdPct;
                          const isGreen =
                            (it.match_source === 'mapping' || it.match_source === 'ean') &&
                            it.classification === 'ingredient_existing' &&
                            !hasSurge;
                          const selectedIng =
                            it.classification === 'ingredient_existing' && it.ingredient_id
                              ? ingredientsList.find((x) => x.id === it.ingredient_id)
                              : null;
                          const isWeightUnit =
                            it.classification === 'ingredient_existing'
                              ? selectedIng?.calculation_type === 'peso'
                              : it.classification === 'ingredient_new'
                              ? it.new_unit === 'KG'
                              : false;
                          const isInventariable =
                            it.classification === 'ingredient_existing' ||
                            it.classification === 'ingredient_new';
                          const packOptions = isWeightUnit ? WEIGHT_PACK_OPTIONS : UNIT_PACK_OPTIONS;
                          const currentCf = Math.max(0.0001, Number(it.conversion_factor ?? 1));
                          const isPresetValue = packOptions.some((o) => o.value === currentCf);
                          const showCustomInput = Boolean(it._customPack) || !isPresetValue;
                          const equivQty = Number(it.quantity || 0) * currentCf;
                          const unitPriceNet = Number(it.unit_price_net || 0);
                          const resultingCost = isWeightUnit
                            ? (unitPriceNet / currentCf) * 1000
                            : unitPriceNet / currentCf;
                          const prevCost = Number(selectedIng?.net_cost_per_unit || 0);
                          const slip = evaluateLineSlip(it, ingredientsList);
                          const showMappingLocked =
                            it.match_source === 'mapping' && !it._editingPack && !slip.isSlip;
                          return (
                          <tr
                            key={it._key}
                            style={{
                              borderTop: '1px solid #f1f5f9',
                              background:
                                slip.isSlip && !it._confirmExtremePrice
                                  ? '#fef2f2'
                                  : isGreen
                                  ? '#f0fdf4'
                                  : '#fffbeb',
                            }}
                          >
                            <td style={{ padding: '8px 6px', textAlign: 'center', fontSize: '0.85rem', verticalAlign: 'top' }}>
                              {slip.isSlip && !it._confirmExtremePrice ? '🔴' : isGreen ? '🟢' : '🟡'}
                            </td>
                            <td style={{ padding: '8px 8px', fontWeight: 700, verticalAlign: 'top' }}>
                              <div>{it.description}</div>
                              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '2px', fontSize: '0.68rem', fontWeight: 600, color: '#64748b' }}>
                                <span>
                                  {it.match_source === 'mapping'
                                    ? 'Memoria'
                                    : it.match_source === 'ean'
                                      ? 'EAN'
                                      : it.match_source === 'nana'
                                        ? 'Nana IA'
                                        : 'Manual'}
                                </span>
                                {hasSurge && (
                                  <span style={{ color: '#b91c1c', fontWeight: 800 }}>
                                    ▲ +{Number(it.price_variation_pct).toFixed(1).replace('.', ',')}%
                                  </span>
                                )}
                              </div>
                              {isInventariable && (
                                <div style={{ marginTop: '5px', fontSize: '0.69rem', fontWeight: 700, color: '#0369a1', lineHeight: 1.3 }}>
                                  {isWeightUnit ? (
                                    <>
                                      Entran +{equivQty.toLocaleString('es-ES', { maximumFractionDigits: 2 })} g en stock · Nuevo coste:{' '}
                                      {resultingCost.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €/kg
                                      {prevCost > 0
                                        ? ` (antes ${prevCost.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €/kg)`
                                        : ''}
                                    </>
                                  ) : (
                                    <>
                                      Entran +{equivQty.toLocaleString('es-ES', { maximumFractionDigits: 2 })} ud en stock · Nuevo coste:{' '}
                                      {resultingCost.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €/ud
                                      {prevCost > 0
                                        ? ` (antes ${prevCost.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €/ud)`
                                        : ''}
                                    </>
                                  )}
                                </div>
                              )}
                              {slip.isSlip && (
                                <div
                                  style={{
                                    marginTop: '6px',
                                    padding: '6px 8px',
                                    borderRadius: '8px',
                                    background: it._confirmExtremePrice ? '#fef3c7' : '#fee2e2',
                                    border: `1px solid ${it._confirmExtremePrice ? '#fde68a' : '#fca5a5'}`,
                                    color: it._confirmExtremePrice ? '#92400e' : '#991b1b',
                                    fontSize: '0.69rem',
                                    fontWeight: 700,
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: '5px',
                                  }}
                                >
                                  <span>
                                    ⚠️ El coste resultante ({slip.newCost.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {slip.unitSuffix}) es muy distinto al habitual ({slip.prevCost.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {slip.unitSuffix}). Revisa el envase.
                                  </span>
                                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
                                    {slip.isWeight && slip.isTooHigh && currentCf < 1000 && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setInvoiceItems((prev) =>
                                            prev.map((row) =>
                                              row._key === it._key
                                                ? { ...row, conversion_factor: 1000, _customPack: false, _confirmExtremePrice: false }
                                                : row
                                            )
                                          )
                                        }
                                        style={{ padding: '3px 8px', borderRadius: '6px', border: 'none', background: '#0f172a', color: '#fff', fontSize: '0.67rem', fontWeight: 800, cursor: 'pointer' }}
                                      >
                                        Cambiar envase a 1 kg (1.000 g)
                                      </button>
                                    )}
                                    {!slip.isWeight && slip.isTooLow && currentCf > 1 && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setInvoiceItems((prev) =>
                                            prev.map((row) =>
                                              row._key === it._key
                                                ? { ...row, conversion_factor: 1, _customPack: false, _confirmExtremePrice: false }
                                                : row
                                            )
                                          )
                                        }
                                        style={{ padding: '3px 8px', borderRadius: '6px', border: 'none', background: '#0f172a', color: '#fff', fontSize: '0.67rem', fontWeight: 800, cursor: 'pointer' }}
                                      >
                                        Cambiar a 1 ud (suelto)
                                      </button>
                                    )}
                                    {slip.isWeight && slip.isTooLow && currentCf > 1 && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setInvoiceItems((prev) =>
                                            prev.map((row) =>
                                              row._key === it._key
                                                ? { ...row, conversion_factor: 1, _customPack: false, _confirmExtremePrice: false }
                                                : row
                                            )
                                          )
                                        }
                                        style={{ padding: '3px 8px', borderRadius: '6px', border: 'none', background: '#0f172a', color: '#fff', fontSize: '0.67rem', fontWeight: 800, cursor: 'pointer' }}
                                      >
                                        Cambiar a 1 g (suelto)
                                      </button>
                                    )}
                                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', cursor: 'pointer', fontSize: '0.67rem', fontWeight: 700 }}>
                                      <input
                                        type="checkbox"
                                        checked={Boolean(it._confirmExtremePrice)}
                                        onChange={(e) =>
                                          setInvoiceItems((prev) =>
                                            prev.map((row) =>
                                              row._key === it._key
                                                ? { ...row, _confirmExtremePrice: e.target.checked }
                                                : row
                                            )
                                          )
                                        }
                                      />
                                      Confirmo que este cambio de precio es real
                                    </label>
                                  </div>
                                </div>
                              )}
                            </td>
                            <td style={{ padding: '6px', verticalAlign: 'top' }}>
                              <input
                                type="number"
                                step="any"
                                value={it.quantity}
                                onChange={(e) => {
                                  const q = parseFloat(e.target.value) || 0;
                                  setInvoiceItems((prev) =>
                                    prev.map((row) =>
                                      row._key === it._key
                                        ? { ...row, quantity: q, line_total_net: Number((q * Number(row.unit_price_net || 0)).toFixed(2)) }
                                        : row
                                    )
                                  );
                                }}
                                style={{ width: '54px', padding: '5px 5px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '0.74rem' }}
                              />
                            </td>
                            <td style={{ padding: '6px', verticalAlign: 'top' }}>
                              {!isInventariable ? (
                                <span style={{ fontSize: '0.7rem', color: '#94a3b8' }}>—</span>
                              ) : showMappingLocked ? (
                                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '4px 8px', borderRadius: '999px', background: '#dcfce7', color: '#166534', fontSize: '0.72rem', fontWeight: 800 }}>
                                  <span>{formatPackLabel(currentCf, isWeightUnit)}</span>
                                  <button
                                    type="button"
                                    title="Cambiar envase"
                                    onClick={() =>
                                      setInvoiceItems((prev) =>
                                        prev.map((row) =>
                                          row._key === it._key ? { ...row, _editingPack: true } : row
                                        )
                                      )
                                    }
                                    style={{ background: 'transparent', border: 'none', padding: 0, cursor: 'pointer', fontSize: '0.72rem', lineHeight: 1 }}
                                  >
                                    ✏️
                                  </button>
                                </div>
                              ) : (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                  <select
                                    value={showCustomInput ? '__custom__' : String(currentCf)}
                                    onChange={(e) => {
                                      const v = e.target.value;
                                      if (v === '__custom__') {
                                        setInvoiceItems((prev) =>
                                          prev.map((row) =>
                                            row._key === it._key ? { ...row, _customPack: true } : row
                                          )
                                        );
                                      } else {
                                        setInvoiceItems((prev) =>
                                          prev.map((row) =>
                                            row._key === it._key
                                              ? { ...row, conversion_factor: Number(v), _customPack: false, _confirmExtremePrice: false }
                                              : row
                                          )
                                        );
                                      }
                                    }}
                                    style={{ width: '100%', padding: '5px 6px', borderRadius: '7px', border: '1px solid #cbd5e1', fontSize: '0.72rem', fontWeight: 600 }}
                                  >
                                    {packOptions.map((opt) => (
                                      <option key={opt.value} value={String(opt.value)}>
                                        {opt.label}
                                      </option>
                                    ))}
                                    <option value="__custom__">
                                      {isWeightUnit ? 'Otro peso (g)...' : 'Otras uds...'}
                                    </option>
                                  </select>
                                  {showCustomInput && (
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                      <input
                                        type="number"
                                        step="any"
                                        min="0.0001"
                                        value={it.conversion_factor ?? 1}
                                        onChange={(e) => {
                                          const cf = parseFloat(e.target.value) || 1;
                                          setInvoiceItems((prev) =>
                                            prev.map((row) =>
                                              row._key === it._key
                                                ? { ...row, conversion_factor: cf, _confirmExtremePrice: false }
                                                : row
                                            )
                                          );
                                        }}
                                        style={{ width: '74px', padding: '4px 6px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '0.72rem' }}
                                      />
                                      <span style={{ fontSize: '0.7rem', color: '#475569', fontWeight: 700 }}>
                                        {isWeightUnit ? 'g' : 'ud'}
                                      </span>
                                    </div>
                                  )}
                                </div>
                              )}
                            </td>
                            <td style={{ padding: '6px', verticalAlign: 'top' }}>
                              <input
                                type="number"
                                step="0.01"
                                value={it.unit_price_net}
                                onChange={(e) => {
                                  const up = parseFloat(e.target.value) || 0;
                                  setInvoiceItems((prev) =>
                                    prev.map((row) =>
                                      row._key === it._key
                                        ? { ...row, unit_price_net: up, line_total_net: Number((Number(row.quantity || 1) * up).toFixed(2)), _confirmExtremePrice: false }
                                        : row
                                    )
                                  );
                                }}
                                style={{ width: '68px', padding: '5px 5px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '0.74rem', fontWeight: 700 }}
                              />
                            </td>
                            <td style={{ padding: '8px 8px', minWidth: '250px', verticalAlign: 'top' }}>
                              <select
                                value={it.classification}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setInvoiceItems((prev) =>
                                    prev.map((row) =>
                                      row._key === it._key ? { ...row, classification: val, _confirmExtremePrice: false } : row
                                    )
                                  );
                                }}
                                style={{ width: '100%', padding: '5px 7px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.76rem' }}
                              >
                                <option value="ingredient_existing">Vincular a insumo existente</option>
                                <option value="ingredient_new">Dar de alta como insumo nuevo</option>
                                <option value="general_expense">Gasto general (No va a stock)</option>
                              </select>
                              {it.classification === 'ingredient_existing' && (
                                <div style={{ marginTop: '4px' }}>
                                  <IngredientSearchCombobox
                                    ingredients={ingredientsList}
                                    value={it.ingredient_id || ''}
                                    onChange={(val) => {
                                      const nextIng = ingredientsList.find((x) => x.id === val);
                                      setInvoiceItems((prev) =>
                                        prev.map((row) => {
                                          if (row._key !== it._key) return row;
                                          const deduced = nextIng
                                            ? deducePackFactorClient(
                                                row.detected_pack_factor,
                                                nextIng.calculation_type,
                                                nextIng.purchase_format
                                              )
                                            : 1;
                                          return {
                                            ...row,
                                            ingredient_id: val,
                                            conversion_factor: deduced,
                                            _customPack: false,
                                            _confirmExtremePrice: false,
                                          };
                                        })
                                      );
                                    }}
                                  />
                                </div>
                              )}
                              {it.classification === 'ingredient_new' && (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginTop: '4px' }}>
                                  <div style={{ fontSize: '0.65rem', color: '#64748b' }}>
                                    Ticket: {it.description}
                                  </div>
                                  <input
                                    type="text"
                                    value={it.new_name ?? cleanIngredientName(it.description)}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setInvoiceItems((prev) =>
                                        prev.map((row) =>
                                          row._key === it._key ? { ...row, new_name: val } : row
                                        )
                                      );
                                    }}
                                    placeholder="Nombre limpio del insumo"
                                    style={{ width: '100%', padding: '4px 6px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '0.73rem', fontWeight: 700 }}
                                  />
                                  <div style={{ display: 'flex', gap: '4px' }}>
                                    <select
                                      value={it.new_category_id || ''}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setInvoiceItems((prev) =>
                                          prev.map((row) =>
                                            row._key === it._key ? { ...row, new_category_id: val } : row
                                          )
                                        );
                                      }}
                                      style={{
                                        flex: 1,
                                        padding: '4px 6px',
                                        borderRadius: '7px',
                                        border: !it.new_category_id ? '1.5px solid #d97706' : '1px solid #cbd5e1',
                                        background: !it.new_category_id ? '#fef3c7' : '#fff',
                                        fontSize: '0.72rem',
                                        fontWeight: !it.new_category_id ? 700 : 500,
                                      }}
                                    >
                                      <option value="">Categoría *</option>
                                      {categoriesList.map((c) => (
                                        <option key={c.id} value={c.id}>{c.name}</option>
                                      ))}
                                    </select>
                                    <select
                                      value={it.new_unit || 'UD'}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setInvoiceItems((prev) =>
                                          prev.map((row) =>
                                            row._key === it._key
                                              ? {
                                                  ...row,
                                                  new_unit: val,
                                                  conversion_factor: val === 'UD' ? 1 : (row.detected_pack_factor || 1000),
                                                  _customPack: false,
                                                }
                                              : row
                                          )
                                        );
                                      }}
                                      style={{ width: '64px', padding: '4px 6px', borderRadius: '7px', border: '1px solid #cbd5e1', fontSize: '0.72rem', fontWeight: 700 }}
                                    >
                                      <option value="UD">Ud</option>
                                      <option value="KG">Gr</option>
                                    </select>
                                  </div>
                                </div>
                              )}
                            </td>
                          </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {showDocViewer && (
                <div style={{ border: '1px solid #cbd5e1', borderRadius: '12px', overflow: 'hidden', background: '#f1f5f9', minHeight: '360px', maxHeight: '58vh', display: 'flex', flexDirection: 'column' }}>
                  <div style={{ padding: '6px 10px', background: '#0f172a', color: '#fff', fontSize: '0.72rem', fontWeight: 700, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span>Documento original</span>
                    {docSignedUrl && (
                      <a href={docSignedUrl} target="_blank" rel="noopener noreferrer" style={{ color: '#93c5fd', fontSize: '0.7rem', textDecoration: 'underline' }}>
                        Abrir pestaña ↗
                      </a>
                    )}
                  </div>
                  {!docSignedUrl ? (
                    <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.78rem', color: '#64748b' }}>
                      Cargando vista previa...
                    </div>
                  ) : String(form.attachment_name || form.storage_path).toLowerCase().endsWith('.pdf') ? (
                    <iframe title="Documento original" src={docSignedUrl} style={{ width: '100%', flex: 1, border: 'none', minHeight: '340px' }} />
                  ) : (
                    <img src={docSignedUrl} alt="Documento original" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
                  )}
                </div>
              )}
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>Notas</label>
                <input
                  type="text"
                  value={form.notes}
                  onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
                  placeholder="Observaciones opcionales..."
                  style={{ width: '100%', padding: '7px 10px', borderRadius: '9px', border: '1px solid #cbd5e1', fontSize: '0.78rem' }}
                />
              </div>

              {(() => {
                const unconfirmedSlips = invoiceItems.filter(
                  (it) => evaluateLineSlip(it, ingredientsList).isSlip && !it._confirmExtremePrice
                );
                const missingNewCategories = invoiceItems.filter(
                  (it) => it.classification === 'ingredient_new' && !it.new_category_id
                );
                const blocked = saving || unconfirmedSlips.length > 0 || missingNewCategories.length > 0;
                return (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', paddingTop: '8px', borderTop: '1px solid #e2e8f0' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', fontSize: '0.74rem', fontWeight: 700 }}>
                      {unconfirmedSlips.length > 0 && (
                        <span style={{ color: '#b91c1c' }}>
                          ⚠️ Revisa {unconfirmedSlips.length} línea(s) con coste inusual antes de confirmar.
                        </span>
                      )}
                      {missingNewCategories.length > 0 && (
                        <span style={{ color: '#b45309' }}>
                          ⚠️ Selecciona categoría en los insumos nuevos ({missingNewCategories.length}).
                        </span>
                      )}
                    </div>
                    <div style={{ display: 'flex', gap: '10px' }}>
                      <button type="button" onClick={() => setModalOpen(false)} style={{ padding: '10px 16px', borderRadius: '10px', border: '1px solid #cbd5e1', background: '#fff', fontWeight: 700 }}>
                        {t('nana.cancelAction')}
                      </button>
                      <button
                        type="submit"
                        disabled={blocked}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          padding: '10px 18px',
                          borderRadius: '10px',
                          border: 'none',
                          background: blocked ? '#94a3b8' : '#0f172a',
                          color: '#fff',
                          fontWeight: 800,
                          cursor: blocked ? 'not-allowed' : 'pointer',
                        }}
                      >
                        {saving ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />}
                        <span>Confirmar y actualizar almacén</span>
                      </button>
                    </div>
                  </div>
                );
              })()}
            </form>
          </div>
        </div>,
        document.body
      )}

      {summaryToast && (
        <div
          style={{
            position: 'fixed',
            bottom: '24px',
            right: '24px',
            zIndex: 10300,
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
            padding: '12px 18px',
            borderRadius: '14px',
            background: '#059669',
            color: '#fff',
            fontWeight: 800,
            fontSize: '0.86rem',
            boxShadow: '0 16px 32px -12px rgba(5, 150, 105, 0.45)',
          }}
        >
          <CheckCircle2 size={16} />
          <span>{summaryToast}</span>
        </div>
      )}
    </div>
  );
}
