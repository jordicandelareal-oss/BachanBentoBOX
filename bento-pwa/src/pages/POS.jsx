import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabaseClient';
import { 
  Plus, 
  Minus, 
  ShoppingBag, 
  Trash2, 
  CheckCircle2, 
  CreditCard, 
  Banknote, 
  X,
  ChevronRight,
  LayoutGrid,
  Utensils,
  Coffee,
  Sparkles,
  Search,
  RefreshCw,
  Settings,
  GripVertical,
  ChevronUp,
  ChevronDown,
  ArrowLeft,
  Users,
  Crown,
  Cake,
  AlertTriangle,
  UserCheck,
  ShieldAlert,
  LockOpen,
  Lock,
  Printer,
  ChefHat,
  Wifi,
  WifiOff,
  Zap,
  RotateCcw,
  FileText,
  Clock,
  Scissors,
  ArrowRightLeft,
  QrCode,
  PauseCircle,
  Ban,
  Download,
  Building2,
  Flame,
  Calendar,
  Gift,
  StickyNote,
} from 'lucide-react';
import { getCustomers, checkBirthdayStatus } from '../lib/customerService';
import { ALLERGENS, ALLERGEN_MAP, matchCustomerAllergens, normalizeAllergenList } from '../lib/allergens';
import { AllergenBadges, AllergenIcon, AllergenLegend } from '../components/Common/AllergenBadges';
import { useCashRegister } from '../hooks/useCashRegister';
import { useStaffSession } from '../hooks/useStaffSession';
import { useRestaurantTables } from '../hooks/useRestaurantTables';
import { useReservations } from '../hooks/useReservations';
import { useLanguage } from '../i18n/LanguageContext';
import { useMenuSubcategories } from '../hooks/useMenuSubcategories';
import CashRegisterModal from '../components/POS/CashRegisterModal';
import TableMapModal from '../components/POS/TableMapModal';
import SplitTransferModal from '../components/POS/SplitTransferModal';
import FullInvoiceModal from '../components/POS/FullInvoiceModal';
import ReservationsModal from '../components/POS/ReservationsModal';
import { computeOrderTaxBreakdown, resolveItemTaxRate } from '../lib/fiscalUtils';
import { downloadInvoicePdf } from '../utils/invoicePdf';
import {
  printKitchenTicket,
  printCustomerReceipt,
  printOpenDrawerPulse,
  reprintFromHistory,
} from '../lib/thermalPrint';
import { getPrintSettings } from '../utils/printSettings';
import {
  OFFLINE_KEYS,
  idbGet,
  idbSet,
  generateUUID,
  isNetworkError,
  getOfflineOutbox,
  enqueueOfflineOp,
  drainOfflineOutbox,
  getPrintHistory,
  getLastPrintByKind,
} from '../lib/offlineStore';

import { DndContext, closestCenter, KeyboardSensor, PointerSensor, TouchSensor, MouseSensor, useSensor, useSensors } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, rectSortingStrategy, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useMenuCategories } from '../hooks/useMenuCategories';
import { useAppSettings } from '../hooks/useAppSettings';

class SmartTouchSensor extends TouchSensor {
  static activators = [
    {
      eventName: 'onTouchStart',
      handler: ({ nativeEvent: event }) => {
        // Solo activar arrastre si el touch viene del icono de drag-handle
        if (event.touches && event.touches.length > 1) return false;
        const target = event.target;
        if (!target.closest('[data-drag-handle]')) return false;
        return true;
      },
    },
  ];
}

class SmartMouseSensor extends MouseSensor {
  static activators = [
    {
      eventName: 'onMouseDown',
      handler: ({ nativeEvent: event }) => {
        if (event.button !== 0) return false;
        // Solo activar arrastre desde el drag-handle
        const target = event.target;
        if (!target.closest('[data-drag-handle]')) return false;
        return true;
      },
    },
  ];
}

import '../styles/Common.css';
import './POS.css';

function SortableProduct({ id, isEmpty, children, onCardClick }) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging
  } = useSortable({ id });

  const wrapperStyle = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 10 : 1,
    opacity: isDragging ? 0.8 : 1,
    // touchAction libre para que el navegador pueda hacer scroll nativo
    touchAction: 'auto',
    aspectRatio: '1 / 1',
    width: '100%',
    height: '100%',
    position: 'relative',
  };

  // Clonar children pasando el ref del activador para el handle
  return (
    <div ref={setNodeRef} style={wrapperStyle} {...attributes}>
      {/* Handle de arrastre: icono de puntos, solo él activa el DnD para productos reales */}
      {!isEmpty && (
        <div
          ref={setActivatorNodeRef}
          {...listeners}
          data-drag-handle
          className="touch-none"
          style={{
            position: 'absolute',
            top: 6,
            left: 6,
            zIndex: 20,
            width: 28,
            height: 28,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'rgba(0,0,0,0.35)',
            borderRadius: 8,
            cursor: isDragging ? 'grabbing' : 'grab',
            touchAction: 'none',  // Solo aquí bloqueamos el scroll nativo
            color: 'rgba(255,255,255,0.85)',
            backdropFilter: 'blur(4px)',
            WebkitBackdropFilter: 'blur(4px)',
            flexShrink: 0,
          }}
          title="Arrastra para reordenar"
        >
          <GripVertical size={14} strokeWidth={2.5} />
        </div>
      )}
      {/* Área de contenido: libre para scroll y click */}
      <div
        style={{ width: '100%', height: '100%' }}
        onClick={!isDragging ? onCardClick : undefined}
      >
        {children}
      </div>
    </div>
  );
}

const COURSE_OPTIONS = [
  { id: 'drinks', label: 'Bebidas', short: '🍹 Bebida', color: '#0284c7', bg: '#e0f2fe' },
  { id: 'starters', label: 'Entrantes', short: '🥢 Entrante', color: '#059669', bg: '#d1fae5' },
  { id: 'mains', label: 'Principales', short: '🍱 Principal', color: '#0f172a', bg: '#f1f5f9' },
  { id: 'desserts', label: 'Postres', short: '🍡 Postre', color: '#9333ea', bg: '#f3e8ff' },
  { id: 'hold', label: 'En espera', short: '⏸️ Espera', color: '#b45309', bg: '#fef3c7' },
];

const QUICK_ITEM_NOTES = ['Sin cebolla', 'Sin picante', 'Salsa aparte', 'Poco hecho', 'Muy hecho', 'Para compartir'];

function inferDefaultCourse(product, categories = []) {
  const cat = (categories || []).find((c) => String(c.id) === String(product?.menu_category_id));
  const text = `${cat?.name || ''} ${product?.name || ''}`.toLowerCase();
  if (/bebid|cervez|sake|refresc|agua|té|te |vino|copa|zum|drink/.test(text)) return 'drinks';
  if (/postr|mochi|helad|tarta|dulce|dorayaki|matcha cake|dessert/.test(text)) return 'desserts';
  if (/entrant|otsumami|tapa|gyoza|edamame|ensalad|takoyaki|karaage|sopa|miso/.test(text)) return 'starters';
  return 'mains';
}

export default function POS() {
  const navigate = useNavigate();
  const { t, isJa, getLocalizedName, translateCategory, translateAllergen } = useLanguage();
  const { businessConfig, tpvHiddenCategoryIds, updateSetting } = useAppSettings();
  const getCourseShort = useCallback(
    (courseId) => {
      if (!isJa) {
        return (COURSE_OPTIONS.find((c) => c.id === courseId) || COURSE_OPTIONS[2]).short;
      }
      const map = {
        drinks: `🍹 ${t('courses.drinks')}`,
        starters: `🥢 ${t('courses.starters')}`,
        mains: `🍱 ${t('courses.mains')}`,
        desserts: `🍡 ${t('courses.desserts')}`,
        hold: `⏸️ ${t('courses.hold')}`,
      };
      return map[courseId] || map.mains;
    },
    [isJa, t]
  );
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const { categories } = useMenuCategories();
  const { subcategories: menuSubcategories } = useMenuSubcategories();
  const [activeCategory, setActiveCategory] = useState(null);
  const [activeSubcategory, setActiveSubcategory] = useState('ALL');
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const searchInputRef = useRef(null);

  const hiddenCategoryIdSet = useMemo(
    () => new Set((tpvHiddenCategoryIds || []).map(String)),
    [tpvHiddenCategoryIds]
  );

  const activeCategories = useMemo(
    () =>
      (categories || [])
        .filter((c) => c.is_active && !hiddenCategoryIdSet.has(String(c.id)))
        .sort((a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0)),
    [categories, hiddenCategoryIdSet]
  );

  const visibleProducts = useMemo(
    () =>
      (products || []).filter((p) => {
        if (Array.isArray(p.category_ids) && p.category_ids.length > 0) {
          return p.category_ids.some((cid) => !hiddenCategoryIdSet.has(String(cid)));
        }
        return !hiddenCategoryIdSet.has(String(p.menu_category_id));
      }),
    [products, hiddenCategoryIdSet]
  );

  useEffect(() => {
    if (activeCategories.length === 0) {
      if (activeCategory !== null) setActiveCategory(null);
      return;
    }

    const currentIsVisible =
      activeCategory &&
      activeCategories.some((c) => String(c.id) === String(activeCategory));

    if (visibleProducts.length > 0) {
      const currentCatObj = currentIsVisible
        ? activeCategories.find((c) => String(c.id) === String(activeCategory))
        : null;
      const currentIsAll = currentCatObj && /^(todos|destacados)$/i.test(String(currentCatObj.name || '').trim());
      const currentHasProducts =
        currentIsVisible &&
        (currentIsAll ||
          visibleProducts.some((p) => String(p.menu_category_id) === String(activeCategory)));

      if (!currentHasProducts) {
        const featured = activeCategories.find((c) =>
          /^(todos|destacados)$/i.test(String(c.name || '').trim())
        );
        const firstWithProducts = activeCategories.find((c) =>
          visibleProducts.some((p) => String(p.menu_category_id) === String(c.id))
        );
        const chosen = featured || firstWithProducts || activeCategories[0];
        if (chosen && String(chosen.id) !== String(activeCategory)) {
          setActiveCategory(String(chosen.id));
        }
      }
    } else if (!currentIsVisible && activeCategories[0]) {
      setActiveCategory(String(activeCategories[0].id));
    }
  }, [activeCategories, visibleProducts, activeCategory]);
  const [cart, setCart] = useState(() => {
    const saved = localStorage.getItem('bachan_tpv_cart');
    return saved ? JSON.parse(saved) : [];
  });

  // UI Settings (No-Code Config)
  const [viewSettings, setViewSettings] = useState(() => {
    const saved = localStorage.getItem('bachan_tpv_settings');
    return saved ? JSON.parse(saved) : {
      columns: 4,
      showPhotos: true,
      fontSize: 14,
      isEditMode: false
    };
  });

  const [ticketSeq, setTicketSeq] = useState(0);
  const [showSettings, setShowSettings] = useState(false);
  const [showMobileTicket, setShowMobileTicket] = useState(false);
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [showCheckout, setShowCheckout] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [saleSuccess, setSaleSuccess] = useState(false);
  const [pendingModifierProduct, setPendingModifierProduct] = useState(null);
  const [entryQuantity, setEntryQuantity] = useState('');
  

  const { activeStaff, permissions } = useStaffSession();
  const canApplyDiscounts = Boolean(permissions?.can_apply_discounts);
  const canManageCash = Boolean(permissions?.can_manage_cash_register);
  const canSeeHome = Boolean(permissions?.sections?.home);
  const canManageServiceControls = ['admin', 'head_chef', 'floor_manager'].includes(activeStaff?.role_id || 'admin');
  const tpvTaxRatePct = Number(businessConfig?.tpvTaxRatePct ?? 10);
  const brandName = businessConfig?.brandName || 'BaChan';
  const qrOrderingPaused = Boolean(businessConfig?.qrOrderingPaused);

  const { tables: restaurantTables } = useRestaurantTables();
  const {
    reservations,
    upcomingSoonByTableId,
    todayConfirmedCount,
    createReservation,
    updateReservationStatus,
  } = useReservations();
  const [showReservationsModal, setShowReservationsModal] = useState(false);

  const {
    openSession: cashOpenSession,
    closedSessions: cashClosedSessions,
    saving: cashSaving,
    startSession: startCashSession,
    registerMovement: registerCashMovement,
    closeCurrentSession: closeCashSession,
  } = useCashRegister();
  const [cashModal, setCashModal] = useState({ open: false, tab: 'close' });
  const [lastSavedOrder, setLastSavedOrder] = useState(null);

  // Fase 1 — Modelo Mixto (Mesas + Barra Rápida), Rondas, Reimpresión y Offline
  const [customerName, setCustomerName] = useState('');
  const [channel, setChannel] = useState('bar'); // 'local' | 'bar' | 'takeaway' | 'delivery'
  const [tableId, setTableId] = useState('Barra Rápida');
  const [activeTableRefId, setActiveTableRefId] = useState(null);
  const [dinersCount, setDinersCount] = useState(1);
  const [orderNotes, setOrderNotes] = useState('');
  const [activeOrderId, setActiveOrderId] = useState(null);
  const [activeOrderVersion, setActiveOrderVersion] = useState(null);
  const [activeOrderRef, setActiveOrderRef] = useState(null);
  const [activeOrderClientTxId, setActiveOrderClientTxId] = useState(null);
  const [activeOrderRounds, setActiveOrderRounds] = useState([]);
  const [showRoundsPanel, setShowRoundsPanel] = useState(false);

  const [showTableMap, setShowTableMap] = useState(false);
  const [openOrdersList, setOpenOrdersList] = useState([]);

  // Fase 2 — Pago Mixto, Calculadora de Cambio, Split/Merge, Modo 86 y Pausa QR
  const [checkoutMode, setCheckoutMode] = useState('quick'); // 'quick' | 'mixed'
  const [cashTendered, setCashTendered] = useState('');
  const [mixedPayments, setMixedPayments] = useState([]); // [{ id, method, amount, tendered_amount, change_given }]
  const [mixedMethodDraft, setMixedMethodDraft] = useState('cash');
  const [mixedAmountDraft, setMixedAmountDraft] = useState('');
  const [splitModal, setSplitModal] = useState({ open: false, tab: 'split_items' });
  const [is86Mode, setIs86Mode] = useState(false);
  const [togglingQrPause, setTogglingQrPause] = useState(false);

  // Cola Offline + Historial Impresión + Toast no bloqueante
  const [outboxQueue, setOutboxQueue] = useState([]);
  const [isSyncingOutbox, setIsSyncingOutbox] = useState(false);
  const [printHistory, setPrintHistory] = useState(() => getPrintHistory());
  const [showReprintMenu, setShowReprintMenu] = useState(false);
  const [posToast, setPosToast] = useState(null);
  const toastTimerRef = useRef(null);
  const draftHydratedRef = useRef(false);

  const showPosToast = useCallback((message, type = 'info', durationMs = 3800) => {
    setPosToast({ message, type });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setPosToast(null), durationMs);
  }, []);
  
  // CRM Customer Link States
  const [savedCustomers, setSavedCustomers] = useState([]);
  const [selectedCustomerObj, setSelectedCustomerObj] = useState(null);
  const [showCustomerDropdown, setShowCustomerDropdown] = useState(false);

  const filteredCustomers = useMemo(() => {
    const query = (customerName || '').toLowerCase().trim();
    const cleanDigits = query.replace(/\D/g, '');
    
    if (!query) {
      return [...savedCustomers].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    }
    
    return savedCustomers.filter(c => {
      const nameMatch = (c.name || '').toLowerCase().includes(query);
      const emailMatch = (c.email || '').toLowerCase().includes(query);
      const phoneDigits = (c.phone || '').replace(/\D/g, '');
      const phoneMatch = cleanDigits.length >= 2 
        ? phoneDigits.includes(cleanDigits)
        : (c.phone || '').toLowerCase().includes(query);
      const notesMatch = (c.notes || '').toLowerCase().includes(query);
      const dishMatch = (c.favorite_dish || '').toLowerCase().includes(query);
      return nameMatch || phoneMatch || emailMatch || notesMatch || dishMatch;
    });
  }, [savedCustomers, customerName]);
  
  // Discount States
  const [discountValue, setDiscountValue] = useState(0);
  const [discountType, setDiscountType] = useState('percent');
  const [showDiscountModal, setShowDiscountModal] = useState(false);
  const [showMobileCart, setShowMobileCart] = useState(false);
  const canCancelTable = ['admin', 'floor_manager', 'head_chef'].includes(activeStaff?.role_id);
  const [cancelTableModal, setCancelTableModal] = useState({
    open: false,
    reason: 'Error de toma',
    customReason: '',
    submitting: false,
  });
  const [fullInvoiceData, setFullInvoiceData] = useState(null);
  const [showFullInvoiceModal, setShowFullInvoiceModal] = useState(false);
  const [productSearch, setProductSearch] = useState('');
  const [tableAllergens, setTableAllergens] = useState([]);
  const [editingLineKey, setEditingLineKey] = useState(null);
  const [showCategoryDropdown, setShowCategoryDropdown] = useState(false);
  const [showAllergenPanel, setShowAllergenPanel] = useState(false);
  const [excludedAllergens, setExcludedAllergens] = useState([]);
  const [showAllergenLegend, setShowAllergenLegend] = useState(false);

  const toggleExcludedAllergen = (id) => {
    setExcludedAllergens(prev =>
      prev.includes(id) ? prev.filter(a => a !== id) : [...prev, id]
    );
  };

  const customerAllergenIds = useMemo(
    () => matchCustomerAllergens(selectedCustomerObj?.allergens || ''),
    [selectedCustomerObj]
  );

  // Delivery / Envío (SIEMPRE 0,00 € en Local, Barra y Take-Away; solo aplica en channel === 'delivery')
  const [deliveryCost, setDeliveryCost] = useState(0.00);
  const [editingDelivery, setEditingDelivery] = useState(false);
  const [deliveryInput, setDeliveryInput] = useState('0.00');

  // 1. DATA FETCHING, CACHÉ OFFLINE (INDEXEDDB) & SYNC OUTBOX
  const fetchTicketSeq = useCallback(async () => {
    if (!navigator.onLine) return;
    try {
      const { data, error } = await supabase
        .from('pos_config')
        .select('value')
        .eq('key', 'ticket_sequence')
        .maybeSingle();

      if (error) throw error;
      if (data?.value) {
        setTicketSeq(Number(data.value?.last_number || 0));
      }
    } catch (err) {
      console.warn('⚠️ TPV: Error fetching ticket sequence for preview:', err);
    }
  }, []);

  const fetchOpenOrders = useCallback(async (silent = false) => {
    if (!silent) setIsProcessing(true);
    try {
      const cached = await idbGet(OFFLINE_KEYS.OPEN_ORDERS, []);
      if (Array.isArray(cached) && cached.length > 0) {
        setOpenOrdersList((prev) => (prev.length === 0 ? cached : prev));
      }

      if (!navigator.onLine) {
        return cached || [];
      }

      const { data, error } = await supabase
        .from('orders')
        .select('*')
        .in('status', ['open', 'pending'])
        .order('opened_at', { ascending: false, nullsFirst: false })
        .order('created_at', { ascending: false });

      if (error) throw error;

      // Conservar cuentas creadas localmente offline que aún estén en cola
      const offlinePending = (Array.isArray(cached) ? cached : []).filter(
        (o) => o._offlinePending && !(data || []).some((s) => s.client_tx_id && s.client_tx_id === o.client_tx_id)
      );
      const merged = [...offlinePending, ...(data || [])];
      setOpenOrdersList(merged);
      await idbSet(OFFLINE_KEYS.OPEN_ORDERS, merged);
      return merged;
    } catch (err) {
      console.warn('⚠️ TPV: Fallback cuentas abiertas offline:', err?.message || err);
      const cached = await idbGet(OFFLINE_KEYS.OPEN_ORDERS, []);
      setOpenOrdersList(Array.isArray(cached) ? cached : []);
      return cached || [];
    } finally {
      if (!silent) setIsProcessing(false);
    }
  }, []);

  const fetchOrderRounds = useCallback(async (orderId) => {
    if (!orderId || String(orderId).startsWith('offline-')) {
      setActiveOrderRounds([]);
      return;
    }
    if (!navigator.onLine) return;
    try {
      const { data, error } = await supabase
        .from('order_rounds')
        .select('*')
        .eq('order_id', orderId)
        .order('round_number', { ascending: true });
      if (!error && Array.isArray(data)) {
        setActiveOrderRounds(data);
      }
    } catch {
      // ignore offline
    }
  }, []);

  const handleDrainOutbox = useCallback(async (manual = false) => {
    if (!navigator.onLine) {
      if (manual) showPosToast('Sigue sin conexión a Internet. Las operaciones quedan a salvo en cola.', 'warning');
      return;
    }
    setIsSyncingOutbox(true);
    try {
      const res = await drainOfflineOutbox(supabase);
      setOutboxQueue(res.queue || []);
      if (res.synced > 0) {
        await Promise.all([fetchOpenOrders(true), fetchTicketSeq()]);
        showPosToast(
          `✅ Sincronizadas ${res.synced} operación(es) offline con Supabase${res.remaining > 0 ? ` (${res.remaining} pendientes)` : ''}.`,
          'success'
        );
      } else if (manual && res.remaining === 0) {
        showPosToast('Todo sincronizado al día con Supabase.', 'success');
      } else if (manual && res.remaining > 0) {
        showPosToast(`Quedan ${res.remaining} operación(es) pendientes de sincronizar.`, 'warning');
      }
    } finally {
      setIsSyncingOutbox(false);
    }
  }, [fetchOpenOrders, fetchTicketSeq, showPosToast]);

  const fetchProducts = useCallback(async () => {
    setLoading(true);
    try {
      // Nivel 1 Offline: Hidratar catálogo inmediatamente desde IndexedDB
      const cachedItems = await idbGet(OFFLINE_KEYS.MENU_ITEMS, null);
      if (Array.isArray(cachedItems) && cachedItems.length > 0) {
        setProducts(cachedItems);
        setLoading(false);
      }

      if (!navigator.onLine) {
        return;
      }

      const { data, error } = await supabase
        .from('menu_items')
        .select('*, recipe:recipe_id(name_ja, description_ja), ingredient:ingredient_id(japanese_name)')
        .eq('active', true);

      if (error) throw error;

      const localOrderMap = JSON.parse(localStorage.getItem('bachan_tpv_products_order') || '{}');

      const mapped = (data || []).map((r) => {
        let itemSort = 0;
        if (localOrderMap[r.id] !== undefined) {
          itemSort = Number(localOrderMap[r.id]);
        } else if (r.sort_order !== undefined && r.sort_order !== null) {
          itemSort = Number(r.sort_order);
        }

        return {
          ...r,
          name_ja: r.name_ja || r.recipe?.name_ja || r.ingredient?.japanese_name || null,
          description_ja: r.description_ja || r.recipe?.description_ja || null,
          sort_order: itemSort,
          price: r.price || 0,
          image_url: r.image_url,
          quantity_multiplier: r.quantity_multiplier || 1,
        };
      });

      const sorted = mapped.sort((a, b) => {
        const orderA = Number(a.sort_order) || 0;
        const orderB = Number(b.sort_order) || 0;
        if (orderA !== orderB) return orderA - orderB;
        return (a.name || '').localeCompare(b.name || '');
      });

      setProducts(sorted);
      await idbSet(OFFLINE_KEYS.MENU_ITEMS, sorted);
    } catch (err) {
      console.warn('⚠️ TPV: Catálogo servido desde caché local IndexedDB:', err?.message || err);
    } finally {
      setLoading(false);
    }
  }, []);

  // Hidratación inicial: catálogo, clientes, cuentas abiertas, borrador vivo y cola offline
  useEffect(() => {
    fetchTicketSeq();
    fetchProducts();
    fetchOpenOrders(true);

    // Clientes con respaldo IndexedDB
    idbGet(OFFLINE_KEYS.CUSTOMERS, []).then((cached) => {
      if (Array.isArray(cached) && cached.length > 0) setSavedCustomers(cached);
    });
    getCustomers().then((res) => {
      if (Array.isArray(res?.data) && res.data.length > 0) {
        setSavedCustomers(res.data);
        idbSet(OFFLINE_KEYS.CUSTOMERS, res.data);
      }
    });

    // Restaurar borrador vivo (Nivel 2 Offline)
    idbGet(OFFLINE_KEYS.ACTIVE_POS_DRAFT, null).then((draft) => {
      if (draft && typeof draft === 'object') {
        if (Array.isArray(draft.cart) && draft.cart.length > 0) setCart(draft.cart);
        if (draft.channel) setChannel(draft.channel);
        if (draft.tableId) setTableId(draft.tableId);
        if (draft.activeTableRefId !== undefined) setActiveTableRefId(draft.activeTableRefId);
        if (draft.dinersCount) setDinersCount(Number(draft.dinersCount) || 1);
        if (draft.customerName) setCustomerName(draft.customerName);
        if (draft.orderNotes) setOrderNotes(draft.orderNotes);
        if (draft.activeOrderId) {
          setActiveOrderId(draft.activeOrderId);
          setActiveOrderVersion(draft.activeOrderVersion ?? null);
          setActiveOrderRef(draft.activeOrderRef ?? null);
          setActiveOrderClientTxId(draft.activeOrderClientTxId ?? null);
          fetchOrderRounds(draft.activeOrderId);
        }
        if (draft.channel === 'delivery' && Number(draft.deliveryCost) > 0) {
          setDeliveryCost(Number(draft.deliveryCost));
          setDeliveryInput(Number(draft.deliveryCost).toFixed(2));
        }
      }
      draftHydratedRef.current = true;
    });

    // Cargar cola offline y drenar si estamos en línea
    getOfflineOutbox().then((q) => {
      setOutboxQueue(q);
      if (q.length > 0 && navigator.onLine) {
        handleDrainOutbox(false);
      }
    });
  }, []);

  // Listeners de red + drenaje periódico de cola offline cada 15 s + Realtime (menu_items y orders)
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      showPosToast('🟢 Conexión recuperada. Sincronizando operaciones pendientes...', 'success');
      handleDrainOutbox(false);
      fetchOpenOrders(true);
      fetchProducts();
    };
    const handleOffline = () => {
      setIsOnline(false);
      showPosToast('🟠 Sin Internet: Modo Contingencia activo. Puedes seguir marchando, imprimiendo y cobrando.', 'warning', 5500);
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    const outboxInterval = setInterval(() => {
      if (navigator.onLine) {
        getOfflineOutbox().then((q) => {
          setOutboxQueue(q);
          if (q.length > 0) handleDrainOutbox(false);
        });
      }
    }, 15_000);

    let refreshTimer = null;
    const posChannel = supabase
      .channel('pos-realtime-sync')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'menu_items' }, () => {
        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(() => fetchProducts(), 350);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, () => {
        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(() => fetchOpenOrders(true), 350);
      })
      .subscribe();

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      clearInterval(outboxInterval);
      clearTimeout(refreshTimer);
      supabase.removeChannel(posChannel);
    };
  }, [fetchProducts, fetchOpenOrders, handleDrainOutbox, showPosToast]);

  useEffect(() => {
    localStorage.setItem('bachan_tpv_settings', JSON.stringify(viewSettings));
  }, [viewSettings]);

  // Persistir borrador activo en IndexedDB + localStorage (Nivel 2 Offline)
  useEffect(() => {
    localStorage.setItem('bachan_tpv_cart', JSON.stringify(cart));
    if (!draftHydratedRef.current) return;
    idbSet(OFFLINE_KEYS.ACTIVE_POS_DRAFT, {
      cart,
      channel,
      tableId,
      activeTableRefId,
      dinersCount,
      customerName,
      orderNotes,
      deliveryCost: channel === 'delivery' ? deliveryCost : 0,
      activeOrderId,
      activeOrderVersion,
      activeOrderRef,
      activeOrderClientTxId,
      updatedAt: new Date().toISOString(),
    });
  }, [
    cart,
    channel,
    tableId,
    activeTableRefId,
    dinersCount,
    customerName,
    orderNotes,
    deliveryCost,
    activeOrderId,
    activeOrderVersion,
    activeOrderRef,
    activeOrderClientTxId,
  ]);

  // 2. PRODUCT REORDERING (Drag & Drop & Local + Supabase Persistence)
  const handleDragEnd = async (event) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    
    // 1. Get visible products for the category
    const visibleProducts = products.filter(p => String(p.menu_category_id) === String(activeCategory));

    // 2. Build the 16-slot grid
    const gridItems = Array(16).fill(null);
    const unplaced = [];
    visibleProducts.forEach(p => {
       const order = p.sort_order;
       if (order !== undefined && order !== null && order >= 0 && order < 16 && !gridItems[order]) {
          gridItems[order] = p;
       } else {
          unplaced.push(p);
       }
    });
    unplaced.forEach(p => {
       const firstEmpty = gridItems.findIndex(x => x === null);
       if (firstEmpty !== -1) gridItems[firstEmpty] = p;
    });
    const finalGrid = gridItems.map((item, index) => {
       return item || { id: `empty-${index}`, isEmpty: true, sort_order: index };
    });

    // 3. Find indices
    const oldIndex = finalGrid.findIndex(p => p.id === active.id);
    const newIndex = finalGrid.findIndex(p => p.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;

    // 4. Move
    const reorderedGrid = arrayMove(finalGrid, oldIndex, newIndex);
    
    const newProducts = [...products];
    const updates = [];
    const localOrderMap = JSON.parse(localStorage.getItem('bachan_tpv_products_order') || '{}');
    
    // 5. Update sort_order for all real products in this grid
    reorderedGrid.forEach((p, idx) => {
       if (!p.isEmpty) {
          const prodIndex = newProducts.findIndex(x => x.id === p.id);
          if (prodIndex !== -1) {
             newProducts[prodIndex] = { ...newProducts[prodIndex], sort_order: idx };
             localOrderMap[p.id] = idx;
             updates.push({ id: p.id, sort_order: idx });
          }
       }
    });

    // Persist to local storage immediately
    try {
      localStorage.setItem('bachan_tpv_products_order', JSON.stringify(localOrderMap));
    } catch (e) {
      console.warn('Error saving product order to localStorage:', e);
    }

    // Sort products by sort_order
    const sorted = newProducts.sort((a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0));
    setProducts(sorted);

    // Sync to Supabase in background
    if (updates.length > 0) {
      for (const u of updates) {
        supabase.from('menu_items').update({ sort_order: u.sort_order }).eq('id', u.id).then(({ error }) => {
          if (error) {
            console.warn('Nota de sincronización sort_order (Supabase):', error.message);
          }
        }).catch(err => {
          console.warn('Error en update sort_order:', err);
        });
      }
    }
  };

  const sensors = useSensors(
    useSensor(SmartMouseSensor, { activationConstraint: { distance: 10 } }),
    useSensor(SmartTouchSensor, { activationConstraint: { delay: 250, tolerance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  // 3. CART LOGIC (con line_id estable y control de sent_qty para rondas incrementales)
  const toggleProduct86 = async (product) => {
    const nextSoldOut = !Boolean(product.is_sold_out);
    setProducts((prev) =>
      prev.map((p) => (p.id === product.id ? { ...p, is_sold_out: nextSoldOut } : p))
    );
    const { error } = await supabase
      .from('menu_items')
      .update({
        is_sold_out: nextSoldOut,
        ...(nextSoldOut ? {} : product.daily_stock_remaining === 0 ? { daily_stock_remaining: null } : {}),
      })
      .eq('id', product.id);
    if (error) {
      showPosToast(`Error actualizando 86 en ${product.name}: ${error.message}`, 'error');
      fetchProducts();
    } else {
      showPosToast(
        nextSoldOut ? `🚫 ${product.name} marcado como 86 / AGOTADO (oculto en QR)` : `✅ ${product.name} disponible de nuevo`,
        nextSoldOut ? 'warning' : 'success',
        2600
      );
    }
  };

  const handleSetDailyLimit = async (e, product) => {
    e.stopPropagation();
    const cur = product.daily_stock_remaining ?? '';
    const input = window.prompt(
      `Tirada diaria disponible para "${product.name}" (deja vacío para ilimitado):`,
      String(cur)
    );
    if (input === null) return;
    const trimmed = input.trim();
    const nextVal = trimmed === '' ? null : Math.max(0, Math.round(Number(trimmed)));
    if (trimmed !== '' && Number.isNaN(nextVal)) return;
    const nextSoldOut = nextVal === 0 ? true : false;

    const { error } = await supabase
      .from('menu_items')
      .update({ daily_stock_remaining: nextVal, is_sold_out: nextSoldOut })
      .eq('id', product.id);

    if (error) {
      showPosToast(`Error guardando límite: ${error.message}`, 'error');
    } else {
      setProducts((prev) =>
        prev.map((p) =>
          p.id === product.id ? { ...p, daily_stock_remaining: nextVal, is_sold_out: nextSoldOut } : p
        )
      );
      showPosToast(
        nextVal === null
          ? `♾️ ${product.name}: sin límite diario`
          : `📦 ${product.name}: tirada fijada en ${nextVal} uds`,
        'success',
        2600
      );
    }
  };

  const handleToggleQrPause = async () => {
    setTogglingQrPause(true);
    const nextPaused = !qrOrderingPaused;
    const res = await updateSetting('business_config', {
      ...businessConfig,
      qrOrderingPaused: nextPaused,
    });
    setTogglingQrPause(false);
    if (res?.success) {
      showPosToast(
        nextPaused
          ? '⏸️ Pedidos desde Carta QR PAUSADOS en tiempo real.'
          : '▶️ Pedidos desde Carta QR REACTIVADOS.',
        nextPaused ? 'warning' : 'success',
        3200
      );
    } else {
      showPosToast(res?.error || 'No se pudo cambiar el estado QR', 'error');
    }
  };

  const addToCart = (product, modifier = null) => {
    if (is86Mode) {
      toggleProduct86(product);
      return;
    }
    if (product.is_sold_out) {
      showPosToast(`🚫 "${product.name}" está marcado como 86 (Agotado). Desactiva 86 para venderlo.`, 'warning', 3200);
      return;
    }
    if (product.modifiers && product.modifiers.length > 0 && !modifier) {
      setPendingModifierProduct(product);
      return;
    }

    const qtyToAdd = entryQuantity === '' ? 1 : Number(entryQuantity);
    const itemId = modifier ? `${product.id}-${modifier}` : product.id;
    const itemName = modifier ? `${product.name} (${modifier})` : product.name;

    setCart((prev) => {
      const existing = prev.find((i) => (i.line_id || i.cartId) === itemId);
      if (existing) {
        return prev.map((i) =>
          (i.line_id || i.cartId) === itemId ? { ...i, quantity: i.quantity + qtyToAdd } : i
        );
      }
      return [
        ...prev,
        {
          ...product,
          cartId: itemId,
          line_id: itemId,
          name: itemName,
          modifier,
          quantity: qtyToAdd,
          sent_qty: 0,
          quantity_multiplier: product.quantity_multiplier || 1,
          price: product.price || product.sale_price || 0,
          cost: Number(product.cost || 0),
          tax_category: product.tax_category || 'food_standard',
          allergens: normalizeAllergenList(product.allergens),
          course: inferDefaultCourse(product, categories),
          item_note: '',
          is_comp: false,
          comp_reason: '',
        },
      ];
    });
    setEntryQuantity('');
    setPendingModifierProduct(null);
  };

  const updateQuantity = (lineKey, delta) => {
    setCart((prev) =>
      prev
        .map((item) => {
          if ((item.line_id || item.cartId) === lineKey) {
            const sentQty = Number(item.sent_qty || 0);
            const targetQty = Math.max(0, item.quantity + delta);
            if (delta < 0 && sentQty > 0 && targetQty < sentQty) {
              const ok = window.confirm(
                `Ya se marcharon ${sentQty} ud(s) de "${item.name}" a cocina. ¿Seguro que deseas reducir la cantidad en la cuenta?`
              );
              if (!ok) return item;
            }
            return { ...item, quantity: targetQty };
          }
          return item;
        })
        .filter((i) => i.quantity > 0)
    );
  };

  const resetActiveTicketToBar = useCallback(() => {
    setCart([]);
    setCustomerName('');
    setSelectedCustomerObj(null);
    setChannel('bar');
    setTableId('Barra Rápida');
    setActiveTableRefId(null);
    setDinersCount(1);
    setOrderNotes('');
    setDiscountValue(0);
    setDiscountType('percent');
    setDeliveryCost(0.0);
    setDeliveryInput('0.00');
    setActiveOrderId(null);
    setActiveOrderVersion(null);
    setActiveOrderRef(null);
    setActiveOrderClientTxId(null);
    setActiveOrderRounds([]);
    setShowRoundsPanel(false);
    setFullInvoiceData(null);
    setTableAllergens([]);
    setEditingLineKey(null);
  }, []);

  const handleConfirmCancelTable = async () => {
    if (!canCancelTable) {
      showPosToast('🔒 Solo Administrador, Responsable de Sala o Jefe de Cocina pueden anular una mesa.', 'error', 3200);
      return;
    }
    const finalReason =
      cancelTableModal.reason === 'Otro'
        ? cancelTableModal.customReason.trim()
        : cancelTableModal.reason;

    if (!finalReason) {
      showPosToast('Indica el motivo de la anulación.', 'error', 2600);
      return;
    }

    setCancelTableModal((prev) => ({ ...prev, submitting: true }));
    const cancelledLabel = activeTableRefId ? tableId : 'Cuenta abierta';
    const targetOrderId = activeOrderId;
    const targetTableRefId = activeTableRefId;
    const sentItems = cart.filter((i) => Number(i.sent_qty || 0) > 0);
    const nowIso = new Date().toISOString();

    try {
      if (
        targetOrderId &&
        !String(targetOrderId).startsWith('offline-') &&
        !String(targetOrderId).startsWith('local-')
      ) {
        const { error } = await supabase
          .from('orders')
          .update({
            status: 'cancelled',
            cancelled_at: nowIso,
            cancelled_by_staff_id: activeStaff?.id || null,
            cancelled_by_staff_name: activeStaff?.name || null,
            void_reason: finalReason,
          })
          .eq('id', targetOrderId);
        if (error) throw error;
      }

      if (targetTableRefId && tableDraftsRef.current[targetTableRefId]) {
        delete tableDraftsRef.current[targetTableRefId];
        idbSet('bachan_pos_table_drafts_v1', tableDraftsRef.current);
      }

      if (sentItems.length > 0 && getPrintSettings().autoPrintKitchen) {
        try {
          printKitchenTicket(
            {
              id: targetOrderId || `cancel-${Date.now()}`,
              table_id: cancelledLabel,
              diners_count: dinersCount,
              staff_name: activeStaff?.name || 'TPV',
              created_at: nowIso,
            },
            {
              brandName,
              itemsOverride: sentItems.map((it) => ({
                ...it,
                quantity: Number(it.sent_qty || it.quantity || 1),
                name: `[ANULAR] ${it.name}`,
              })),
              notesOverride: `⛔ ANULACIÓN DE MESA · Motivo: ${finalReason}`,
            }
          );
          setPrintHistory(getPrintHistory());
        } catch {
          // No bloquear anulación si falla la impresión
        }
      }

      setOpenOrdersList((prev) =>
        prev.filter(
          (o) =>
            o.id !== targetOrderId &&
            (!targetTableRefId || o.table_ref_id !== targetTableRefId)
        )
      );

      setCancelTableModal({ open: false, reason: 'Error de toma', customReason: '', submitting: false });
      resetActiveTicketToBar();
      setShowMobileCart(false);
      fetchOpenOrders(true);
      showPosToast(`✅ ${cancelledLabel} anulada correctamente.`, 'success', 3000);
    } catch (err) {
      setCancelTableModal((prev) => ({ ...prev, submitting: false }));
      showPosToast(`Error al anular mesa: ${err.message || 'revisa la conexión'}`, 'error', 3500);
    }
  };

  const handleSelectQuickBar = useCallback(() => {
    resetActiveTicketToBar();
    showPosToast('⚡ Modo Barra Rápida activo (cobro directo sin abrir mesa).', 'info', 2200);
  }, [resetActiveTicketToBar, showPosToast]);

  const tableDraftsRef = useRef({});

  useEffect(() => {
    idbGet('bachan_pos_table_drafts_v1', {}).then((saved) => {
      if (saved && typeof saved === 'object') {
        tableDraftsRef.current = saved;
      }
    });
  }, []);

  const preserveCurrentTableDraft = useCallback(() => {
    if (!activeTableRefId) return;
    if (cart.length === 0) {
      if (tableDraftsRef.current[activeTableRefId]) {
        delete tableDraftsRef.current[activeTableRefId];
        idbSet('bachan_pos_table_drafts_v1', tableDraftsRef.current);
      }
      return;
    }
    const draftTotal = cart.reduce(
      (sum, item) => sum + Number(item.price || 0) * Number(item.quantity || 1),
      0
    );
    const draftPayload = {
      cart,
      customerName,
      dinersCount,
      orderNotes,
      discountValue,
      discountType,
      tableAllergens,
      tableId,
      channel,
      total: draftTotal,
      updatedAt: new Date().toISOString(),
    };
    tableDraftsRef.current[activeTableRefId] = draftPayload;
    idbSet('bachan_pos_table_drafts_v1', tableDraftsRef.current);

    if (!activeOrderId) {
      const localDraftId = `local-${activeTableRefId}`;
      const localOrderObj = {
        id: localDraftId,
        table_id: tableId,
        table_ref_id: activeTableRefId,
        diners_count: dinersCount,
        customer_name: customerName || null,
        notes: orderNotes || null,
        items: cart,
        total: draftTotal,
        channel,
        status: 'pending',
        created_at: draftPayload.updatedAt,
        updated_at: draftPayload.updatedAt,
        is_local_draft: true,
      };
      setOpenOrdersList((prev) => [
        localOrderObj,
        ...prev.filter((o) => o.id !== localDraftId && o.table_ref_id !== activeTableRefId),
      ]);
    }
  }, [
    activeTableRefId,
    activeOrderId,
    cart,
    customerName,
    dinersCount,
    orderNotes,
    discountValue,
    discountType,
    tableAllergens,
    tableId,
    channel,
  ]);

  const handleSelectFreeTable = useCallback((table, diners = 2) => {
    preserveCurrentTableDraft();
    const savedDraft = tableDraftsRef.current[table.id];
    const carryFromQuickBar = !activeTableRefId && !activeOrderId && cart.length > 0 ? cart : null;

    const nextChannel = table.zone === 'bar' ? 'bar' : 'local';
    setCart(savedDraft?.cart || carryFromQuickBar || []);
    setCustomerName(savedDraft?.customerName || '');
    setSelectedCustomerObj(null);
    setChannel(nextChannel);
    setTableId(table.label);
    setActiveTableRefId(table.id);
    setDinersCount(savedDraft?.dinersCount || Math.max(1, Number(diners) || 2));
    setOrderNotes(savedDraft?.orderNotes || '');
    setDiscountValue(savedDraft?.discountValue || 0);
    setDiscountType(savedDraft?.discountType || 'percent');
    setDeliveryCost(0.0);
    setDeliveryInput('0.00');
    setActiveOrderId(null);
    setActiveOrderVersion(null);
    setActiveOrderRef(null);
    setActiveOrderClientTxId(generateUUID());
    setActiveOrderRounds([]);
    setShowRoundsPanel(false);
    setTableAllergens(savedDraft?.tableAllergens || []);
    showPosToast(`🍽️ ${table.label} seleccionada (${savedDraft?.dinersCount || diners} pax).`, 'info', 2200);
  }, [preserveCurrentTableDraft, activeTableRefId, activeOrderId, cart, showPosToast]);

  const loadOpenOrder = useCallback((order, matchedTable = null) => {
    preserveCurrentTableDraft();
    const normalizedItems = (Array.isArray(order.items) ? order.items : []).map((it) => {
      const lid = it.line_id || it.cartId || (it.modifier ? `${it.id}-${it.modifier}` : it.id) || generateUUID();
      return {
        ...it,
        cartId: lid,
        line_id: lid,
        quantity: Number(it.quantity || 1),
        sent_qty: Number(it.sent_qty ?? (order.status === 'pending' ? 0 : it.quantity || 0)),
        price: Number(it.price || 0),
        cost: Number(it.cost || 0),
      };
    });
    const orderChannel = order.channel || (String(order.table_id || '').toLowerCase().includes('delivery')
      ? 'delivery'
      : String(order.table_id || '').toLowerCase().includes('take')
        ? 'takeaway'
        : String(order.table_id || '').toLowerCase().includes('barra')
          ? 'bar'
          : 'local');

    setCart(normalizedItems);
    setCustomerName(order.customer_name || '');
    setSelectedCustomerObj(null);
    setChannel(orderChannel);
    setTableId(matchedTable?.label || order.table_id || 'Local');
    setActiveTableRefId(order.table_ref_id || matchedTable?.id || null);
    setDinersCount(Math.max(1, Number(order.diners_count || 1)));
    setOrderNotes(order.notes || '');
    setDiscountValue(Number(order.discount_amount_input || 0));
    setDiscountType(order.discount_type || 'percent');
    const savedDelivery = orderChannel === 'delivery' ? Number(order.delivery_cost || 0) : 0;
    setDeliveryCost(savedDelivery);
    setDeliveryInput(savedDelivery.toFixed(2));
    setActiveOrderId(order.is_local_draft ? null : order.id);
    setActiveOrderVersion(order.version ?? null);
    setActiveOrderRef(order.order_ref || null);
    setActiveOrderClientTxId(order.client_tx_id || generateUUID());
    setTableAllergens(normalizeAllergenList(order.customer_allergens));
    setShowRoundsPanel(false);
    setShowTableMap(false);
    if (!order.is_local_draft) {
      fetchOrderRounds(order.id);
    } else {
      setActiveOrderRounds([]);
    }
  }, [preserveCurrentTableDraft, fetchOrderRounds]);

  const handleSeatReservation = useCallback(
    (resv, tableObj) => {
      const targetTable = tableObj || null;
      const nextChannel = targetTable ? (targetTable.zone === 'bar' ? 'bar' : 'local') : 'local';
      setCart([]);
      setCustomerName(resv.customer_name || '');
      setSelectedCustomerObj(null);
      setChannel(nextChannel);
      setTableId(targetTable ? targetTable.label : 'Local');
      setActiveTableRefId(targetTable ? targetTable.id : null);
      setDinersCount(Math.max(1, Number(resv.diners_count) || 2));
      setOrderNotes(resv.notes || '');
      setDiscountValue(0);
      setDiscountType('percent');
      setDeliveryCost(0.0);
      setDeliveryInput('0.00');
      setActiveOrderId(null);
      setActiveOrderVersion(null);
      setActiveOrderRef(null);
      setActiveOrderClientTxId(generateUUID());
      setActiveOrderRounds([]);
      setShowRoundsPanel(false);
      setFullInvoiceData(null);
      const resvAllergies = normalizeAllergenList(resv.allergies);
      setTableAllergens(resvAllergies);
      showPosToast(
        `🍽️ Reserva sentada: ${resv.customer_name} (${resv.diners_count} pax${targetTable ? ` · ${targetTable.label}` : ''})${resvAllergies.length > 0 ? ` · ⚠️ ${resvAllergies.length} alergia(s)` : ''}`,
        'success',
        4000
      );
    },
    [showPosToast]
  );

  const handleOpenTableMapClick = async () => {
    fetchOpenOrders(true);
    setShowTableMap(true);
  };

  const handleChannelChange = (nextChannel, customLabel = null) => {
    setChannel(nextChannel);
    if (nextChannel === 'delivery') {
      setActiveTableRefId(null);
      setTableId(customLabel || 'Delivery');
      if (deliveryCost <= 0) {
        setDeliveryCost(3.0);
        setDeliveryInput('3.00');
      }
    } else {
      setDeliveryCost(0.0);
      setDeliveryInput('0.00');
      if (nextChannel === 'takeaway') {
        setActiveTableRefId(null);
        setTableId(customLabel || 'Take-Away');
      } else if (nextChannel === 'bar' && !activeTableRefId) {
        setTableId(customLabel || 'Barra Rápida');
      } else if (customLabel) {
        setTableId(customLabel);
      }
    }
  };

  const handleTableSelectChange = (val) => {
    if (val === '__QUICK_BAR__') {
      handleChannelChange('bar', 'Barra Rápida');
      return;
    }
    if (val === '__TAKEAWAY__') {
      handleChannelChange('takeaway', 'Take-Away');
      return;
    }
    if (val === '__DELIVERY__') {
      handleChannelChange('delivery', 'Delivery');
      return;
    }
    const foundTable = restaurantTables.find((t) => t.id === val);
    if (!foundTable) return;
    const existingOpen = openOrdersList.find((o) => o.table_ref_id === foundTable.id);
    if (existingOpen && existingOpen.id !== activeOrderId) {
      loadOpenOrder(existingOpen, foundTable);
      showPosToast(`Cuenta abierta de ${foundTable.label} cargada.`, 'info', 2500);
      return;
    }
    setActiveTableRefId(foundTable.id);
    setTableId(foundTable.label);
    setChannel(foundTable.zone === 'bar' ? 'bar' : 'local');
    setDeliveryCost(0.0);
    setDeliveryInput('0.00');
  };

  const effectiveOrderAllergens = useMemo(() => {
    return Array.from(
      new Set([
        ...(Array.isArray(tableAllergens) ? tableAllergens : []),
        ...(Array.isArray(excludedAllergens) ? excludedAllergens : []),
        ...(Array.isArray(customerAllergenIds) ? customerAllergenIds : []),
      ])
    );
  }, [tableAllergens, excludedAllergens, customerAllergenIds]);

  const holdItems = useMemo(
    () => cart.filter((it) => it.course === 'hold' && Number(it.quantity || 0) > Number(it.sent_qty || 0)),
    [cart]
  );
  const holdUnitsCount = useMemo(
    () => holdItems.reduce((s, it) => s + Math.max(0, Number(it.quantity || 0) - Number(it.sent_qty || 0)), 0),
    [holdItems]
  );

  const subtotal = Number(
    cart.reduce((sum, item) => (item.is_comp ? sum : sum + (Number(item.price) || 0) * item.quantity), 0)
  );
  const calculatedDiscount = discountType === 'percent'
    ? Number(subtotal * (Number(discountValue) / 100))
    : Number(discountValue);
  const effectiveDeliveryCost = channel === 'delivery' ? Number(deliveryCost || 0) : 0;
  const cartTotal = Math.max(0, subtotal - calculatedDiscount + effectiveDeliveryCost);
  const taxCalc = useMemo(
    () => computeOrderTaxBreakdown(cart, channel, calculatedDiscount, effectiveDeliveryCost, tpvTaxRatePct),
    [cart, channel, calculatedDiscount, effectiveDeliveryCost, tpvTaxRatePct]
  );
  const dynamicTaxAmount = taxCalc.totalQuota;
  const taxBreakdown = taxCalc.breakdown;

  const unsentItemsDelta = useMemo(() => {
    const out = [];
    for (const item of cart) {
      if (item.course === 'hold') continue;
      const delta = Math.max(0, Number(item.quantity || 0) - Number(item.sent_qty || 0));
      if (delta > 0) {
        out.push({
          line_id: item.line_id || item.cartId,
          id: item.id,
          name: item.name,
          quantity: delta,
          price: Number(item.price || 0),
          cost: Number(item.cost || 0),
          modifier: item.modifier || null,
          course: item.course || 'mains',
          item_note: item.item_note || null,
          is_comp: Boolean(item.is_comp),
          comp_reason: item.comp_reason || null,
          allergens: normalizeAllergenList(item.allergens),
          recipe_id: item.recipe_id || null,
          ingredient_id: item.ingredient_id || null,
          quantity_multiplier: item.quantity_multiplier || 1,
        });
      }
    }
    return out;
  }, [cart]);

  const unsentUnitsCount = useMemo(
    () => unsentItemsDelta.reduce((sum, i) => sum + Number(i.quantity || 0), 0),
    [unsentItemsDelta]
  );

  const serializeCartItems = useCallback(
    (sourceCart = cart) =>
      sourceCart.map((i) => ({
        line_id: i.line_id || i.cartId || generateUUID(),
        cartId: i.line_id || i.cartId,
        id: i.id,
        name: i.name,
        quantity: Number(i.quantity || 1),
        sent_qty: Number(i.sent_qty || 0),
        price: Number(i.price || 0),
        cost: Number(i.cost || 0),
        modifier: i.modifier || null,
        course: i.course || 'mains',
        item_note: i.item_note || null,
        is_comp: Boolean(i.is_comp),
        comp_reason: i.comp_reason || null,
        allergens: normalizeAllergenList(i.allergens),
        recipe_id: i.recipe_id || null,
        ingredient_id: i.ingredient_id || null,
        quantity_multiplier: i.quantity_multiplier || 1,
        tax_category: i.tax_category || 'food_standard',
        applied_tax_rate: resolveItemTaxRate(i.tax_category || 'food_standard', channel, tpvTaxRatePct),
      })),
    [cart, channel, tpvTaxRatePct]
  );

  const updateCartLineMeta = (lineKey, patch) => {
    setCart((prev) =>
      prev.map((item) =>
        (item.line_id || item.cartId) === lineKey ? { ...item, ...patch } : item
      )
    );
  };

  const handleReleaseHoldItems = async () => {
    if (holdItems.length === 0 || isProcessing) return;
    const releasedCart = cart.map((it) =>
      it.course === 'hold' ? { ...it, course: it.prev_course || 'mains' } : it
    );
    setCart(releasedCart);
    await handleSaveOrder('march', null, null, releasedCart);
  };

  const handleSaveOrder = async (action, method = null, customPayments = null, overrideCart = null) => {
    const isCharge = action === 'charge';
    const workingCart = Array.isArray(overrideCart) ? overrideCart : cart;

    if (workingCart.length === 0) {
      showPosToast('Añade al menos un producto antes de continuar.', 'warning');
      return;
    }

    const activeDelta = workingCart
      .filter((item) => item.course !== 'hold')
      .map((item) => ({
        ...item,
        delta: Math.max(0, Number(item.quantity || 0) - Number(item.sent_qty || 0)),
      }))
      .filter((i) => i.delta > 0);
    const heldForKitchen = workingCart.filter(
      (item) => item.course === 'hold' && Number(item.quantity || 0) > Number(item.sent_qty || 0)
    );

    if (!isCharge && activeDelta.length === 0 && heldForKitchen.length === 0) {
      showPosToast('Todos los platos de esta mesa ya están marchados a cocina.', 'info');
      return;
    }

    setIsProcessing(true);

    const finalCustomerName =
      customerName.trim() ||
      (activeTableRefId ? tableId : channel === 'delivery' ? 'Cliente Delivery' : channel === 'takeaway' ? 'Take-Away' : 'Mostrador');
    const serializedItems = serializeCartItems(workingCart);
    const orderClientTxId = activeOrderClientTxId || generateUUID();
    const isOfflineCreatedOrder = String(activeOrderId || '').startsWith('offline-');
    const cleanTableRefId = activeTableRefId && !String(activeTableRefId).startsWith('local-')
      ? activeTableRefId
      : null;

    if (!isCharge) {
      // ── MARCHAR RONDA INCREMENTAL A COCINA (atómico + idempotente + offline-ready) ──
      const roundClientTxId = generateUUID();
      const rpcParams = {
        p_order_id: !isOfflineCreatedOrder ? activeOrderId : null,
        p_expected_version: !isOfflineCreatedOrder ? activeOrderVersion : null,
        p_table_ref_id: cleanTableRefId,
        p_table_label: tableId || 'Local',
        p_channel: channel,
        p_diners_count: Math.max(1, Number(dinersCount) || 1),
        p_customer_name: finalCustomerName,
        p_customer_id: selectedCustomerObj?.id || null,
        p_customer_phone: selectedCustomerObj?.phone || null,
        p_items: serializedItems,
        p_notes: orderNotes.trim() || null,
        p_discount_amount: calculatedDiscount,
        p_discount_amount_input: discountValue,
        p_discount_type: discountType,
        p_delivery_cost: effectiveDeliveryCost,
        p_tax_rate_pct: tpvTaxRatePct,
        p_staff_id: activeStaff?.id || null,
        p_staff_name: activeStaff?.name || null,
        p_order_client_tx_id: orderClientTxId,
        p_round_client_tx_id: roundClientTxId,
        p_customer_allergens: effectiveOrderAllergens,
      };

      const commitMarchOffline = async () => {
        const nextRoundNum = activeOrderRounds.length + 1;
        const offlineOrderId = activeOrderId || `offline-${orderClientTxId.slice(0, 8)}`;
        const offlineRef = activeOrderRef || `OFF-${orderClientTxId.slice(0, 4).toUpperCase()}`;
        const updatedItems = serializedItems.map((it) => ({ ...it, sent_qty: it.quantity }));

        const localOrder = {
          id: offlineOrderId,
          client_tx_id: orderClientTxId,
          order_ref: offlineRef,
          table_ref_id: activeTableRefId,
          table_id: tableId || 'Local',
          channel,
          diners_count: Math.max(1, Number(dinersCount) || 1),
          customer_name: finalCustomerName,
          total: cartTotal,
          tax_amount: dynamicTaxAmount,
          discount_amount: calculatedDiscount,
          discount_amount_input: discountValue,
          discount_type: discountType,
          delivery_cost: effectiveDeliveryCost,
          items: updatedItems,
          notes: orderNotes.trim() || null,
          status: 'open',
          opened_at: new Date().toISOString(),
          last_round_at: new Date().toISOString(),
          staff_id: activeStaff?.id || null,
          staff_name: activeStaff?.name || null,
          _offlinePending: true,
        };

        const { queue } = await enqueueOfflineOp({
          type: 'MARCH_ROUND',
          clientTxId: roundClientTxId,
          summary: `Marchar ${tableId} · R${nextRoundNum} (${unsentUnitsCount} uds)`,
          payload: { ...rpcParams, _offlineLocalOnly: true },
        });
        setOutboxQueue(queue);

        const nextOpen = [
          localOrder,
          ...openOrdersList.filter((o) => o.id !== offlineOrderId && (!activeTableRefId || o.table_ref_id !== activeTableRefId)),
        ];
        setOpenOrdersList(nextOpen);
        await idbSet(OFFLINE_KEYS.OPEN_ORDERS, nextOpen);

        const localRound = {
          id: `offline-round-${roundClientTxId.slice(0, 8)}`,
          round_number: nextRoundNum,
          items_delta: unsentItemsDelta,
          notes: orderNotes.trim() || null,
          staff_name: activeStaff?.name || null,
          printed_at: new Date().toISOString(),
        };

        setActiveOrderId(offlineOrderId);
        setActiveOrderRef(offlineRef);
        setActiveOrderClientTxId(orderClientTxId);
        setCart(updatedItems);
        setActiveOrderRounds((prev) => [...prev, localRound]);
        setOrderNotes('');

        if (getPrintSettings().autoPrintKitchen) {
          try {
            printKitchenTicket(localOrder, {
              brandName,
              roundNumber: nextRoundNum,
              itemsOverride: unsentItemsDelta,
              notesOverride: localRound.notes,
            });
            setPrintHistory(getPrintHistory());
          } catch {
            // No bloquear operativa si falla impresión
          }
        }
        showPosToast(
          `🟠 Ronda ${nextRoundNum} marchada en Modo Contingencia (${queue.length} pend.). Comanda enviada a impresora.`,
          'warning',
          5000
        );
      };

      try {
        if (!navigator.onLine) {
          await commitMarchOffline();
          return;
        }

        const { data, error } = await supabase.rpc('march_order_round', rpcParams);
        if (error) {
          if (isNetworkError(error)) {
            await commitMarchOffline();
            return;
          }
          throw error;
        }

        if (data?.conflict && data?.current_order) {
          showPosToast('⚠️ La mesa fue editada en otro dispositivo. Se ha recargado la última versión.', 'warning', 5500);
          loadOpenOrder(data.current_order);
          fetchOpenOrders(true);
          return;
        }

        if (!data?.ok || !data?.order) {
          throw new Error(data?.error || 'No se pudo marchar la ronda');
        }

        const savedOrder = data.order;
        const savedRound = data.round;
        const deltaToPrint = Array.isArray(data.items_delta) && data.items_delta.length > 0
          ? data.items_delta
          : unsentItemsDelta;

        const nextItems = (Array.isArray(savedOrder.items) ? savedOrder.items : []).map((it) => {
          const lid = it.line_id || it.cartId || it.id;
          return { ...it, cartId: lid, line_id: lid };
        });

        setActiveOrderId(savedOrder.id);
        setActiveOrderVersion(savedOrder.version ?? 1);
        setActiveOrderRef(savedOrder.order_ref || null);
        setActiveOrderClientTxId(savedOrder.client_tx_id || orderClientTxId);
        setCart(nextItems);
        setOrderNotes('');
        if (savedRound) {
          setActiveOrderRounds((prev) => [...prev.filter((r) => r.id !== savedRound.id), savedRound]);
        }

        if (getPrintSettings().autoPrintKitchen) {
          try {
            printKitchenTicket(savedOrder, {
              brandName,
              roundNumber: savedRound?.round_number || 1,
              itemsOverride: deltaToPrint,
              holdItemsOverride: heldForKitchen,
              customerAllergens: effectiveOrderAllergens,
              notesOverride: savedRound?.notes || orderNotes.trim() || null,
            });
            setPrintHistory(getPrintHistory());
          } catch {
            // No bloquear operativa si falla impresión
          }
        }

        fetchOpenOrders(true);
        showPosToast(
          `👨‍🍳 ${savedRound?.round_number > 1 ? `Ampliación Ronda ${savedRound.round_number}` : 'Ronda 1'} marchada en ${savedOrder.table_id} (${deltaToPrint.reduce((s, i) => s + Number(i.quantity || 0), 0)} uds nuevas).`,
          'success'
        );
      } catch (err) {
        if (isNetworkError(err)) {
          await commitMarchOffline();
        } else {
          console.error('❌ Error en march_order_round:', err);
          showPosToast(`Error al marchar ronda: ${err.message}`, 'error', 5500);
        }
      } finally {
        setIsProcessing(false);
      }
      return;
    }

    // ── COBRAR Y CERRAR TICKET (numeración fiscal SOLO aquí + pagos mixtos + stock pendiente + offline-ready) ──
    const closeClientTxId = activeOrderClientTxId || generateUUID();
    const soldAtIso = new Date().toISOString();
    const normalizedPayments = Array.isArray(customPayments) && customPayments.length > 0
      ? customPayments.map((p) => ({
          method: p.method || 'cash',
          amount: Math.round(Number(p.amount || 0) * 100) / 100,
          tendered_amount: p.tendered_amount ? Math.round(Number(p.tendered_amount) * 100) / 100 : null,
          change_given: Math.round(Number(p.change_given || 0) * 100) / 100,
          client_tx_id: p.client_tx_id || generateUUID(),
        }))
      : [
          {
            method: method || 'cash',
            amount: Math.round(cartTotal * 100) / 100,
            tendered_amount:
              method === 'cash' && Number(cashTendered) > 0
                ? Math.round(Number(cashTendered) * 100) / 100
                : null,
            change_given:
              method === 'cash' && Number(cashTendered) > cartTotal
                ? Math.round((Number(cashTendered) - cartTotal) * 100) / 100
                : 0,
            client_tx_id: generateUUID(),
          },
        ];

    const distinctMethods = Array.from(new Set(normalizedPayments.map((p) => p.method)));
    const resolvedMethod = distinctMethods.length > 1 ? 'mixed' : distinctMethods[0] || method || 'cash';

    const closeParams = {
      p_order_id: !isOfflineCreatedOrder ? activeOrderId : null,
      p_expected_version: !isOfflineCreatedOrder ? activeOrderVersion : null,
      p_table_ref_id: cleanTableRefId,
      p_table_label: tableId || 'Barra Rápida',
      p_channel: channel,
      p_diners_count: Math.max(1, Number(dinersCount) || 1),
      p_customer_name: finalCustomerName,
      p_customer_id: selectedCustomerObj?.id || null,
      p_customer_phone: selectedCustomerObj?.phone || null,
      p_items: serializedItems,
      p_notes: orderNotes.trim() || null,
      p_discount_amount: calculatedDiscount,
      p_discount_amount_input: discountValue,
      p_discount_type: discountType,
      p_delivery_cost: effectiveDeliveryCost,
      p_tax_rate_pct: tpvTaxRatePct,
      p_payment_method: resolvedMethod,
      p_staff_id: activeStaff?.id || null,
      p_staff_name: activeStaff?.name || null,
      p_client_tx_id: closeClientTxId,
      p_sold_at: soldAtIso,
      p_payments: normalizedPayments,
      p_cash_session_id: cashOpenSession?.id || null,
      p_invoice_type: fullInvoiceData ? 'full' : 'simplified',
      p_customer_tax_id: fullInvoiceData?.customer_tax_id || null,
      p_customer_fiscal_name: fullInvoiceData?.customer_fiscal_name || null,
      p_customer_fiscal_address: fullInvoiceData?.customer_fiscal_address || null,
      p_tax_breakdown: taxBreakdown,
      p_customer_allergens: effectiveOrderAllergens,
    };

    const commitCloseOffline = async () => {
      const tempTicket = `OFF-${closeClientTxId.slice(0, 4).toUpperCase()}`;
      const localClosedOrder = {
        id: activeOrderId || `offline-${closeClientTxId.slice(0, 8)}`,
        client_tx_id: closeClientTxId,
        ticket_number: tempTicket,
        table_ref_id: activeTableRefId,
        table_id: tableId || 'Barra Rápida',
        channel,
        diners_count: Math.max(1, Number(dinersCount) || 1),
        customer_name: finalCustomerName,
        total: cartTotal,
        tax_amount: dynamicTaxAmount,
        tax_breakdown: taxBreakdown,
        invoice_type: fullInvoiceData ? 'full' : 'simplified',
        customer_tax_id: fullInvoiceData?.customer_tax_id || null,
        customer_fiscal_name: fullInvoiceData?.customer_fiscal_name || null,
        customer_fiscal_address: fullInvoiceData?.customer_fiscal_address || null,
        discount_amount: calculatedDiscount,
        delivery_cost: effectiveDeliveryCost,
        items: serializedItems,
        notes: orderNotes.trim() || null,
        status: 'completed',
        payment_method: resolvedMethod,
        payments_summary: normalizedPayments,
        sold_at: soldAtIso,
        created_at: soldAtIso,
        staff_id: activeStaff?.id || null,
        staff_name: activeStaff?.name || null,
        _offlinePending: true,
      };

      const { queue } = await enqueueOfflineOp({
        type: 'CLOSE_ORDER',
        clientTxId: closeClientTxId,
        summary: `Cobro ${tableId} · ${cartTotal.toFixed(2)}€ (${method})`,
        payload: { ...closeParams, _offlineLocalOnly: true },
      });
      setOutboxQueue(queue);

      // Retirar de cuentas abiertas locales
      const nextOpen = openOrdersList.filter(
        (o) => o.id !== activeOrderId && (!activeTableRefId || o.table_ref_id !== activeTableRefId)
      );
      setOpenOrdersList(nextOpen);
      await idbSet(OFFLINE_KEYS.OPEN_ORDERS, nextOpen);

      setLastSavedOrder(localClosedOrder);
      setSaleSuccess(true);
      if (getPrintSettings().autoPrintKitchen && unsentItemsDelta.length > 0) {
        try {
          printKitchenTicket(localClosedOrder, {
            brandName,
            roundNumber: activeOrderRounds.length + 1,
            itemsOverride: unsentItemsDelta,
          });
          setPrintHistory(getPrintHistory());
        } catch {
          // No bloquear cobro si falla impresión
        }
      }
      if (getPrintSettings().autoPrintReceipt) {
        try {
          printCustomerReceipt(localClosedOrder, { businessConfig, brandName, taxRatePct: tpvTaxRatePct });
        } catch {
          // No bloquear cobro si falla impresión
        }
      }
      resetActiveTicketToBar();
      showPosToast(
        `🟠 Venta cobrada en Modo Contingencia (${queue.length} pend.). Se asignará ticket definitivo al volver Internet.`,
        'warning',
        5500
      );
    };

    try {
      if (!navigator.onLine) {
        await commitCloseOffline();
        return;
      }

      const { data, error } = await supabase.rpc('close_pos_order', closeParams);
      if (error) {
        if (isNetworkError(error)) {
          await commitCloseOffline();
          return;
        }
        throw error;
      }

      if (data?.conflict && data?.current_order) {
        setShowCheckout(false);
        showPosToast('⚠️ La mesa fue modificada desde otro dispositivo. Revisa la cuenta actualizada antes de cobrar.', 'warning', 5500);
        loadOpenOrder(data.current_order);
        fetchOpenOrders(true);
        return;
      }

      if (!data?.ok || !data?.order) {
        throw new Error(data?.error || 'No se pudo cerrar el ticket');
      }

      const closedOrder = data.order;
      const unsentDelta = Array.isArray(data.unsent_delta) ? data.unsent_delta : [];

      setLastSavedOrder(closedOrder);
      setSaleSuccess(true);
      fetchTicketSeq();
      fetchOpenOrders(true);

      if (getPrintSettings().autoPrintKitchen && unsentDelta.length > 0) {
        try {
          printKitchenTicket(closedOrder, {
            brandName,
            roundNumber: data.round?.round_number || activeOrderRounds.length + 1,
            itemsOverride: unsentDelta,
          });
          setPrintHistory(getPrintHistory());
        } catch {
          // No bloquear cobro si falla impresión
        }
      }
      if (getPrintSettings().autoPrintReceipt) {
        try {
          printCustomerReceipt(closedOrder, { businessConfig, brandName, taxRatePct: tpvTaxRatePct });
        } catch {
          // No bloquear cobro si falla impresión
        }
      }

      resetActiveTicketToBar();
    } catch (err) {
      if (isNetworkError(err)) {
        await commitCloseOffline();
      } else {
        console.error('❌ ERROR CRÍTICO EN close_pos_order:', err);
        showPosToast(`Error al cobrar ticket: ${err.message}`, 'error', 6000);
      }
    } finally {
      setIsProcessing(false);
    }
  };

  const handleQuickReprintLastKitchen = () => {
    const lastKitchen = getLastPrintByKind('kitchen') || printHistory[0];
    if (!lastKitchen) {
      showPosToast('Aún no hay impresiones recientes en este dispositivo.', 'info');
      return;
    }
    reprintFromHistory(lastKitchen);
    showPosToast(`🖨️ Reimprimiendo copia: ${lastKitchen.label}`, 'success', 2600);
  };

  // 4. FILTERS & GRID
  useEffect(() => {
    console.log('🎯 TPV: Categoría activa seleccionada:', activeCategory);
    console.log('📊 TPV: Total productos en memoria:', products.length);
  }, [activeCategory, products]);

  useEffect(() => {
    setActiveSubcategory('ALL');
  }, [activeCategory]);

  const activeCategoryObj = useMemo(
    () => activeCategories.find((c) => String(c.id) === String(activeCategory)) || null,
    [activeCategories, activeCategory]
  );

  const activeCategorySubs = useMemo(() => {
    if (!activeCategoryObj?.has_subcategories) return [];
    return (menuSubcategories || [])
      .filter((s) => s.is_active && String(s.menu_category_id) === String(activeCategoryObj.id))
      .sort((a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0));
  }, [activeCategoryObj, menuSubcategories]);

  const hasUnclassifiedInActiveCat = useMemo(() => {
    if (!activeCategoryObj?.has_subcategories) return false;
    return visibleProducts.some(
      (p) => String(p.menu_category_id) === String(activeCategoryObj.id) && !p.subcategory_id
    );
  }, [activeCategoryObj, visibleProducts]);

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    if (q) {
      return visibleProducts.filter((p) => {
        const catName = activeCategories.find((c) => String(c.id) === String(p.menu_category_id))?.name || '';
        return (
          String(p.name || '').toLowerCase().includes(q) ||
          catName.toLowerCase().includes(q)
        );
      });
    }
    if (activeCategoryObj && /^(todos|destacados)$/i.test(String(activeCategoryObj.name || '').trim())) {
      return visibleProducts;
    }
    const inCat = visibleProducts.filter((p) => String(p.menu_category_id) === String(activeCategory));
    if (!activeCategoryObj?.has_subcategories || activeSubcategory === 'ALL') {
      return inCat;
    }
    if (activeSubcategory === 'UNCLASSIFIED') {
      return inCat.filter((p) => !p.subcategory_id);
    }
    return inCat.filter((p) => String(p.subcategory_id) === String(activeSubcategory));
  }, [visibleProducts, activeCategories, activeCategory, activeCategoryObj, activeSubcategory, productSearch]);

  const gridItems = Array(16).fill(null);
  const unplaced = [];
  filteredProducts.forEach(p => {
     const order = p.sort_order;
     if (order >= 0 && order < 16 && !gridItems[order]) {
        gridItems[order] = p;
     } else {
        unplaced.push(p);
     }
  });
  unplaced.forEach(p => {
     const firstEmpty = gridItems.findIndex(x => x === null);
     if (firstEmpty !== -1) gridItems[firstEmpty] = p;
  });
  const finalGrid = gridItems.map((item, index) => {
    return item || { id: `empty-${index}`, isEmpty: true, sort_order: index };
  });

  return (
    <div className="pos-app">
      
      {/* 1. SECCIÓN IZQUIERDA: CATÁLOGO */}
      <div className="pos-catalog-container">
        
        {/* HEADER / CATEGORÍAS */}
        <header className="pos-header">
          <div className="pos-header-top">
             <div className="pos-logo-wrapper">
                <ShoppingBag size={24} className="pos-logo-accent" />
                <h1 className="pos-logo-text">BaChan <span className="pos-logo-accent">POS</span></h1>
             </div>

             {/* Solo Móvil (< 768px): Indicador de mesa/cuenta activa + botón Mesas */}
             <div className="pos-mobile-table-controls">
                <button
                  type="button"
                  onClick={handleOpenTableMapClick}
                  className={`pos-mobile-table-pill ${activeTableRefId ? 'has-table' : ''}`}
                  title={t('tables.title')}
                >
                  <span>
                    {activeTableRefId
                      ? tableId
                      : channel === 'bar'
                      ? (isJa ? t('pos.channelBar') : 'Barra')
                      : 'Seleccionar mesa'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handleOpenTableMapClick}
                  className={`pos-open-orders-btn pos-open-orders-mobile ${openOrdersList.length > 0 ? 'has-orders' : ''}`}
                  title={t('tables.title')}
                >
                  <Utensils size={15} />
                  {openOrdersList.length > 0 && <div className="pos-order-count-badge">{openOrdersList.length}</div>}
                </button>
             </div>

             <div className="pos-header-actions">
                {/* Indicador Permanente de Red / Modo Contingencia Offline */}
                <button
                  type="button"
                  onClick={() => handleDrainOutbox(true)}
                  disabled={isSyncingOutbox}
                  className={`pos-net-pill ${!isOnline ? 'is-offline' : outboxQueue.length > 0 ? 'is-pending' : ''}`}
                  title={
                    !isOnline
                      ? 'Sin conexión a Internet. Las comandas y cobros se guardan localmente y se sincronizarán automáticamente.'
                      : outboxQueue.length > 0
                        ? `Hay ${outboxQueue.length} operación(es) pendientes de sincronizar. Pulsa para sincronizar ahora.`
                        : 'En línea y sincronizado con Supabase'
                  }
                >
                  {isSyncingOutbox ? (
                    <RefreshCw size={14} className="animate-spin" />
                  ) : isOnline ? (
                    <Wifi size={14} />
                  ) : (
                    <WifiOff size={14} />
                  )}
                  <span>
                    {!isOnline
                      ? `${t('pos.offline')} (${t('pos.pendingSync', { count: outboxQueue.length })})`
                      : outboxQueue.length > 0
                        ? `${isJa ? '同期' : 'Sincronizar'} (${t('pos.pendingSync', { count: outboxQueue.length })})`
                        : t('pos.online')}
                  </span>
                </button>

                {/* Botón Barra Rápida (1 toque para cobro directo sin abrir mesa) */}
                <button
                  type="button"
                  onClick={handleSelectQuickBar}
                  className={`pos-quickbar-btn ${channel === 'bar' && !activeTableRefId ? 'active' : ''}`}
                  title={t('pos.quickBar')}
                >
                  <Zap size={13} />
                  <span>{isJa ? t('pos.channelBar') : 'Barra'}</span>
                </button>

                {/* Botón Plano de Mesas y Cuentas Abiertas */}
                <button
                  type="button"
                  onClick={handleOpenTableMapClick}
                  className={`pos-open-orders-btn pos-open-orders-desktop ${openOrdersList.length > 0 ? 'has-orders' : ''}`}
                  title={t('tables.title')}
                >
                  <Utensils size={16} />
                  <span>{t('pos.tables')}</span>
                  {openOrdersList.length > 0 && <div className="pos-order-count-badge">{openOrdersList.length}</div>}
                </button>

                {/* Botón Reimprimir en 1 Toque + Menú Rápido (Comanda / Ticket / Cajón) */}
                <div className="pos-reprint-wrap">
                  <button
                    type="button"
                    className="pos-reprint-main"
                    onClick={handleQuickReprintLastKitchen}
                    title={t('pos.kitchenPrintNote')}
                  >
                    <RotateCcw size={14} />
                    <span>{t('pos.reprint')}</span>
                  </button>
                  <button
                    type="button"
                    className="pos-reprint-caret"
                    onClick={() => {
                      setPrintHistory(getPrintHistory());
                      setShowReprintMenu((prev) => !prev);
                    }}
                    aria-label="Más opciones de reimpresión"
                  >
                    <ChevronDown size={14} />
                  </button>

                  {showReprintMenu && (
                    <>
                      <div
                        style={{ position: 'fixed', inset: 0, zIndex: 250 }}
                        onClick={() => setShowReprintMenu(false)}
                      />
                      <div className="pos-reprint-dropdown">
                        <button
                          type="button"
                          className="pos-reprint-item"
                          onClick={() => {
                            setShowReprintMenu(false);
                            const lastK = getLastPrintByKind('kitchen');
                            if (lastK) {
                              reprintFromHistory(lastK);
                              showPosToast(`🖨️ Copia cocina: ${lastK.label}`, 'success', 2400);
                            } else {
                              showPosToast('No hay comandas recientes en caché.', 'info');
                            }
                          }}
                        >
                          <ChefHat size={15} /> Última Comanda Cocina
                        </button>
                        <button
                          type="button"
                          className="pos-reprint-item"
                          onClick={() => {
                            setShowReprintMenu(false);
                            const lastR = getLastPrintByKind('receipt');
                            if (lastR) {
                              reprintFromHistory(lastR);
                              showPosToast(`🖨️ Copia ticket: ${lastR.label}`, 'success', 2400);
                            } else {
                              showPosToast('No hay tickets recientes en caché.', 'info');
                            }
                          }}
                        >
                          <Printer size={15} /> Último Ticket Cliente
                        </button>
                        <button
                          type="button"
                          className="pos-reprint-item"
                          onClick={() => {
                            setShowReprintMenu(false);
                            printOpenDrawerPulse({ brandName, staffName: activeStaff?.name || '' });
                            showPosToast('🔓 Pulso de apertura de cajón enviado.', 'info', 2200);
                          }}
                        >
                          <Banknote size={15} /> Abrir Cajón Portamonedas
                        </button>

                        {printHistory.length > 0 && (
                          <>
                            <div className="pos-reprint-divider" />
                            <div style={{ fontSize: '0.68rem', fontWeight: 900, color: '#64748b', padding: '2px 10px', textTransform: 'uppercase' }}>
                              Últimas impresiones ({printHistory.length})
                            </div>
                            {printHistory.map((job) => (
                              <button
                                key={job.id}
                                type="button"
                                className="pos-reprint-item"
                                style={{ fontSize: '0.74rem' }}
                                onClick={() => {
                                  setShowReprintMenu(false);
                                  reprintFromHistory(job);
                                  showPosToast(`🖨️ Copia: ${job.label}`, 'success', 2400);
                                }}
                              >
                                {job.kind === 'kitchen' ? <ChefHat size={13} /> : <Printer size={13} />}
                                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                  {job.label}
                                </span>
                              </button>
                            ))}
                          </>
                        )}
                      </div>
                    </>
                  )}
                </div>

                {/* Fase 2: Controles de Servicio (Modo 86 / Agotado + Pausa Emergencia Carta QR) */}
                {canManageServiceControls && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setIs86Mode((prev) => {
                          const next = !prev;
                          showPosToast(
                            next
                              ? '🚫 Modo 86 activo: toca cualquier plato para marcarlo Agotado o Disponible.'
                              : '✅ Modo 86 desactivado. Vuelves al modo venta normal.',
                            next ? 'warning' : 'info',
                            3000
                          );
                          return next;
                        });
                      }}
                      className={`pos-86-btn ${is86Mode ? 'active' : ''}`}
                      title="Marcar platos agotados (86) o fijar tirada diaria en 1 toque"
                    >
                      <Ban size={13} />
                      <span>{is86Mode ? (isJa ? '86終了' : 'Salir 86') : '86'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleToggleQrPause}
                      disabled={togglingQrPause}
                      className={`pos-qr-btn ${qrOrderingPaused ? 'is-paused' : ''}`}
                      title={
                        qrOrderingPaused
                          ? t('pos.resumeQrBtn')
                          : t('pos.pauseQrBtn')
                      }
                    >
                      {qrOrderingPaused ? <PauseCircle size={13} /> : <QrCode size={13} />}
                      <span>{qrOrderingPaused ? t('pos.qrPaused') : 'QR'}</span>
                    </button>
                  </>
                )}

                {canManageCash ? (
                  <button
                    type="button"
                    onClick={() => setCashModal({ open: true, tab: cashOpenSession ? 'close' : 'open' })}
                    className="pos-allergen-btn"
                    style={{
                      background: cashOpenSession ? '#ecfdf5' : '#fff7ed',
                      color: cashOpenSession ? '#047857' : '#c2410c',
                      border: cashOpenSession ? '1.5px solid #a7f3d0' : '1.5px solid #fed7aa',
                    }}
                    title={t('cash.title')}
                  >
                    {cashOpenSession ? <LockOpen size={15} /> : <Lock size={15} />}
                    <span>{cashOpenSession ? (isJa ? '精算Z' : 'Arqueo Z') : t('pos.openCash')}</span>
                  </button>
                ) : (
                  <span
                    className="pos-allergen-btn"
                    style={{
                      background: cashOpenSession ? '#ecfdf5' : '#f1f5f9',
                      color: cashOpenSession ? '#047857' : '#64748b',
                      border: '1px solid #e2e8f0',
                      cursor: 'default',
                    }}
                    title={t('cash.title')}
                  >
                    {cashOpenSession ? <LockOpen size={14} /> : <Lock size={14} />}
                    <span>{cashOpenSession ? t('cash.sessionOpen') : t('cash.sessionClosed')}</span>
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setShowReservationsModal(true)}
                  className="pos-allergen-btn"
                  style={{
                    background: todayConfirmedCount > 0 ? '#fef3c7' : '#f8fafc',
                    color: todayConfirmedCount > 0 ? '#92400e' : '#334155',
                    border: todayConfirmedCount > 0 ? '1.5px solid #fcd34d' : '1.5px solid #e2e8f0',
                  }}
                  title={t('reservations.title')}
                >
                  <Calendar size={15} />
                  <span>{t('pos.reservations')}</span>
                  {todayConfirmedCount > 0 && (
                    <span className="pos-allergen-count" style={{ background: '#d97706', color: '#fff' }}>
                      {todayConfirmedCount}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setShowAllergenPanel(prev => !prev)}
                  className={`pos-allergen-btn ${showAllergenPanel || excludedAllergens.length > 0 ? 'active' : ''}`}
                  title={t('pos.allergensGuide')}
                >
                   <ShieldAlert size={16} />
                   <span>{t('pos.allergensGuide')}</span>
                   {excludedAllergens.length > 0 && (
                     <span className="pos-allergen-count">{excludedAllergens.length}</span>
                   )}
                </button>
                <button onClick={() => fetchProducts()} className="pos-icon-btn" title={t('common.refresh')}><RefreshCw size={15} className={loading ? 'animate-spin' : ''}/></button>
                <button onClick={() => setShowSettings(true)} className="pos-icon-btn" title={t('nav.settings')}><Settings size={15}/></button>
                {canSeeHome && (
                  <button onClick={() => navigate('/')} className="btn-dashboard">
                     <LayoutGrid size={14}/>
                     <span>{t('nav.home')}</span>
                  </button>
                )}
             </div>
          </div>
          <nav className="pos-category-nav">
             <div className={`pos-category-tabs ${mobileSearchOpen ? 'is-mobile-hidden' : ''}`}>
               {activeCategories.map(cat => (
                 <button
                   key={cat.id}
                   onClick={() => {
                     setActiveCategory(cat.id);
                     if (productSearch) setProductSearch('');
                   }}
                   className={`pos-category-tab ${!productSearch && String(activeCategory) === String(cat.id) ? 'active' : ''}`}
                 >
                    {translateCategory(cat.name)}
                 </button>
               ))}
             </div>

             {/* Buscador instantáneo de platos (fijo en iPad/PC, colapsable en móvil) */}
             <div
               className={`pos-search-box ${mobileSearchOpen ? 'is-mobile-expanded' : ''}`}
               style={{
                 display: 'inline-flex',
                 alignItems: 'center',
                 gap: '6px',
                 background: '#f1f5f9',
                 border: productSearch ? '1.5px solid #0f172a' : '1.5px solid #e2e8f0',
                 borderRadius: '12px',
                 padding: '0 10px',
                 height: '36px',
                 minWidth: '175px',
                 maxWidth: '240px',
                 flexShrink: 0,
               }}
             >
               <Search size={14} color="#64748b" />
               <input
                 ref={searchInputRef}
                 type="text"
                 value={productSearch}
                 onChange={(e) => setProductSearch(e.target.value)}
                 placeholder="Buscar plato..."
                 style={{
                   border: 'none',
                   background: 'transparent',
                   outline: 'none',
                   fontSize: '0.82rem',
                   fontWeight: 700,
                   color: '#0f172a',
                   width: '100%',
                 }}
               />
               {(productSearch || mobileSearchOpen) && (
                 <button
                   type="button"
                   onClick={() => {
                     setProductSearch('');
                     setMobileSearchOpen(false);
                   }}
                   aria-label="Limpiar búsqueda"
                   style={{ border: 'none', background: 'transparent', color: '#64748b', cursor: 'pointer', display: 'inline-flex', padding: 0 }}
                 >
                   <X size={14} />
                 </button>
               )}
             </div>

             {!mobileSearchOpen && (
               <button
                 type="button"
                 className="pos-search-toggle-mobile"
                 aria-label="Buscar plato"
                 onClick={() => {
                   setMobileSearchOpen(true);
                   setTimeout(() => searchInputRef.current?.focus(), 40);
                 }}
               >
                 <Search size={17} />
               </button>
             )}
          </nav>

          {/* SUB-BARRA HORIZONTAL DE SUBCATEGORÍAS (ej. BEBIDAS: Agua, Refrescos, Cerveza...) */}
          {!productSearch && activeCategoryObj?.has_subcategories && (activeCategorySubs.length > 0 || hasUnclassifiedInActiveCat) && (
            <div
              className="pos-subcategory-bar"
              role="tablist"
              aria-label={`Subcategorías de ${activeCategoryObj.name}`}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                padding: '6px 12px',
                overflowX: 'auto',
                overflowY: 'hidden',
                touchAction: 'pan-x',
                scrollbarWidth: 'none',
                borderBottom: '1px solid #e2e8f0',
                background: '#f8fafc',
                flexShrink: 0,
              }}
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeSubcategory === 'ALL'}
                onClick={() => setActiveSubcategory('ALL')}
                style={{
                  flex: '0 0 auto',
                  padding: '5px 12px',
                  borderRadius: '999px',
                  border: `1px solid ${activeSubcategory === 'ALL' ? '#0f172a' : '#cbd5e1'}`,
                  background: activeSubcategory === 'ALL' ? '#0f172a' : '#ffffff',
                  color: activeSubcategory === 'ALL' ? '#ffffff' : '#334155',
                  fontSize: '0.78rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                Todas
              </button>
              {activeCategorySubs.map((sub) => {
                const isSel = String(activeSubcategory) === String(sub.id);
                return (
                  <button
                    key={sub.id}
                    type="button"
                    role="tab"
                    aria-selected={isSel}
                    onClick={() => setActiveSubcategory(sub.id)}
                    style={{
                      flex: '0 0 auto',
                      padding: '5px 12px',
                      borderRadius: '999px',
                      border: `1px solid ${isSel ? '#0f172a' : '#cbd5e1'}`,
                      background: isSel ? '#0f172a' : '#ffffff',
                      color: isSel ? '#ffffff' : '#334155',
                      fontSize: '0.78rem',
                      fontWeight: 700,
                      cursor: 'pointer',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {sub.name}
                  </button>
                );
              })}
              {hasUnclassifiedInActiveCat && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeSubcategory === 'UNCLASSIFIED'}
                  onClick={() => setActiveSubcategory('UNCLASSIFIED')}
                  style={{
                    flex: '0 0 auto',
                    padding: '5px 12px',
                    borderRadius: '999px',
                    border: `1px solid ${activeSubcategory === 'UNCLASSIFIED' ? '#b45309' : '#fde68a'}`,
                    background: activeSubcategory === 'UNCLASSIFIED' ? '#b45309' : '#fffbeb',
                    color: activeSubcategory === 'UNCLASSIFIED' ? '#ffffff' : '#92400e',
                    fontSize: '0.78rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  Sin clasificar
                </button>
              )}
            </div>
          )}

          {/* CABECERA DE ALÉRGENOS (FILTRO DE EXCLUSIÓN + LEYENDA UE 1169/2011) */}
          {(showAllergenPanel || excludedAllergens.length > 0) && (
            <div className="pos-allergen-bar">
              <div className="pos-allergen-bar-top">
                <span className="pos-allergen-bar-label">
                  <ShieldAlert size={13} />
                  {excludedAllergens.length > 0
                    ? `Evitando (${excludedAllergens.length}): los platos incompatibles se atenúan`
                    : 'Pulsa alérgenos para marcar intolerancias del cliente:'}
                </span>
                <div className="pos-allergen-bar-controls">
                  <button
                    type="button"
                    className="pos-allergen-link"
                    onClick={() => setShowAllergenLegend(prev => !prev)}
                  >
                    {showAllergenLegend ? 'Ocultar leyenda' : 'Ver leyenda'}
                  </button>
                  {excludedAllergens.length > 0 && (
                    <button
                      type="button"
                      className="pos-allergen-clear"
                      onClick={() => setExcludedAllergens([])}
                    >
                      <X size={12} /> Limpiar
                    </button>
                  )}
                </div>
              </div>

              <div className="pos-allergen-pills">
                {ALLERGENS.map(al => {
                  const isExcluded = excludedAllergens.includes(al.id);
                  const alLabel = translateAllergen(al.id);
                  return (
                    <button
                      key={al.id}
                      type="button"
                      onClick={() => toggleExcludedAllergen(al.id)}
                      className={`pos-allergen-pill ${isExcluded ? 'selected' : ''}`}
                      style={{
                        '--al-color': al.color,
                        '--al-bg': al.bg,
                        '--al-border': al.border,
                      }}
                      title={alLabel}
                    >
                      <AllergenIcon id={al.id} size={13} />
                      <span>{alLabel}</span>
                    </button>
                  );
                })}
              </div>

              {showAllergenLegend && (
                <div style={{ marginTop: '8px' }}>
                  <AllergenLegend compact title="Los 14 alérgenos oficiales (Reglamento UE 1169/2011)" />
                </div>
              )}
            </div>
          )}
        </header>

        {/* GRID DE PRODUCTOS */}
        <main className="pos-grid-main">
           {loading ? (
             <div className="pos-cart-empty"><RefreshCw size={48} className="animate-spin mb-4"/><p className="pos-label">Sincronizando...</p></div>
           ) : filteredProducts.length === 0 ? (
             <div className="pos-cart-empty"><Search size={80} className="mb-4"/><p className="pos-modal-subtitle">Selecciona otra categoría</p></div>
           ) : (
             <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
                <SortableContext items={finalGrid.map(p => p.id)} strategy={rectSortingStrategy}>
                   <div className="pos-grid">
                      {finalGrid.map(p => (
                        <SortableProduct
                          key={p.id}
                          id={p.id}
                          isEmpty={p.isEmpty}
                          onCardClick={!p.isEmpty ? () => addToCart(p) : undefined}
                        >
                          {p.isEmpty ? (
                            <div className="pos-card-empty" />
                          ) : (
                            (() => {
                              const productAllergens = normalizeAllergenList(p.allergens);
                              const conflictIds = excludedAllergens.filter(a => productAllergens.includes(a));
                              const hasConflict = conflictIds.length > 0;
                              return (
                                <div className={`pos-card ${hasConflict ? 'allergen-conflict' : ''} ${p.is_sold_out ? 'is-sold-out' : ''} ${is86Mode ? 'is-86-editing' : ''}`}>
                                   {/* Foto del Producto */}
                                   {p.image_url ? (
                                      <img 
                                         src={p.image_url}
                                         alt={p.name}
                                         className="pos-card-img"
                                      />
                                   ) : (
                                      <div className="pos-card-placeholder">
                                        {p.name.split(' ').slice(0,2).join('\n')}
                                      </div>
                                   )}

                                   {/* Ribbon 86 / Agotado o Tirada Diaria */}
                                   {p.is_sold_out && (
                                     <div className="pos-card-86-ribbon">86 · {t('pos.soldOut')}</div>
                                   )}
                                   {!p.is_sold_out && p.daily_stock_remaining !== null && p.daily_stock_remaining !== undefined && (
                                     <div className="pos-card-stock-pill">{t('pos.remainingUnits', { count: p.daily_stock_remaining })}</div>
                                   )}
                                   {is86Mode && (
                                     <button
                                       type="button"
                                       className="pos-card-limit-btn"
                                       onClick={(e) => handleSetDailyLimit(e, p)}
                                       title="Fijar tirada máxima diaria para este plato"
                                     >
                                       {p.daily_stock_remaining !== null && p.daily_stock_remaining !== undefined
                                         ? `Límite: ${p.daily_stock_remaining}`
                                         : '+ Límite'}
                                     </button>
                                   )}

                                   {/* Iconos de alérgenos en cabecera de tarjeta (opcional desde Ajustes) */}
                                   {businessConfig?.tpvShowAllergens !== false && productAllergens.length > 0 && (
                                     <div className="pos-card-allergens" onClick={(e) => e.stopPropagation()}>
                                       <AllergenBadges allergens={productAllergens} size="xs" maxVisible={4} darkTheme />
                                     </div>
                                   )}

                                   {/* Aviso de incompatibilidad con filtro activo */}
                                   {hasConflict && (
                                     <div
                                       className="pos-card-conflict-tag"
                                       title={`Contiene: ${conflictIds.map(id => ALLERGEN_MAP[id]?.label || id).join(', ')}`}
                                     >
                                       ⚠️ {conflictIds.map(id => ALLERGEN_MAP[id]?.shortLabel || id).join(' · ')}
                                     </div>
                                   )}

                                   {/* Overlay de Info */}
                                   <div className="pos-card-overlay">
                                      <div className="pos-card-name">{getLocalizedName(p)}</div>
                                      <div className="pos-card-price">{(Number(p.price) || 0).toFixed(2)}€</div>
                                   </div>

                                   {/* Botón Añadir */}
                                   <button 
                                      onClick={(e) => { 
                                         e.stopPropagation(); 
                                         e.preventDefault(); 
                                         addToCart(p); 
                                      }}
                                      className="pos-card-add-btn"
                                   >
                                      <Plus size={20} strokeWidth={3} />
                                   </button>
                                </div>
                              );
                            })()
                          )}
                        </SortableProduct>
                      ))}
                   </div>
                </SortableContext>
             </DndContext>
           )}
        </main>
      </div>

      {/* 2. SECCIÓN DERECHA: TICKET (ESCRITORIO) / MODAL (MÓVIL) */}
      <aside className={`pos-sidebar ${showMobileCart ? 'mobile-visible' : ''}`}>
         <header className="pos-sidebar-header">
             <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <h2 className="pos-ticket-title">{activeTableRefId ? tableId : 'Venta Actual'}</h2>
                  {activeTableRefId && (
                    <span className="pos-diners-chip">
                      <Users size={11} />
                      <button type="button" onClick={() => setDinersCount((n) => Math.max(1, n - 1))}>-</button>
                      <span>{dinersCount} pax</span>
                      <button type="button" onClick={() => setDinersCount((n) => Math.min(30, n + 1))}>+</button>
                    </span>
                  )}
                </div>
                <div className="pos-ticket-number">
                  {activeOrderId
                    ? `Cuenta Abierta · Ref #${activeOrderRef || String(activeOrderId).slice(0, 6).toUpperCase()}`
                    : `Próximo Ticket al cobrar #${String(ticketSeq + 1).padStart(4, '0')}`}
                </div>
             </div>
             <div className="flex items-center gap-3">
               {/* Botón Volver (Móvil) */}
               <button 
                 onClick={() => setShowMobileCart(false)} 
                 className="pos-btn pos-btn-marchar pos-btn-volver md:hidden"
               >
                 <ArrowLeft size={16} strokeWidth={2.5} /> PRODUCTOS
               </button>
               <button
                 type="button"
                 onClick={() => {
                   if (activeTableRefId || activeOrderId) {
                     preserveCurrentTableDraft();
                     resetActiveTicketToBar();
                     showPosToast('Has salido de la mesa (sigue abierta en el Plano de Mesas).', 'info', 2600);
                   } else {
                     resetActiveTicketToBar();
                   }
                 }}
                 className={activeTableRefId || activeOrderId ? 'pos-exit-table-btn' : 'pos-icon-btn flex items-center justify-center h-[40px] w-[40px] p-0'}
                 style={activeTableRefId || activeOrderId ? undefined : { color: '#ef4444' }}
                 title={activeTableRefId || activeOrderId ? 'Salir de la mesa y volver a Barra Rápida' : 'Vaciar carrito'}
               >
                 {activeTableRefId || activeOrderId ? (
                   <>
                     <X size={15} />
                     <span>Salir de la mesa</span>
                   </>
                 ) : (
                   <Trash2 size={20} />
                 )}
               </button>
             </div>
         </header>

         {/* ACCIONES DE MESA ABIERTA: SEPARAR CUENTA / UNIR MESAS / ANULAR MESA */}
         {(activeTableRefId || activeOrderId) && (
           <div className="pos-table-ops-bar">
             {activeOrderId && !String(activeOrderId).startsWith('offline-') && cart.length > 0 && (
               <>
                 <button
                   type="button"
                   className="pos-table-op-btn"
                   onClick={() => setSplitModal({ open: true, tab: 'split_items' })}
                   title="Separar cuenta por platos o dividir a partes iguales"
                 >
                   <Scissors size={13} /> Separar Cuenta
                 </button>
                 <button
                   type="button"
                   className="pos-table-op-btn"
                   onClick={() => setSplitModal({ open: true, tab: 'transfer' })}
                   title="Unir mesas o traspasar platos a otra mesa"
                 >
                   <ArrowRightLeft size={13} /> Unir / Traspasar
                 </button>
               </>
             )}
             <button
               type="button"
               className="pos-table-op-btn is-danger"
               onClick={() => {
                 if (!canCancelTable) {
                   showPosToast('🔒 Requiere autorización de Administrador, Responsable de Sala o Jefe de Cocina.', 'error', 3200);
                   return;
                 }
                 setCancelTableModal({
                   open: true,
                   reason: 'Error de toma',
                   customReason: '',
                   submitting: false,
                 });
               }}
               title="Anular mesa abierta"
             >
               <Trash2 size={13} /> Anular mesa
             </button>
           </div>
         )}

         {/* RONDAS MARCHADAS A COCINA (CON REIMPRESIÓN COPIA EN 1 TOQUE) */}
         {activeOrderRounds.length > 0 && (
           <div className="pos-rounds-strip">
             <button
               type="button"
               className="pos-rounds-toggle"
               onClick={() => setShowRoundsPanel((prev) => !prev)}
             >
               <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                 <ChefHat size={14} /> Rondas marchadas a cocina ({activeOrderRounds.length})
               </span>
               {showRoundsPanel ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
             </button>
             {showRoundsPanel && (
               <div className="pos-rounds-list">
                 {activeOrderRounds.map((rd) => {
                   const deltaList = Array.isArray(rd.items_delta) ? rd.items_delta : [];
                   const summaryText = deltaList.map((d) => `${d.quantity}× ${d.name}`).join(', ');
                   return (
                     <div key={rd.id || rd.round_number} className="pos-round-row">
                       <div style={{ minWidth: 0, flex: 1 }}>
                         <div style={{ fontWeight: 900, color: '#0f172a' }}>
                           Ronda {rd.round_number}{' '}
                           <span style={{ fontWeight: 600, color: '#64748b' }}>
                             · {rd.printed_at ? new Date(rd.printed_at).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }) : ''}
                           </span>
                         </div>
                         <div style={{ color: '#475569', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                           {summaryText || 'Sin detalle'}
                         </div>
                       </div>
                       <button
                         type="button"
                         className="pos-round-reprint-btn"
                         onClick={() => {
                           printKitchenTicket(
                             {
                               id: activeOrderId,
                               order_ref: activeOrderRef,
                               table_id: tableId,
                               channel,
                               diners_count: dinersCount,
                               customer_name: customerName || tableId,
                               staff_name: rd.staff_name || activeStaff?.name,
                             },
                             {
                               brandName,
                               roundNumber: rd.round_number,
                               itemsOverride: deltaList,
                               notesOverride: rd.notes,
                               isCopy: true,
                               skipHistory: true,
                             }
                           );
                           showPosToast(`🖨️ Reimprimiendo copia Ronda ${rd.round_number} de ${tableId}`, 'success', 2400);
                         }}
                       >
                         <Printer size={12} /> Copia
                       </button>
                     </div>
                   );
                 })}
               </div>
             )}
           </div>
         )}

         {/* INPUTS CLIENTE/MESA */}
         <div className="pos-sidebar-inputs">
            <div className="pos-input-group">
               <label className="pos-label">Mesa / Zona</label>
               <select
                 value={
                   activeTableRefId
                     ? activeTableRefId
                     : channel === 'delivery'
                       ? '__DELIVERY__'
                       : channel === 'takeaway'
                         ? '__TAKEAWAY__'
                         : '__QUICK_BAR__'
                 }
                 onChange={(e) => handleTableSelectChange(e.target.value)}
                 className="pos-select"
               >
                  <option value="__QUICK_BAR__">⚡ Barra Rápida</option>
                  <optgroup label="Interior">
                    {restaurantTables.filter((t) => t.zone === 'interior').map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}{openOrdersList.some((o) => o.table_ref_id === t.id) ? ' ●' : ''}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Terraza">
                    {restaurantTables.filter((t) => t.zone === 'terrace').map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}{openOrdersList.some((o) => o.table_ref_id === t.id) ? ' ●' : ''}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Barra">
                    {restaurantTables.filter((t) => t.zone === 'bar').map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}{openOrdersList.some((o) => o.table_ref_id === t.id) ? ' ●' : ''}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Para Llevar / Envío">
                    <option value="__TAKEAWAY__">Take-Away (Para Llevar)</option>
                    <option value="__DELIVERY__">Delivery (Plataforma)</option>
                  </optgroup>
               </select>
            </div>
            <div className="pos-input-group pos-customer-search-group" style={{ flex: 2, position: 'relative' }}>
               <label className="pos-label" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span>Nombre Cliente</span>
                  {selectedCustomerObj && (
                    <button 
                      type="button"
                      onClick={() => {
                        setSelectedCustomerObj(null);
                        setCustomerName('');
                      }}
                      style={{ background: 'none', border: 'none', color: '#ef4444', fontSize: '10px', cursor: 'pointer', fontWeight: 'bold' }}
                    >
                      Desvincular
                    </button>
                  )}
               </label>
               <div className="pos-customer-input-box" style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                 <input 
                   type="text" 
                   value={customerName} 
                   onChange={(e) => {
                     setCustomerName(e.target.value);
                     setShowCustomerDropdown(true);
                     if (selectedCustomerObj && e.target.value !== selectedCustomerObj.name) {
                       setSelectedCustomerObj(null);
                     }
                   }}
                   onFocus={() => setShowCustomerDropdown(true)}
                   placeholder="Buscar o escribir cliente..." 
                   className="pos-input" 
                   style={{ paddingRight: '46px' }}
                 />
                 <div style={{ position: 'absolute', right: '6px', display: 'flex', alignItems: 'center', gap: '2px' }}>
                   {customerName && (
                     <button
                       type="button"
                       onClick={() => {
                         setCustomerName('');
                         setSelectedCustomerObj(null);
                         setShowCustomerDropdown(false);
                       }}
                       style={{
                         background: 'transparent',
                         border: 'none',
                         color: '#94a3b8',
                         cursor: 'pointer',
                         padding: '4px',
                         display: 'flex',
                         alignItems: 'center'
                       }}
                       title="Limpiar"
                     >
                       <X size={14} />
                     </button>
                   )}
                   <button
                     type="button"
                     onClick={() => setShowCustomerDropdown(prev => !prev)}
                     style={{
                       background: 'transparent',
                       border: 'none',
                       color: '#64748b',
                       cursor: 'pointer',
                       padding: '4px',
                       display: 'flex',
                       alignItems: 'center'
                     }}
                     title="Ver lista de clientes"
                   >
                     <ChevronDown size={16} />
                   </button>
                 </div>
               </div>

               {/* Dropdown predictivo de clientes (sin mostrar el teléfono en la lista) */}
               {showCustomerDropdown && (
                 <>
                   <div 
                     style={{ position: 'fixed', inset: 0, zIndex: 90 }} 
                     onClick={() => setShowCustomerDropdown(false)}
                   />
                   <div className="pos-customer-dropdown" style={{
                     position: 'absolute',
                     top: 'calc(100% + 4px)',
                     left: 0,
                     right: 0,
                     background: '#ffffff',
                     border: '1.5px solid #e2e8f0',
                     borderRadius: '12px',
                     boxShadow: '0 10px 25px rgba(0,0,0,0.12)',
                     zIndex: 100,
                     maxHeight: '220px',
                     overflowY: 'auto'
                   }}>
                     {filteredCustomers.length > 0 ? (
                       filteredCustomers.slice(0, 15).map(cust => (
                         <div 
                           key={cust.id}
                           onClick={() => {
                             setCustomerName(cust.name);
                             setSelectedCustomerObj(cust);
                             setShowCustomerDropdown(false);
                             if (cust.discount_percent > 0) {
                               setDiscountValue(cust.discount_percent);
                               setDiscountType('percent');
                             }
                           }}
                           className="pos-customer-dropdown-row"
                           style={{
                             padding: '9px 12px',
                             borderBottom: '1px solid #f1f5f9',
                             cursor: 'pointer',
                             display: 'flex',
                             justifyContent: 'space-between',
                             alignItems: 'center',
                             transition: 'background 0.15s ease'
                           }}
                           onMouseEnter={e => e.currentTarget.style.background = '#f8fafc'}
                           onMouseLeave={e => e.currentTarget.style.background = '#ffffff'}
                         >
                           <span style={{ fontSize: '0.85rem', fontWeight: 800, color: '#0f172a' }}>
                             {cust.name}
                           </span>
                           <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                             {cust.language && (
                               <span style={{ fontSize: '0.75rem' }}>
                                 {cust.language === 'ja' ? '🇯🇵' : cust.language === 'en' ? '🇬🇧' : '🇪🇸'}
                               </span>
                             )}
                             {cust.loyalty_tier === 'vip' && (
                               <span style={{
                                 fontSize: '0.65rem',
                                 fontWeight: 900,
                                 textTransform: 'uppercase',
                                 background: '#fef3c7',
                                 color: '#b45309',
                                 padding: '2px 6px',
                                 borderRadius: '4px'
                                }}>
                                 VIP
                               </span>
                             )}
                           </div>
                         </div>
                       ))
                     ) : (
                       <div style={{ padding: '12px', textAlign: 'center', fontSize: '0.8rem', color: '#94a3b8' }}>
                         {customerName.trim() ? `Nuevo cliente: "${customerName}"` : 'No hay clientes registrados'}
                       </div>
                     )}
                   </div>
                 </>
               )}

               {/* Indicador de cliente VIP / Cumpleaños / Alérgenos */}
               {selectedCustomerObj && (
                 <div style={{ marginTop: '6px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                   <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', alignItems: 'center' }}>
                     <span style={{ fontSize: '10px', background: '#dcfce7', color: '#166534', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold' }}>
                       ✓ {selectedCustomerObj.loyalty_tier?.toUpperCase() || 'CLIENTE'}
                     </span>
                     {selectedCustomerObj.discount_percent > 0 && (
                       <span style={{ fontSize: '10px', background: '#fef3c7', color: '#b45309', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold' }}>
                         🎁 {selectedCustomerObj.discount_percent}% dto.
                       </span>
                     )}
                     {checkBirthdayStatus(selectedCustomerObj.birthday)?.isToday && (
                       <span style={{ fontSize: '10px', background: '#ffe4e6', color: '#e11d48', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold' }}>
                         🎂 ¡Cumpleaños hoy!
                       </span>
                     )}
                   </div>
                   {selectedCustomerObj.allergens && (
                     <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px', flexWrap: 'wrap' }}>
                       <div style={{ fontSize: '10px', color: '#ef4444', fontWeight: 'bold' }}>
                         ⚠️ Alérgenos: {selectedCustomerObj.allergens}
                       </div>
                       {customerAllergenIds.length > 0 && (
                         <button
                           type="button"
                           onClick={() => {
                             setExcludedAllergens(customerAllergenIds);
                             setShowAllergenPanel(true);
                           }}
                           style={{
                             fontSize: '9px',
                             fontWeight: 800,
                             padding: '2px 7px',
                             borderRadius: '999px',
                             border: '1px solid #fca5a5',
                             background: '#fef2f2',
                             color: '#b91c1c',
                             cursor: 'pointer'
                           }}
                         >
                           Filtrar carta
                         </button>
                       )}
                     </div>
                   )}
                 </div>
               )}
            </div>
         </div>

         {/* LISTA DE ITEMS */}
         <div className="pos-cart-list">
            {cart.length === 0 ? (
              <div className="pos-cart-empty">
                 <ShoppingBag size={48} className="mb-4" />
                 <p className="pos-label">{t('pos.emptyTicket')}</p>
              </div>
            ) : cart.map((item) => {
              const lineKey = item.line_id || item.cartId;
              const sentQty = Number(item.sent_qty || 0);
              const newQty = Math.max(0, Number(item.quantity || 0) - sentQty);
              const courseMeta = COURSE_OPTIONS.find((c) => c.id === (item.course || 'mains')) || COURSE_OPTIONS[2];
              const isHeld = item.course === 'hold';
              const productLookup = products.find((pr) => pr.id === item.id);
              const displayLineName = getLocalizedName(productLookup || item);
              return (
                <div key={lineKey} className="pos-cart-item" style={isHeld ? { background: '#fffbeb', borderLeft: '3px solid #f59e0b' } : undefined}>
                   <div
                     className="pos-item-info"
                     role="button"
                     tabIndex={0}
                     onClick={() => setEditingLineKey(lineKey)}
                     title={isJa ? 'クリックして提供順・メモ・サービスを設定' : 'Pulsa para cambiar tiempo de salida, nota de cocina o cortesía'}
                     style={{ cursor: 'pointer' }}
                   >
                      <div className="pos-item-name">
                        {displayLineName}
                        {item.is_comp && (
                          <span style={{ marginLeft: '5px', fontSize: '0.66rem', fontWeight: 900, background: '#fce7f3', color: '#be185d', padding: '1px 5px', borderRadius: '6px' }}>
                            {isJa ? 'サービス' : 'CORTESÍA'}
                          </span>
                        )}
                      </div>
                      <div className="pos-item-price" style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        <span>{item.is_comp ? (isJa ? '0,00€ (サービス)' : '0,00€ (Invitación)') : `Unit: ${(Number(item.price) || 0).toFixed(2)}€`}</span>
                        <span
                          style={{
                            fontSize: '0.65rem',
                            fontWeight: 800,
                            padding: '1px 6px',
                            borderRadius: '999px',
                            background: courseMeta.bg,
                            color: courseMeta.color,
                          }}
                        >
                          {getCourseShort(courseMeta.id)}
                        </span>
                      </div>
                      {item.item_note && (
                        <div style={{ fontSize: '0.72rem', color: '#0369a1', fontWeight: 700, marginTop: '2px' }}>
                          📝 {item.item_note}
                        </div>
                      )}
                      {(sentQty > 0 || (activeOrderId && newQty > 0)) && (
                        <div className="pos-line-badges">
                          {sentQty > 0 && <span className="pos-line-sent-pill">✓ {t('pos.marched')} ({sentQty})</span>}
                          {newQty > 0 && !isHeld && <span className="pos-line-new-pill">+{newQty} {isJa ? '新規' : 'NUEVO'}</span>}
                          {isHeld && <span style={{ fontSize: '0.65rem', fontWeight: 900, background: '#fef3c7', color: '#92400e', padding: '1px 6px', borderRadius: '6px' }}>⏸️ {t('courses.onHold')}</span>}
                        </div>
                      )}
                   </div>
                   <div className="pos-qty-control">
                      <button onClick={() => updateQuantity(lineKey, -1)} className="pos-qty-btn"><Minus size={14}/></button>
                      <span className="pos-qty-num">{item.quantity}</span>
                      <button onClick={() => updateQuantity(lineKey, 1)} className="pos-qty-btn pos-qty-btn-dark"><Plus size={14}/></button>
                   </div>
                   <div className="pos-item-total">{item.is_comp ? '0.00€' : `${((Number(item.price) || 0) * item.quantity).toFixed(2)}€`}</div>
                </div>
              );
            })}
         </div>

         {/* NOTA RÁPIDA PARA COCINA (SE IMPRIME EN LA RONDA 80MM) */}
         {cart.length > 0 && (
           <div className="pos-notes-row">
             <input
               type="text"
               value={orderNotes}
               onChange={(e) => setOrderNotes(e.target.value)}
               placeholder="Nota para cocina (ej. sin cebolla, primero bebidas)..."
               className="pos-notes-input"
             />
           </div>
         )}

         {/* RESUMEN Y ACCIONES */}
         <footer className="pos-sidebar-footer">
            
            {/* BOTÓN DESCUENTO (bloqueado para perfiles sin descuento libre; mantiene dto automático de ficha cliente) */}
            {canApplyDiscounts ? (
              <button 
                onClick={() => setShowDiscountModal(true)} 
                className={`pos-discount-btn ${discountValue > 0 ? 'active' : ''}`}
              >
                 <Sparkles size={16}/>
                 <span>{discountValue > 0 ? `${isJa ? '割引' : 'Descuento'}: ${discountValue}${discountType === 'percent' ? '%' : '€'}` : t('pos.applyDiscount')}</span>
              </button>
            ) : discountValue > 0 ? (
              <div
                className="pos-discount-btn active"
                style={{ cursor: 'default', opacity: 0.9 }}
                title="Descuento automático aplicado desde la ficha del cliente"
              >
                <Sparkles size={16} />
                <span>{isJa ? '顧客自動割引' : 'Dto. ficha cliente'}: {discountValue}{discountType === 'percent' ? '%' : '€'}</span>
              </div>
            ) : null}

            <div className="pos-summary-row"><span>{t('common.subtotal')}</span><span>{(subtotal).toFixed(2)}€</span></div>
            
            {discountValue > 0 && (
               <div className="pos-discount-summary">
                  <span>Descuento ({discountValue}{discountType === 'percent' ? '%' : '€'})</span>
                  <span>-{calculatedDiscount.toFixed(2)}€</span>
               </div>
            )}

            {/* ── ENVÍO / DELIVERY (SOLO VISIBLE Y APLICABLE EN CANAL DELIVERY) ── */}
            {channel === 'delivery' && (
              <div className="pos-summary-row" style={{ alignItems: 'center' }}>
                <span>🚴 Envío Delivery</span>
                {editingDelivery ? (
                  <input
                    type="number" min="0" step="0.5"
                    value={deliveryInput}
                    autoFocus
                    onChange={(e) => setDeliveryInput(e.target.value)}
                    onBlur={() => {
                      const val = Math.max(0, parseFloat(deliveryInput) || 0);
                      setDeliveryCost(val);
                      setDeliveryInput(val.toFixed(2));
                      setEditingDelivery(false);
                    }}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') e.target.blur(); }}
                    style={{
                      width: '72px', textAlign: 'right',
                      border: '1.5px solid #6366f1', borderRadius: '8px',
                      padding: '2px 6px', fontSize: '14px',
                      fontWeight: 700, background: '#f0f0ff', outline: 'none'
                    }}
                  />
                ) : (
                  <span
                    onClick={() => { setEditingDelivery(true); setDeliveryInput(deliveryCost.toFixed(2)); }}
                    style={{
                      cursor: 'pointer', fontWeight: 700,
                      color: deliveryCost > 0 ? '#4f46e5' : '#94a3b8',
                      borderBottom: '1px dashed #a5b4fc', paddingBottom: '1px'
                    }}
                    title="Toca para editar el coste de envío"
                  >
                    {deliveryCost > 0 ? `+${deliveryCost.toFixed(2)}€` : 'Gratis'}
                  </span>
                )}
              </div>
            )}

            {taxBreakdown.length > 1 ? (
              taxBreakdown.map((tb) => (
                <div key={tb.rate} className="pos-summary-row" style={{ fontSize: '0.78rem' }}>
                  <span>IVA {Number(tb.rate).toFixed(0)}% (Base {tb.base.toFixed(2)}€)</span>
                  <span>{tb.quota.toFixed(2)}€</span>
                </div>
              ))
            ) : (
              <div className="pos-summary-row">
                <span>IVA ({taxBreakdown[0]?.rate ?? tpvTaxRatePct}%)</span>
                <span>{dynamicTaxAmount.toFixed(2)}€</span>
              </div>
            )}
            <div className="pos-summary-total">
               <span className="pos-total-label">{t('common.total')}</span>
               <span className="pos-total-amount">{cartTotal.toFixed(2)}€</span>
            </div>
            
            {holdUnitsCount > 0 && (
              <button
                type="button"
                disabled={isProcessing}
                onClick={handleReleaseHoldItems}
                style={{
                  width: '100%',
                  marginBottom: '8px',
                  padding: '10px 12px',
                  borderRadius: '12px',
                  border: 'none',
                  background: 'linear-gradient(135deg, #ea580c 0%, #c2410c 100%)',
                  color: '#ffffff',
                  fontWeight: 900,
                  fontSize: '0.84rem',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '7px',
                }}
              >
                <Flame size={16} />
                <span>
                  {isJa
                    ? `待機中を調理開始 (${holdUnitsCount}点)`
                    : `Marchar en espera (${holdUnitsCount} ${holdUnitsCount === 1 ? 'plato' : 'platos'})`}
                </span>
              </button>
            )}

            <div className="pos-actions">
               <button
                 disabled={cart.length === 0 || (unsentUnitsCount === 0 && holdUnitsCount === 0) || isProcessing}
                 onClick={() => handleSaveOrder('march')}
                 className="pos-btn pos-btn-marchar"
                 title={t('pos.kitchenPrintNote')}
               >
                 {isProcessing ? (
                   <RefreshCw className="animate-spin" size={16}/>
                 ) : (
                   <>
                     <ChefHat size={16}/>
                     <span>
                       {unsentUnitsCount > 0
                         ? `${t('pos.marchKitchen')} (+${unsentUnitsCount})`
                         : holdUnitsCount > 0
                           ? `${t('common.save')} (${holdUnitsCount})`
                           : `${t('pos.marched')} ✓`}
                     </span>
                   </>
                 )}
               </button>
               <button
                 disabled={cart.length === 0 || isProcessing}
                 onClick={() => {
                   setCheckoutMode('quick');
                   setCashTendered('');
                   setMixedPayments([]);
                   setMixedMethodDraft('cash');
                   setMixedAmountDraft(cartTotal.toFixed(2));
                   setShowCheckout(true);
                   setShowMobileCart(false);
                 }}
                 className="pos-btn pos-btn-cobrar"
               >
                 {isProcessing ? <RefreshCw className="animate-spin" size={16}/> : <><CreditCard size={16}/><span>{t('pos.charge')}</span></>}
               </button>
            </div>
         </footer>
      </aside>

      {/* BOTÓN FLOTANTE CARRITO (MÓVIL LEGACY OCULTO EN <768px) */}
      <button 
        className={`pos-floating-cart-btn ${cart.length > 0 ? 'has-items' : ''}`}
        onClick={() => setShowMobileCart(true)}
      >
        <ShoppingBag size={28} />
        {cart.length > 0 && (
          <div className="pos-cart-badge">
            {cart.reduce((sum, item) => sum + item.quantity, 0)}
          </div>
        )}
      </button>

      {/* BARRA INFERIOR PERMANENTE EN MÓVIL (< 768px): MESAS + TICKET PARA TODOS LOS PERFILES */}
      {!showCheckout && (
      <div className="pos-mobile-bottom-bar" role="region" aria-label="Accesos rápidos TPV móvil">
        <button
          type="button"
          className="pos-bottom-btn is-tables"
          onClick={handleOpenTableMapClick}
        >
          <Utensils size={16} />
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {activeTableRefId ? tableId : channel === 'bar' ? (isJa ? t('pos.channelBar') : 'Barra Rápida') : t('pos.tables')}
          </span>
          {openOrdersList.length > 0 && (
            <span className="pos-bottom-badge">· {openOrdersList.length} activas</span>
          )}
        </button>

        <button
          type="button"
          className={`pos-bottom-btn is-ticket ${showMobileCart ? 'is-active' : ''}`}
          onClick={() => setShowMobileCart((prev) => !prev)}
        >
          <ShoppingBag size={16} />
          <span>
            {showMobileCart
              ? (isJa ? 'メニューへ戻る' : 'Ver Carta')
              : `${cart.reduce((sum, item) => sum + item.quantity, 0)} uds · ${cartTotal.toFixed(2)} €`}
          </span>
        </button>
      </div>
      )}

      {/* 3. MODALES */}
      
      {/* CHECKOUT MODAL */}
      {showCheckout && (
         <div className="pos-modal-overlay">
            <div className="pos-modal-content">
               {saleSuccess ? (
                 <div className="pos-success-body">
                    <div className="pos-success-icon"><CheckCircle2 size={56}/></div>
                    <h2 className="pos-modal-title">¡VENTA REGISTRADA!</h2>
                    <p className="pos-modal-subtitle">
                      {lastSavedOrder?.ticket_number ? `${lastSavedOrder.invoice_type === 'full' ? 'Factura' : 'Ticket'} ${lastSavedOrder.ticket_number}` : 'Cobro completado'} · {(Number(lastSavedOrder?.total) || 0).toFixed(2)}€
                    </p>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px', width: '100%', marginTop: '20px' }}>
                      <button
                        type="button"
                        className="pos-btn pos-btn-marchar"
                        style={{ padding: '12px 8px', fontSize: '0.8rem', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
                        onClick={() => {
                          if (!lastSavedOrder) return;
                          printKitchenTicket(lastSavedOrder, { brandName });
                          setPrintHistory(getPrintHistory());
                        }}
                      >
                        <ChefHat size={16} /> Cocina
                      </button>
                      <button
                        type="button"
                        className="pos-btn pos-btn-cobrar"
                        style={{ padding: '12px 8px', fontSize: '0.8rem', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
                        onClick={() => {
                          if (!lastSavedOrder) return;
                          printCustomerReceipt(lastSavedOrder, { businessConfig, brandName, taxRatePct: tpvTaxRatePct });
                          setPrintHistory(getPrintHistory());
                        }}
                      >
                        <Printer size={16} /> Ticket 80mm
                      </button>
                      <button
                        type="button"
                        className="pos-btn"
                        style={{ padding: '12px 8px', fontSize: '0.8rem', background: '#0f172a', color: '#f5e6c8', border: 'none', borderRadius: '14px', fontWeight: 900, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
                        onClick={() => {
                          if (!lastSavedOrder) return;
                          downloadInvoicePdf(lastSavedOrder, {
                            businessConfig,
                            staffId: activeStaff?.id,
                            staffName: activeStaff?.name,
                          });
                        }}
                      >
                        <Download size={16} /> PDF A4
                      </button>
                    </div>
                    <button
                      type="button"
                      className="pos-btn-back-checkout"
                      style={{ marginTop: '14px' }}
                      onClick={() => {
                        setSaleSuccess(false);
                        setShowCheckout(false);
                      }}
                    >
                      Nuevo Pedido
                    </button>
                 </div>
               ) : (
                 <div className="pos-modal-body">
                    <button onClick={() => setShowCheckout(false)} className="pos-modal-close"><X size={32}/></button>
                    
                    {/* TOTAL DESTACADO AL INICIO */}
                    <div style={{ textAlign: 'center', marginBottom: '40px', padding: '20px', backgroundColor: '#f8fafc', borderRadius: '24px' }}>
                       <div className="pos-label" style={{ marginBottom: '8px' }}>Total a Pagar</div>
                       <div style={{ fontSize: '5rem', fontWeight: 900, color: '#0f172a', letterSpacing: '-0.05em', lineHeight: 1 }}>{cartTotal.toFixed(2)}€</div>
                    </div>

                    <h2 className="pos-modal-title" style={{ fontSize: '1.5rem', textAlign: 'center' }}>Cierre de Ticket</h2>
                    <p className="pos-modal-subtitle" style={{ textAlign: 'center', marginBottom: '16px' }}>{customerName || 'Cliente General'}</p>

                    {/* Selector rápido de canal para control de comisiones (Local / Take-Away / Delivery) */}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px', marginBottom: '20px' }}>
                      {[
                        { id: 'local', label: activeTableRefId ? tableId : 'Local / Barra' },
                        { id: 'takeaway', label: 'Take-Away' },
                        { id: 'delivery', label: 'Delivery' },
                      ].map(ch => {
                        const isActive =
                          ch.id === 'delivery'
                            ? channel === 'delivery'
                            : ch.id === 'takeaway'
                              ? channel === 'takeaway'
                              : channel === 'local' || channel === 'bar';
                        return (
                          <button
                            key={ch.id}
                            type="button"
                            onClick={() => handleChannelChange(ch.id, ch.id === 'local' ? (activeTableRefId ? tableId : 'Barra Rápida') : ch.label)}
                            style={{
                              padding: '10px 8px',
                              borderRadius: '12px',
                              border: isActive ? '2px solid #0f172a' : '1.5px solid #e2e8f0',
                              background: isActive ? '#0f172a' : '#f8fafc',
                              color: isActive ? '#ffffff' : '#475569',
                              fontWeight: 800,
                              fontSize: '0.82rem',
                              cursor: 'pointer',
                            }}
                          >
                            {ch.label}
                          </button>
                        );
                      })}
                    </div>

                    {/* Selector de Factura Completa (Serie FC con NIF/CIF) */}
                    <div style={{ marginBottom: '16px' }}>
                      {fullInvoiceData ? (
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', padding: '10px 12px', borderRadius: '12px', background: '#ecfdf5', border: '1px solid #86efac' }}>
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: '0.74rem', fontWeight: 900, color: '#065f46', textTransform: 'uppercase' }}>
                              📄 Factura Completa (Serie FC)
                            </div>
                            <div style={{ fontSize: '0.82rem', fontWeight: 700, color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              {fullInvoiceData.customer_tax_id} · {fullInvoiceData.customer_fiscal_name}
                            </div>
                          </div>
                          <div style={{ display: 'flex', gap: '6px', flexShrink: 0 }}>
                            <button
                              type="button"
                              onClick={() => setShowFullInvoiceModal(true)}
                              style={{ padding: '5px 10px', borderRadius: '8px', border: '1px solid #86efac', background: '#fff', color: '#065f46', fontWeight: 800, fontSize: '0.75rem', cursor: 'pointer' }}
                            >
                              Editar
                            </button>
                            <button
                              type="button"
                              onClick={() => setFullInvoiceData(null)}
                              style={{ padding: '5px 8px', borderRadius: '8px', border: '1px solid #fecaca', background: '#fff', color: '#b91c1c', fontWeight: 800, fontSize: '0.75rem', cursor: 'pointer' }}
                              title="Volver a Ticket Simplificado (FS)"
                            >
                              <X size={13} />
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setShowFullInvoiceModal(true)}
                          style={{
                            width: '100%',
                            padding: '10px 12px',
                            borderRadius: '12px',
                            border: '1.5px dashed #94a3b8',
                            background: '#f8fafc',
                            color: '#0f172a',
                            fontWeight: 800,
                            fontSize: '0.82rem',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '8px',
                          }}
                        >
                          <Building2 size={15} />
                          <span>¿Necesita Factura Completa (NIF / CIF · Serie FC)?</span>
                        </button>
                      )}
                    </div>
                    
                    {/* Selector Modo Cobro Rápido (1 toque) vs Pago Mixto / Parcial */}
                    <div className="pos-checkout-mode-tabs">
                      <button
                        type="button"
                        className={checkoutMode === 'quick' ? 'active' : ''}
                        onClick={() => setCheckoutMode('quick')}
                      >
                        ⚡ Cobro Rápido (1 toque)
                      </button>
                      <button
                        type="button"
                        className={checkoutMode === 'mixed' ? 'active' : ''}
                        onClick={() => {
                          setCheckoutMode('mixed');
                          const paidSoFar = mixedPayments.reduce((s, p) => s + Number(p.amount || 0), 0);
                          const rem = Math.max(0, Math.round((cartTotal - paidSoFar) * 100) / 100);
                          setMixedAmountDraft(rem.toFixed(2));
                        }}
                      >
                        💳 Pago Mixto / Parcial
                      </button>
                    </div>

                    {checkoutMode === 'quick' ? (
                      <>
                        {/* Calculadora rápida de entrega / cambio en efectivo */}
                        <div className="pos-change-calc">
                          <div className="pos-change-row">
                            <span>Efectivo recibido (opcional):</span>
                            <input
                              type="number"
                              step="0.50"
                              min="0"
                              placeholder={cartTotal.toFixed(2)}
                              value={cashTendered}
                              onChange={(e) => setCashTendered(e.target.value)}
                              className="pos-change-input"
                            />
                          </div>
                          <div className="pos-change-presets">
                            <button type="button" onClick={() => setCashTendered(cartTotal.toFixed(2))}>Exacto</button>
                            {[10, 20, 50].map((bill) => (
                              <button key={bill} type="button" onClick={() => setCashTendered(String(bill))}>{bill} €</button>
                            ))}
                          </div>
                          {Number(cashTendered) > cartTotal && (
                            <div className="pos-change-result">
                              Cambio a devolver: <strong>{(Number(cashTendered) - cartTotal).toFixed(2).replace('.', ',')} €</strong>
                            </div>
                          )}
                        </div>

                        <div className="pos-payment-grid">
                           <button onClick={() => handleSaveOrder('charge', 'cash')} disabled={isProcessing} className="pos-payment-btn cash"><Banknote size={40}/> Efectivo</button>
                           <button onClick={() => handleSaveOrder('charge', 'card')} disabled={isProcessing} className="pos-payment-btn card"><CreditCard size={40}/> Tarjeta</button>
                           <button onClick={() => handleSaveOrder('charge', 'bizum')} disabled={isProcessing} className="pos-payment-btn bizum"><Coffee size={40}/> Bizum</button>
                        </div>
                      </>
                    ) : (
                      (() => {
                        const paidSoFar = Math.round(mixedPayments.reduce((s, p) => s + Number(p.amount || 0), 0) * 100) / 100;
                        const remaining = Math.max(0, Math.round((cartTotal - paidSoFar) * 100) / 100);
                        const draftNum = Math.max(0, parseFloat(mixedAmountDraft) || 0);
                        const draftChange = mixedMethodDraft === 'cash' && draftNum > remaining ? Math.round((draftNum - remaining) * 100) / 100 : 0;

                        const addMixedLine = () => {
                          if (draftNum <= 0 || remaining <= 0) return;
                          const appliedAmount = mixedMethodDraft === 'cash' ? Math.min(draftNum, remaining) : Math.min(draftNum, remaining);
                          const nextList = [
                            ...mixedPayments,
                            {
                              id: generateUUID(),
                              method: mixedMethodDraft,
                              amount: Math.round(appliedAmount * 100) / 100,
                              tendered_amount: mixedMethodDraft === 'cash' ? Math.round(draftNum * 100) / 100 : null,
                              change_given: draftChange,
                            },
                          ];
                          setMixedPayments(nextList);
                          const nextRem = Math.max(0, Math.round((cartTotal - nextList.reduce((s, p) => s + p.amount, 0)) * 100) / 100);
                          setMixedAmountDraft(nextRem.toFixed(2));
                          if (mixedMethodDraft === 'cash') setMixedMethodDraft('card');
                        };

                        return (
                          <div className="pos-mixed-box">
                            <div className="pos-mixed-status">
                              <span>Cobrado: <strong>{paidSoFar.toFixed(2).replace('.', ',')} €</strong></span>
                              <span className={remaining > 0 ? 'is-due' : 'is-done'}>
                                Pendiente: <strong>{remaining.toFixed(2).replace('.', ',')} €</strong>
                              </span>
                            </div>

                            {mixedPayments.length > 0 && (
                              <div className="pos-mixed-lines">
                                {mixedPayments.map((mp) => (
                                  <div key={mp.id} className="pos-mixed-line">
                                    <span>
                                      {mp.method === 'cash' ? '💵 Efectivo' : mp.method === 'bizum' ? '📱 Bizum' : '💳 Tarjeta'}
                                      {mp.change_given > 0 && ` (entregado ${mp.tendered_amount.toFixed(2)}€ · cambio ${mp.change_given.toFixed(2)}€)`}
                                    </span>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                      <strong>{mp.amount.toFixed(2).replace('.', ',')} €</strong>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const next = mixedPayments.filter((x) => x.id !== mp.id);
                                          setMixedPayments(next);
                                          const nextRem = Math.max(0, Math.round((cartTotal - next.reduce((s, p) => s + p.amount, 0)) * 100) / 100);
                                          setMixedAmountDraft(nextRem.toFixed(2));
                                        }}
                                        style={{ border: 'none', background: '#fee2e2', color: '#b91c1c', borderRadius: '6px', padding: '2px 6px', cursor: 'pointer', fontWeight: 900 }}
                                      >
                                        ×
                                      </button>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}

                            {remaining > 0.009 && (
                              <div className="pos-mixed-add-panel">
                                <div className="pos-mixed-methods">
                                  {[
                                    { id: 'cash', label: 'Efectivo' },
                                    { id: 'card', label: 'Tarjeta' },
                                    { id: 'bizum', label: 'Bizum' },
                                  ].map((m) => (
                                    <button
                                      key={m.id}
                                      type="button"
                                      className={mixedMethodDraft === m.id ? 'active' : ''}
                                      onClick={() => setMixedMethodDraft(m.id)}
                                    >
                                      {m.label}
                                    </button>
                                  ))}
                                </div>
                                <div className="pos-mixed-input-row">
                                  <input
                                    type="number"
                                    step="0.50"
                                    min="0.01"
                                    value={mixedAmountDraft}
                                    onChange={(e) => setMixedAmountDraft(e.target.value)}
                                    className="pos-change-input"
                                  />
                                  {mixedMethodDraft === 'cash' && [10, 20, 50].map((bill) => (
                                    <button key={bill} type="button" className="pos-mini-bill" onClick={() => setMixedAmountDraft(String(bill))}>
                                      {bill}€
                                    </button>
                                  ))}
                                  <button type="button" className="pos-mixed-add-btn" onClick={addMixedLine}>
                                    + Añadir pago
                                  </button>
                                </div>
                                {draftChange > 0 && (
                                  <div className="pos-change-result">
                                    Cambio a devolver: <strong>{draftChange.toFixed(2).replace('.', ',')} €</strong>
                                  </div>
                                )}
                              </div>
                            )}

                            <button
                              type="button"
                              className="pos-btn pos-btn-cobrar"
                              style={{ width: '100%', padding: '16px', marginTop: '10px', justifyContent: 'center' }}
                              disabled={isProcessing || remaining > 0.01 || mixedPayments.length === 0}
                              onClick={() => handleSaveOrder('charge', 'mixed', mixedPayments)}
                            >
                              {isProcessing ? <RefreshCw className="animate-spin" size={18} /> : <CheckCircle2 size={18} />}
                              <span>Confirmar Cobro Mixto ({cartTotal.toFixed(2).replace('.', ',')} €)</span>
                            </button>
                          </div>
                        );
                      })()
                    )}

                    {/* BOTÓN VOLVER (NUEVO v2.0.9) */}
                    <button 
                      onClick={() => setShowCheckout(false)} 
                      className="pos-btn-back-checkout"
                    >
                       <ArrowLeft size={24} />
                       <span>Volver al Carrito</span>
                    </button>
                 </div>
               )}
            </div>
         </div>
      )}

      {/* MODAL DE SEPARAR CUENTA (SPLIT BILL) / UNIR MESAS / TRASPASAR PLATOS */}
      <SplitTransferModal
        isOpen={splitModal.open}
        initialTab={splitModal.tab}
        onClose={() => setSplitModal((prev) => ({ ...prev, open: false }))}
        order={
          activeOrderId
            ? {
                ...(openOrdersList.find((o) => o.id === activeOrderId) || {}),
                id: activeOrderId,
                version: activeOrderVersion,
                table_ref_id: activeTableRefId,
                table_id: tableId,
                channel,
                diners_count: dinersCount,
                customer_name: customerName,
                total: cartTotal,
                items: serializeCartItems(),
              }
            : null
        }
        tables={restaurantTables}
        openOrders={openOrdersList}
        brandName={brandName}
        businessConfig={businessConfig}
        taxRatePct={tpvTaxRatePct}
        activeStaff={activeStaff}
        onCompleted={({ type, sourceOrder, targetOrder, sourceClosed }) => {
          fetchOpenOrders(true);
          fetchTicketSeq();
          if (type === 'transfer') {
            if (targetOrder) {
              loadOpenOrder(targetOrder);
            } else if (sourceClosed) {
              resetActiveTicketToBar();
            }
            showPosToast('✅ Traspaso / fusión de mesa completado atómicamente.', 'success');
          } else if (sourceClosed) {
            resetActiveTicketToBar();
            showPosToast('✅ Mesa saldada completamente mediante cobros separados.', 'success');
          } else if (sourceOrder) {
            loadOpenOrder(sourceOrder);
            showPosToast('✅ Parte cobrada. La mesa sigue abierta con los artículos restantes.', 'success');
          }
        }}
      />

      {/* POPOVER / MODAL DE EDICIÓN DE LÍNEA (TIEMPO, NOTA DE COCINA, CORTESÍA) */}
      {(() => {
        const lineItem = editingLineKey
          ? cart.find((it) => (it.line_id || it.cartId) === editingLineKey)
          : null;
        if (!lineItem) return null;
        return (
          <div className="pos-modal-overlay" onClick={() => setEditingLineKey(null)}>
            <div
              className="pos-modal-content"
              style={{ maxWidth: '460px' }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="pos-modal-body" style={{ padding: '20px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
                  <div>
                    <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 900, color: '#0f172a' }}>
                      {lineItem.name}
                    </h3>
                    <span style={{ fontSize: '0.76rem', color: '#64748b', fontWeight: 600 }}>
                      Tiempo de pase, nota individual y cortesía
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditingLineKey(null)}
                    style={{ background: '#f1f5f9', border: 'none', borderRadius: '10px', width: '32px', height: '32px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                  >
                    <X size={17} />
                  </button>
                </div>

                {/* Selector de Tiempo de Pase */}
                <div style={{ marginBottom: '14px' }}>
                  <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 800, color: '#475569', textTransform: 'uppercase', marginBottom: '6px' }}>
                    {t('pos.courseLabel')}
                  </label>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' }}>
                    {COURSE_OPTIONS.map((c) => {
                      const active = (lineItem.course || 'mains') === c.id;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() =>
                            updateCartLineMeta(editingLineKey, {
                              prev_course: c.id === 'hold' ? (lineItem.course !== 'hold' ? lineItem.course : 'mains') : c.id,
                              course: c.id,
                            })
                          }
                          style={{
                            padding: '8px 6px',
                            borderRadius: '10px',
                            border: active ? `2px solid ${c.color}` : '1.5px solid #e2e8f0',
                            background: active ? c.bg : '#ffffff',
                            color: active ? c.color : '#334155',
                            fontWeight: 800,
                            fontSize: '0.76rem',
                            cursor: 'pointer',
                          }}
                        >
                          {getCourseShort(c.id)}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Nota individual para cocina */}
                <div style={{ marginBottom: '14px' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '0.75rem', fontWeight: 800, color: '#475569', textTransform: 'uppercase', marginBottom: '6px' }}>
                    <StickyNote size={13} /> Nota individual para cocina
                  </label>
                  <input
                    type="text"
                    value={lineItem.item_note || ''}
                    onChange={(e) => updateCartLineMeta(editingLineKey, { item_note: e.target.value })}
                    placeholder="Ej. Sin sésamo, salsa aparte, alérgico a marisco..."
                    style={{ width: '100%', padding: '10px 12px', borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '0.86rem', boxSizing: 'border-box', marginBottom: '8px' }}
                  />
                  <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap' }}>
                    {QUICK_ITEM_NOTES.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => {
                          const cur = (lineItem.item_note || '').trim();
                          const next = cur ? (cur.includes(preset) ? cur : `${cur}, ${preset}`) : preset;
                          updateCartLineMeta(editingLineKey, { item_note: next });
                        }}
                        style={{
                          padding: '4px 9px',
                          borderRadius: '999px',
                          border: '1px solid #cbd5e1',
                          background: '#f8fafc',
                          color: '#334155',
                          fontSize: '0.72rem',
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        + {preset}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Invitación / Cortesía de línea */}
                {(canApplyDiscounts || permissions?.can_void_orders) && (
                  <div style={{ padding: '10px 12px', borderRadius: '12px', background: lineItem.is_comp ? '#fdf2f8' : '#f8fafc', border: lineItem.is_comp ? '1px solid #fbcfe8' : '1px solid #e2e8f0', marginBottom: '14px' }}>
                    <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer', fontWeight: 800, fontSize: '0.82rem', color: lineItem.is_comp ? '#9d174d' : '#334155' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                        <Gift size={15} /> Invitación / Cortesía (0,00 €)
                      </span>
                      <input
                        type="checkbox"
                        checked={Boolean(lineItem.is_comp)}
                        onChange={(e) =>
                          updateCartLineMeta(editingLineKey, {
                            is_comp: e.target.checked,
                            comp_reason: e.target.checked ? lineItem.comp_reason || 'Cortesía de la casa' : '',
                          })
                        }
                      />
                    </label>
                    {lineItem.is_comp && (
                      <input
                        type="text"
                        value={lineItem.comp_reason || ''}
                        onChange={(e) => updateCartLineMeta(editingLineKey, { comp_reason: e.target.value })}
                        placeholder="Motivo cortesía (ej. retraso cocina, cliente VIP)..."
                        style={{ width: '100%', marginTop: '8px', padding: '7px 10px', borderRadius: '8px', border: '1px solid #f9a8d4', fontSize: '0.8rem', boxSizing: 'border-box' }}
                      />
                    )}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setEditingLineKey(null)}
                  className="pos-btn pos-btn-cobrar"
                  style={{ width: '100%', padding: '12px', justifyContent: 'center' }}
                >
                  <CheckCircle2 size={16} /> Listo
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODAL FACTURA COMPLETA (NIF/CIF) EN CHECKOUT */}
      <FullInvoiceModal
        isOpen={showFullInvoiceModal}
        mode="checkout"
        customers={savedCustomers}
        initialData={
          fullInvoiceData ||
          (selectedCustomerObj
            ? {
                customer_id: selectedCustomerObj.id,
                customer_tax_id: selectedCustomerObj.tax_id || '',
                customer_fiscal_name: selectedCustomerObj.fiscal_name || selectedCustomerObj.name || '',
                customer_fiscal_address: selectedCustomerObj.fiscal_address || selectedCustomerObj.address || '',
                postal_code: selectedCustomerObj.postal_code || '',
                city: selectedCustomerObj.city || '',
                province: selectedCustomerObj.province || '',
              }
            : null)
        }
        businessConfig={businessConfig}
        activeStaff={activeStaff}
        onClose={() => setShowFullInvoiceModal(false)}
        onSelectForCheckout={(fiscalData) => {
          setFullInvoiceData(fiscalData);
          if (fiscalData?.customer_fiscal_name) {
            setCustomerName(fiscalData.customer_fiscal_name);
          }
          showPosToast(`📄 Factura Completa configurada para ${fiscalData.customer_tax_id}`, 'success', 2800);
        }}
      />

      {/* PLANO DE MESAS Y CUENTAS ABIERTAS (TIEMPO REAL) */}
      <TableMapModal
        isOpen={showTableMap}
        onClose={() => setShowTableMap(false)}
        tables={restaurantTables}
        openOrders={openOrdersList}
        activeOrderId={activeOrderId}
        activeTableRefId={activeTableRefId}
        upcomingSoonByTableId={upcomingSoonByTableId}
        todayConfirmedCount={todayConfirmedCount}
        onOpenReservations={() => setShowReservationsModal(true)}
        onSelectFreeTable={handleSelectFreeTable}
        onSelectOpenOrder={loadOpenOrder}
        onSelectQuickBar={handleSelectQuickBar}
      />

      {/* MODAL CONFIRMACIÓN ANULAR MESA */}
      {cancelTableModal.open && (
        <div
          className="pos-modal-overlay"
          style={{ zIndex: 10300 }}
          onClick={() => !cancelTableModal.submitting && setCancelTableModal((p) => ({ ...p, open: false }))}
        >
          <div
            className="pos-modal-content"
            style={{ maxWidth: '420px', padding: '22px' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 900, color: '#0f172a' }}>
                Anular {activeTableRefId ? tableId : 'Cuenta Abierta'}
              </h3>
              <button
                type="button"
                disabled={cancelTableModal.submitting}
                onClick={() => setCancelTableModal((p) => ({ ...p, open: false }))}
                style={{ background: 'none', border: 'none', color: '#64748b', cursor: 'pointer' }}
              >
                <X size={18} />
              </button>
            </div>

            <div style={{ padding: '10px 12px', borderRadius: '10px', background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', fontSize: '0.84rem', marginBottom: '14px' }}>
              Importe acumulado: <strong>{cartTotal.toFixed(2)} €</strong> · Se liberará la mesa sin borrar la numeración fiscal.
            </div>

            <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 800, color: '#334155', marginBottom: '6px' }}>
              Motivo obligatorio *
            </label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '12px' }}>
              {['Error de toma', 'Mesa duplicada', 'Prueba interna', 'Cliente se marcha', 'Otro'].map((motivo) => (
                <button
                  key={motivo}
                  type="button"
                  onClick={() => setCancelTableModal((p) => ({ ...p, reason: motivo }))}
                  style={{
                    padding: '6px 11px',
                    borderRadius: '999px',
                    border: `1.5px solid ${cancelTableModal.reason === motivo ? '#dc2626' : '#cbd5e1'}`,
                    background: cancelTableModal.reason === motivo ? '#fef2f2' : '#ffffff',
                    color: cancelTableModal.reason === motivo ? '#b91c1c' : '#334155',
                    fontSize: '0.78rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  {motivo}
                </button>
              ))}
            </div>

            {cancelTableModal.reason === 'Otro' && (
              <input
                type="text"
                value={cancelTableModal.customReason}
                onChange={(e) => setCancelTableModal((p) => ({ ...p, customReason: e.target.value }))}
                placeholder="Especifica el motivo..."
                style={{ width: '100%', padding: '9px 10px', borderRadius: '10px', border: '1px solid #cbd5e1', marginBottom: '14px', boxSizing: 'border-box' }}
              />
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '8px' }}>
              <button
                type="button"
                disabled={cancelTableModal.submitting}
                onClick={() => setCancelTableModal((p) => ({ ...p, open: false }))}
                style={{ padding: '9px 14px', borderRadius: '10px', border: '1px solid #cbd5e1', background: '#fff', fontWeight: 700, cursor: 'pointer' }}
              >
                Volver
              </button>
              <button
                type="button"
                disabled={cancelTableModal.submitting}
                onClick={handleConfirmCancelTable}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '9px 16px', borderRadius: '10px', border: 'none', background: '#dc2626', color: '#fff', fontWeight: 800, cursor: 'pointer' }}
              >
                <Trash2 size={15} />
                <span>{cancelTableModal.submitting ? 'Anulando...' : 'Confirmar Anulación'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* AGENDA DE RESERVAS (TIEMPO REAL + CACHÉ OFFLINE) */}
      <ReservationsModal
        isOpen={showReservationsModal}
        onClose={() => setShowReservationsModal(false)}
        reservations={reservations}
        tables={restaurantTables}
        activeStaff={activeStaff}
        onCreateReservation={createReservation}
        onUpdateStatus={updateReservationStatus}
        onSeatReservation={handleSeatReservation}
      />

      {/* SETTINGS MODAL */}
      {showSettings && (
         <div className="pos-modal-overlay">
            <div className="pos-modal-content" style={{ maxWidth: '450px' }}>
               <div className="pos-modal-body">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '32px' }}>
                     <h2 className="pos-modal-title" style={{ fontSize: '1.5rem' }}>Ajustes TPV</h2>
                     <button onClick={() => setShowSettings(false)} className="pos-modal-close" style={{ position: 'static' }}><X size={24}/></button>
                  </div>
                  
                  <div className="pos-settings-group">
                     <label className="pos-label">Columnas del Grid</label>
                     <div className="pos-settings-grid">
                        {[3,4,5,6].map(n => (
                           <button 
                             key={n} 
                             onClick={() => setViewSettings({...viewSettings, columns: n})}
                             className={`pos-btn ${viewSettings.columns === n ? 'pos-btn-cobrar' : 'pos-btn-marchar'}`}
                             style={{ padding: '12px' }}
                           >
                              {n}
                           </button>
                        ))}
                     </div>
                  </div>

                  <div className="pos-settings-group" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                     <label className="pos-label">Mostrar Fotos</label>
                     <button 
                       onClick={() => setViewSettings({...viewSettings, showPhotos: !viewSettings.showPhotos})}
                       className={`pos-toggle-btn ${viewSettings.showPhotos ? 'active' : ''}`}
                     >
                        <div className="pos-toggle-thumb" />
                     </button>
                  </div>

                  <div className="pos-settings-group" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                     <label className="pos-label">Imprimir Comanda al Cobrar (80mm)</label>
                     <button 
                       onClick={() => setViewSettings({...viewSettings, autoPrintKitchen: !viewSettings.autoPrintKitchen})}
                       className={`pos-toggle-btn ${viewSettings.autoPrintKitchen ? 'active' : ''}`}
                     >
                        <div className="pos-toggle-thumb" />
                     </button>
                  </div>

                  <div className="pos-settings-group">
                     <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <label className="pos-label">Tamaño Fuente</label>
                        <span className="pos-label" style={{ color: '#0f172a' }}>{viewSettings.fontSize}px</span>
                     </div>
                     <input 
                       type="range" min="12" max="24" 
                       value={viewSettings.fontSize} 
                       onChange={(e) => setViewSettings({...viewSettings, fontSize: Number(e.target.value)})} 
                       className="pos-range"
                     />
                  </div>

                  <button 
                    onClick={() => setViewSettings({...viewSettings, isEditMode: !viewSettings.isEditMode})}
                    className="pos-btn" 
                    style={{ width: '100%', padding: '20px', background: viewSettings.isEditMode ? '#10b981' : '#f59e0b', color: 'white' }}
                  >
                     {viewSettings.isEditMode ? 'Guardar Cambios' : 'Modo Reordenar'}
                  </button>
               </div>
            </div>
         </div>
      )}

      {/* MODIFIERS MODAL */}
      {pendingModifierProduct && (
         <div className="pos-modal-overlay">
            <div className="pos-modal-content" style={{ maxWidth: '500px' }}>
               <div className="pos-modal-body">
                  <h2 className="pos-modal-title" style={{ fontSize: '1.8rem' }}>{pendingModifierProduct.name}</h2>
                  <p className="pos-modal-subtitle">Opciones requeridas</p>
                  
                  <div className="pos-modifier-list">
                     {pendingModifierProduct.modifiers?.map(mod => (
                        <button 
                          key={mod} 
                          onClick={() => addToCart(pendingModifierProduct, mod)}
                          className="pos-modifier-btn"
                        >
                           <span style={{ fontWeight: 900, fontSize: '1.1rem' }}>{mod}</span>
                           <ChevronRight size={20} />
                        </button>
                     ))}
                  </div>
                  
                  <button 
                    onClick={() => setPendingModifierProduct(null)}
                    className="pos-btn pos-btn-marchar" 
                    style={{ width: '100%', marginTop: '24px', padding: '16px' }}
                  >
                     Cancelar
                  </button>
               </div>
            </div>
         </div>
      )}

      {/* DISCOUNT MODAL */}
      {showDiscountModal && canApplyDiscounts && (
        <DiscountModal 
          value={discountValue}
          type={discountType}
          onValueChange={setDiscountValue}
          onTypeChange={setDiscountType}
          onClose={() => setShowDiscountModal(false)}
          onApply={() => setShowDiscountModal(false)}
        />
      )}

      {/* MODAL DE CONTROL DE CAJA (APERTURA, MOVIMIENTOS, ARQUEO Z) */}
      <CashRegisterModal
        isOpen={cashModal.open}
        initialTab={cashModal.tab}
        onClose={() => setCashModal(prev => ({ ...prev, open: false }))}
        openSession={cashOpenSession}
        closedSessions={cashClosedSessions}
        saving={cashSaving}
        onOpenSession={startCashSession}
        onRegisterMovement={registerCashMovement}
        onCloseSession={closeCashSession}
        onOpenTablesMap={() => setShowTableMap(true)}
      />

      {/* TOAST NO BLOQUEANTE DE TPV (RED, RONDAS, CONFLICTOS, IMPRESIÓN) */}
      {posToast && (
        <div className={`pos-toast-banner is-${posToast.type || 'info'}`} role="status">
          <span>{posToast.message}</span>
        </div>
      )}

    </div>
  );
}

// MODAL DE DESCUENTO
function DiscountModal({ value, type, onValueChange, onTypeChange, onClose, onApply }) {
  return (
    <div className="pos-modal-overlay">
      <div className="pos-modal-content" style={{ maxWidth: '400px' }}>
        <div className="pos-modal-body">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px' }}>
            <h2 className="pos-modal-title" style={{ fontSize: '1.5rem' }}>Descuento</h2>
            <button onClick={onClose} className="pos-modal-close" style={{ position: 'static' }}><X size={24}/></button>
          </div>

          <div className="pos-type-selector">
            <button onClick={() => onTypeChange('percent')} className={`pos-type-btn ${type === 'percent' ? 'active' : ''}`}>%</button>
            <button onClick={() => onTypeChange('fixed')} className={`pos-type-btn ${type === 'fixed' ? 'active' : ''}`}>€</button>
          </div>

          <div style={{ position: 'relative', marginBottom: '32px' }}>
            <input 
              type="number" 
              value={value || ''} 
              onChange={(e) => onValueChange(Number(e.target.value))}
              className="pos-input" 
              style={{ fontSize: '3rem', height: '100px', textAlign: 'center', paddingRight: '40px' }}
              placeholder="0"
              autoFocus
            />
            <span style={{ position: 'absolute', right: '24px', top: '50%', transform: 'translateY(-50%)', fontSize: '2rem', fontWeight: 900, color: '#64748b' }}>
              {type === 'percent' ? '%' : '€'}
            </span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <button onClick={() => onValueChange(0)} className="pos-btn pos-btn-marchar">Limpiar</button>
            <button onClick={onApply} className="pos-btn pos-btn-cobrar">Aplicar</button>
          </div>
        </div>
      </div>
    </div>
  );
}
