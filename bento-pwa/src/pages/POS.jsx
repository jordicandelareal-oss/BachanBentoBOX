import React, { useState, useEffect, useMemo } from 'react';
import { supabase } from '../lib/supabaseClient';
import { deductStockForOrder } from '../lib/inventoryService';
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
  ChefHat
} from 'lucide-react';
import { getCustomers, checkBirthdayStatus } from '../lib/customerService';
import { ALLERGENS, ALLERGEN_MAP, matchCustomerAllergens, normalizeAllergenList } from '../lib/allergens';
import { AllergenBadges, AllergenIcon, AllergenLegend } from '../components/Common/AllergenBadges';
import { useCashRegister } from '../hooks/useCashRegister';
import { useStaffSession } from '../hooks/useStaffSession';
import CashRegisterModal from '../components/POS/CashRegisterModal';
import { printKitchenTicket, printCustomerReceipt } from '../lib/thermalPrint';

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

export default function POS() {
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const { categories } = useMenuCategories();
  const [activeCategory, setActiveCategory] = useState(null);

  useEffect(() => {
    if (categories.length > 0 && !activeCategory) {
      // Prioritize explicit active categories
      const firstActive = categories.find(c => c.is_active);
      if (firstActive) {
        console.log('📦 TPV: Setting initial category (ID):', firstActive.id, `(${firstActive.name})`);
        setActiveCategory(String(firstActive.id));
      } else {
        console.log('📦 TPV: No active categories found, using first available ID:', categories[0].id);
        setActiveCategory(String(categories[0].id));
      }
    } else if (categories.length === 0 && !loading) {
       // PWA SECURITY FIX: Si por alguna razón el hook no cargó, reintentar una vez más
       console.log('📦 TPV PWA: Categories empty, forcing health check...');
    }
  }, [categories, activeCategory, loading]);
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
  
  const { businessConfig } = useAppSettings();
  const { activeStaff, permissions } = useStaffSession();
  const canApplyDiscounts = Boolean(permissions?.can_apply_discounts);
  const canManageCash = Boolean(permissions?.can_manage_cash_register);
  const canSeeHome = Boolean(permissions?.sections?.home);
  const tpvTaxRatePct = Number(businessConfig?.tpvTaxRatePct ?? 10);
  const brandName = businessConfig?.brandName || 'BaChan';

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

  // New Workflow States
  const [customerName, setCustomerName] = useState('');
  const [tableId, setTableId] = useState(() => businessConfig?.tpvDefaultChannel || 'Local');
  const [activeOrderId, setActiveOrderId] = useState(null);
  const [showOpenOrders, setShowOpenOrders] = useState(false);
  const [openOrdersList, setOpenOrdersList] = useState([]);
  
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

  // Delivery / Envío
  const [deliveryCost, setDeliveryCost] = useState(3.00);
  const [editingDelivery, setEditingDelivery] = useState(false);
  const [deliveryInput, setDeliveryInput] = useState('3.00');

  // 1. DATA FETCHING & SYNC
  const fetchTicketSeq = async () => {
    try {
      const { data, error } = await supabase
        .from('pos_config')
        .select('value')
        .eq('key', 'ticket_sequence')
        .single();
      
      if (error) throw error;
      setTicketSeq(Number(data.value?.last_number || 0));
    } catch (err) {
      console.warn('⚠️ TPV: Error fetching ticket sequence for preview:', err);
    }
  };

  useEffect(() => {
    fetchTicketSeq();
    // Load customers for POS autocomplete & CRM sync
    getCustomers().then(res => {
      if (res?.data) setSavedCustomers(res.data);
    });
  }, []);

  const resetTicketCounter = async () => {
    if (window.confirm("¿Seguro que quieres reiniciar la numeración de tickets al #0001? (Esto afectará a todos los dispositivos)")) {
      const { error } = await supabase
        .from('pos_config')
        .update({ value: { last_number: 0 } })
        .eq('key', 'ticket_sequence');
      
      if (error) {
        alert("Error al reiniciar: " + error.message);
      } else {
        fetchTicketSeq();
        alert("Numeración reiniciada. El próximo ticket será el #0001.");
      }
    }
  };

  const fetchProducts = async () => {
    setLoading(true);
    console.log('🔄 TPV: Fetching fresh menu_items from Supabase...');
    try {
      const { data, error } = await supabase
        .from('menu_items')
        .select('*')
        .eq('active', true);

      if (error) {
        console.error('❌ TPV Fetch error:', error);
        throw error;
      }
      
      const localOrderMap = JSON.parse(localStorage.getItem('bachan_tpv_products_order') || '{}');

      const mapped = (data || []).map(r => {
        let itemSort = 0;
        if (localOrderMap[r.id] !== undefined) {
          itemSort = Number(localOrderMap[r.id]);
        } else if (r.sort_order !== undefined && r.sort_order !== null) {
          itemSort = Number(r.sort_order);
        }

        return {
          ...r,
          sort_order: itemSort,
          price: r.price || 0,
          image_url: r.image_url,
          quantity_multiplier: r.quantity_multiplier || 1
        };
      });

      const sorted = mapped.sort((a, b) => {
        const orderA = Number(a.sort_order) || 0;
        const orderB = Number(b.sort_order) || 0;
        if (orderA !== orderB) return orderA - orderB;
        return (a.name || '').localeCompare(b.name || '');
      });

      console.log(`✅ TPV: Fetched ${sorted.length} active menu_items with sort_order.`);
      setProducts(sorted);
    } catch (err) {
      console.error('❌ TPV Fetch error (Check RLS Policies):', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchProducts();
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    // Watch menu_items for any changes (e.g. changing category or price)
    const channel = supabase.channel('pos-menu-changes')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'menu_items' }, () => {
        fetchProducts(); // Re-fetch from network
      })
      .subscribe();

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      supabase.removeChannel(channel);
    };
  }, []);

  useEffect(() => {
    localStorage.setItem('bachan_tpv_settings', JSON.stringify(viewSettings));
  }, [viewSettings]);

  useEffect(() => {
    localStorage.setItem('bachan_tpv_cart', JSON.stringify(cart));
  }, [cart]);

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

  // 3. CART LOGIC
  const addToCart = (product, modifier = null) => {
    // Si el producto tiene modificadores y no se ha seleccionado uno todavía, abrimos el modal
    if (product.modifiers && product.modifiers.length > 0 && !modifier) {
      setPendingModifierProduct(product);
      return;
    }

    const qtyToAdd = entryQuantity === '' ? 1 : Number(entryQuantity);
    const itemId = modifier ? `${product.id}-${modifier}` : product.id;
    const itemName = modifier ? `${product.name} (${modifier})` : product.name;

    setCart(prev => {
      const existing = prev.find(i => i.cartId === itemId);
      let nextCart;
      if (existing) {
        nextCart = prev.map(i => i.cartId === itemId ? { ...i, quantity: i.quantity + qtyToAdd } : i);
      } else {
        nextCart = [...prev, { 
          ...product, 
          cartId: itemId,
          name: itemName,
          modifier,
          quantity: qtyToAdd, 
          quantity_multiplier: product.quantity_multiplier || 1,
          price: product.price || product.sale_price || 0,
          cost: Number(product.cost || 0)
        }];
      }
      return nextCart;
    });
    setEntryQuantity('');
    setPendingModifierProduct(null);
  };

  const updateQuantity = (cartId, delta) => {
    setCart(prev => prev.map(item => {
      if (item.cartId === cartId) {
        const newQty = Math.max(0, item.quantity + delta);
        return { ...item, quantity: newQty };
      }
      return item;
    }).filter(i => i.quantity > 0));
  };

  const fetchOpenOrders = async (silent = false) => {
    if (!silent) setIsProcessing(true);
    try {
      const { data, error } = await supabase
        .from('orders')
        .select('*')
        .eq('status', 'pending')
        .order('created_at', { ascending: false });
      if (error) throw error;
      setOpenOrdersList(data || []);
      return data;
    } catch (err) {
      console.error("Error cargando cuentas abiertas:", err);
      if (!silent) alert("Error cargando cuentas abiertas: " + err.message);
    } finally {
      if (!silent) setIsProcessing(false);
    }
  };

  const handleOpenOrdersClick = async () => {
    await fetchOpenOrders();
    setShowOpenOrders(true);
  };

  const loadOpenOrder = (order) => {
    setCart(order.items || []);
    setCustomerName(order.customer_name || '');
    setTableId(order.table_id || 'Delivery');
    setDiscountValue(Number(order.discount_amount_input || 0));
    setDiscountType(order.discount_type || 'percent');
    const savedDelivery = Number(order.delivery_cost ?? 3.00);
    setDeliveryCost(savedDelivery);
    setDeliveryInput(savedDelivery.toFixed(2));
    setActiveOrderId(order.id);
    setShowOpenOrders(false);
  };

  const handleDeleteOrder = async (e, orderId) => {
    e.stopPropagation();
    if (!window.confirm("¿Seguro que quieres borrar este pedido pendiente?")) return;
    
    setIsProcessing(true);
    try {
      const { error } = await supabase.from('orders').delete().eq('id', orderId);
      if (error) throw error;
      await fetchOpenOrders(true);
    } catch (err) {
      alert("Error borrando pedido: " + err.message);
    } finally {
      setIsProcessing(false);
    }
  };

  const subtotal = Number(cart.reduce((sum, item) => sum + ((Number(item.price) || 0) * item.quantity), 0));
  const calculatedDiscount = discountType === 'percent' 
    ? Number(subtotal * (Number(discountValue) / 100)) 
    : Number(discountValue);
  // El total incluye: subtotal - descuento + envío/delivery
  const cartTotal = Math.max(0, subtotal - calculatedDiscount + Number(deliveryCost || 0));

  const handleSaveOrder = async (action, method = null) => {
    try {
      // 1. Definición clara de la intención (Marchar vs Cobrar)
      const isCharge = action === 'charge';
      console.log(`--- Iniciando ${isCharge ? 'COBRO' : 'MARCHA'} ---`, { cartTotal, isCharge, method });
      
      const finalCustomerName = customerName.trim() || 'Cliente Delivery';
      
      if (cartTotal <= 0) {
        console.warn('⚠️ Carrito vacío');
        if (action === 'march') return; // En marcha bloqueamos si está vacío
      }

      setIsProcessing(true);
    
      let ticketNumber = '';
      let originalCreatedAt = new Date().toISOString();
      const year = new Date().getFullYear();
      
      if (activeOrderId) {
        // Reuse existing ticket number for open orders
        const existing = openOrdersList.find(o => o.id === activeOrderId);
        ticketNumber = existing?.ticket_number || `T-${year}-OPEN`;
        if (existing?.created_at) originalCreatedAt = existing.created_at;
      } else {
        // ATOMIC SYNC: Fetch next sequence from Supabase RPC
        console.log('🔄 TPV: Requesting next ticket sequence from Supabase...');
        const { data: nextSeq, error: seqError } = await supabase.rpc('increment_ticket_sequence');
        
        if (seqError) {
          console.error('❌ TPV: Error fetching sequence:', seqError);
          // Fallback minimal safe numbering if RPC fails (should not happen in production)
          ticketNumber = `T-${year}-ERR-${Date.now().toString().slice(-4)}`;
        } else {
          ticketNumber = `T-${year}-${String(nextSeq).padStart(4, '0')}`;
          console.log(`✅ TPV: Atomic Ticket Sequence assigned: ${ticketNumber}`);
        }
      }
      
      // 3. Preparación de datos para Supabase
      const orderData = {
        customer_name: finalCustomerName,
        customer_id: selectedCustomerObj?.id || null,
        customer_phone: selectedCustomerObj?.phone || null,
        table_id: tableId,
        ticket_number: ticketNumber,
        total: cartTotal,
        tax_amount: tpvTaxRatePct > 0 ? cartTotal - (cartTotal / (1 + tpvTaxRatePct / 100)) : 0,
        discount_amount: calculatedDiscount,
        discount_amount_input: discountValue,
        discount_type: discountType,
        delivery_cost: Number(deliveryCost || 0),
        sold_at: isCharge ? new Date().toISOString() : null,
        created_at: originalCreatedAt,
        items: cart.map(i => ({ 
          id: i.id, 
          name: i.name, 
          quantity: i.quantity, 
          price: i.price,
          cost: Number(i.cost || 0),
          modifier: i.modifier,
          recipe_id: i.recipe_id,
          ingredient_id: i.ingredient_id,
          quantity_multiplier: i.quantity_multiplier || 1
        })),
        status: action === 'charge' ? 'completed' : 'pending', 
        payment_method: action === 'charge' ? method : null,
        staff_id: activeStaff?.id || null,
        staff_name: activeStaff?.name || null,
      };

      let error;
      if (activeOrderId) {
        const res = await supabase.from('orders').update(orderData).eq('id', activeOrderId);
        error = res.error;
      } else {
        const res = await supabase.from('orders').insert([orderData]);
        error = res.error;
      }
      
      if (error) throw error;
      
      // Refresh list in background
      fetchOpenOrders(true);

      if (action === 'charge') {
        await deductStockForOrder(orderData);
        setLastSavedOrder(orderData);
        setSaleSuccess(true);
        fetchTicketSeq();
        if (viewSettings.autoPrintKitchen) {
          printKitchenTicket(orderData, { brandName });
        }
        setCart([]);
        setCustomerName('');
        setSelectedCustomerObj(null);
        setActiveOrderId(null);
        setDeliveryCost(3.00);
        setDeliveryInput('3.00');
      } else {
        setCart([]);
        setCustomerName('');
        setSelectedCustomerObj(null);
        setTableId('Delivery');
        setDiscountValue(0);
        setDiscountType('percent');
        setDeliveryCost(3.00);
        setDeliveryInput('3.00');
        setActiveOrderId(null);
        fetchTicketSeq();
      }
    } catch (err) {
      console.error('❌ ERROR CRÍTICO EN handleSaveOrder:', err);
      alert(`ERROR CRÍTICO: ${err.message}\nRevisa la consola para más detalles.`);
    } finally {
      setIsProcessing(false);
      console.log('--- Fin del proceso de guardado ---');
    }
  };

  // 4. FILTERS & GRID
  useEffect(() => {
    console.log('🎯 TPV: Categoría activa seleccionada:', activeCategory);
    console.log('📊 TPV: Total productos en memoria:', products.length);
  }, [activeCategory, products]);

  const activeCategories = (categories || [])
    .filter(c => c.is_active)
    .sort((a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0));

  const filteredProducts = products.filter(p => String(p.menu_category_id) === String(activeCategory));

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
             <div className="pos-header-actions">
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
                    title={cashOpenSession ? 'Caja abierta: abrir arqueo, movimientos o Cierre Z' : 'Caja cerrada: pulsar para abrir turno'}
                  >
                    {cashOpenSession ? <LockOpen size={15} /> : <Lock size={15} />}
                    <span>{cashOpenSession ? 'Caja Abierta · Arqueo' : 'Abrir Caja'}</span>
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
                    title="Estado de caja (solo mandos pueden abrir o cerrar caja)"
                  >
                    {cashOpenSession ? <LockOpen size={14} /> : <Lock size={14} />}
                    <span>{cashOpenSession ? 'Caja Abierta' : 'Caja Cerrada'}</span>
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setShowAllergenPanel(prev => !prev)}
                  className={`pos-allergen-btn ${showAllergenPanel || excludedAllergens.length > 0 ? 'active' : ''}`}
                  title="Filtrar platos por alérgenos y ver leyenda (UE 1169/2011)"
                >
                   <ShieldAlert size={16} />
                   <span>Alérgenos</span>
                   {excludedAllergens.length > 0 && (
                     <span className="pos-allergen-count">{excludedAllergens.length}</span>
                   )}
                </button>
                <button 
                  onClick={handleOpenOrdersClick} 
                  className={`pos-open-orders-btn pos-open-orders-desktop ${openOrdersList.length > 0 ? 'has-orders' : ''}`}
                  title="Ver Cuentas Abiertas"
                >
                   <LayoutGrid size={16}/>
                   <span>Cuentas Abiertas</span>
                   {openOrdersList.length > 0 && <div className="pos-order-count-badge">{openOrdersList.length}</div>}
                </button>
                <button onClick={() => fetchProducts()} className="pos-icon-btn" title="Refrescar"><RefreshCw size={20} className={loading ? 'animate-spin' : ''}/></button>
                <button onClick={() => setShowSettings(true)} className="pos-icon-btn" title="Ajustes"><Settings size={20}/></button>
                {canSeeHome && (
                  <button onClick={() => window.location.href='/'} className="btn-dashboard">
                     <LayoutGrid size={18}/>
                     <span>Inicio</span>
                  </button>
                )}
             </div>
          </div>
          <nav className="pos-category-nav">
             <div className="pos-category-tabs">
               {activeCategories.map(cat => (
                 <button
                   key={cat.id}
                   onClick={() => setActiveCategory(cat.id)}
                   className={`pos-category-tab ${String(activeCategory) === String(cat.id) ? 'active' : ''}`}
                 >
                    {cat.name}
                 </button>
               ))}
             </div>
             
             {/* Solo Móvil: Botón compacto para cuentas abiertas */}
             <button 
               onClick={handleOpenOrdersClick} 
               className={`pos-open-orders-btn pos-open-orders-mobile ${openOrdersList.length > 0 ? 'has-orders' : ''}`}
               title="Cuentas Abiertas"
             >
                <LayoutGrid size={16}/>
                {openOrdersList.length > 0 && <div className="pos-order-count-badge">{openOrdersList.length}</div>}
             </button>
          </nav>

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
                      title={`Excluir platos con ${al.label}`}
                    >
                      <AllergenIcon id={al.id} size={13} />
                      <span>{al.label}</span>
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
                                <div className={`pos-card ${hasConflict ? 'allergen-conflict' : ''}`}>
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

                                   {/* Iconos de alérgenos en cabecera de tarjeta */}
                                   {productAllergens.length > 0 && (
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
                                      <div className="pos-card-name">{p.name}</div>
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
                <h2 className="pos-ticket-title">Venta Actual</h2>
                <div className="pos-ticket-number">Ticket #{String(ticketSeq + 1).padStart(4, '0')}</div>
             </div>
             <div className="flex items-center gap-3">
               {/* Botón Volver (Móvil) - Clon exacto de MARCHAR (Usando CSS nativo) */}
               <button 
                 onClick={() => setShowMobileCart(false)} 
                 className="pos-btn pos-btn-marchar pos-btn-volver md:hidden"
               >
                 <ArrowLeft size={16} strokeWidth={2.5} /> PRODUCTOS
               </button>
               <button onClick={() => setCart([])} className="pos-icon-btn flex items-center justify-center h-[40px] w-[40px] p-0" style={{ color: '#ef4444' }}><Trash2 size={22}/></button>
             </div>
         </header>

         {/* INPUTS CLIENTE/MESA */}
         <div className="pos-sidebar-inputs">
            <div className="pos-input-group">
               <label className="pos-label">Mesa / Zona</label>
               <select value={tableId} onChange={(e) => setTableId(e.target.value)} className="pos-select">
                  <option value="Local">Local</option>
                  <option value="Barra">Barra</option>
                  <option value="Mesa 1">Mesa 1</option>
                  <option value="Mesa 2">Mesa 2</option>
                  <option value="Mesa 3">Mesa 3</option>
                  <option value="Terraza 1">Terraza 1</option>
                  <option value="Take-Away">Take-Away (Para Llevar)</option>
                  <option value="Delivery">Delivery (Plataforma)</option>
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
                 <p className="pos-label">Ticket Vacío</p>
              </div>
            ) : cart.map(item => (
              <div key={item.cartId} className="pos-cart-item">
                 <div className="pos-item-info">
                    <div className="pos-item-name">{item.name}</div>
                    <div className="pos-item-price">Unit: {(item.price).toFixed(2)}€</div>
                 </div>
                 <div className="pos-qty-control">
                    <button onClick={() => updateQuantity(item.cartId, -1)} className="pos-qty-btn"><Minus size={14}/></button>
                    <span className="pos-qty-num">{item.quantity}</span>
                    <button onClick={() => updateQuantity(item.cartId, 1)} className="pos-qty-btn pos-qty-btn-dark"><Plus size={14}/></button>
                 </div>
                 <div className="pos-item-total">{(item.price * item.quantity).toFixed(2)}€</div>
              </div>
            ))}
         </div>

         {/* RESUMEN Y ACCIONES */}
         <footer className="pos-sidebar-footer">
            
            {/* BOTÓN DESCUENTO (bloqueado para perfiles sin descuento libre; mantiene dto automático de ficha cliente) */}
            {canApplyDiscounts ? (
              <button 
                onClick={() => setShowDiscountModal(true)} 
                className={`pos-discount-btn ${discountValue > 0 ? 'active' : ''}`}
              >
                 <Sparkles size={16}/>
                 <span>{discountValue > 0 ? `Descuento: ${discountValue}${discountType === 'percent' ? '%' : '€'}` : 'Aplicar Descuento'}</span>
              </button>
            ) : discountValue > 0 ? (
              <div
                className="pos-discount-btn active"
                style={{ cursor: 'default', opacity: 0.9 }}
                title="Descuento automático aplicado desde la ficha del cliente"
              >
                <Sparkles size={16} />
                <span>Dto. ficha cliente: {discountValue}{discountType === 'percent' ? '%' : '€'}</span>
              </div>
            ) : null}

            <div className="pos-summary-row"><span>Subtotal</span><span>{(subtotal).toFixed(2)}€</span></div>
            
            {discountValue > 0 && (
               <div className="pos-discount-summary">
                  <span>Descuento ({discountValue}{discountType === 'percent' ? '%' : '€'})</span>
                  <span>-{calculatedDiscount.toFixed(2)}€</span>
               </div>
            )}


             {/* ── ENVÍO / DELIVERY ─────────────────────────────────────── */}
             <div className="pos-summary-row" style={{ alignItems: 'center' }}>
               <span>🚴 Envío</span>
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

            <div className="pos-summary-row"><span>IVA (10%)</span><span>{(cartTotal - (cartTotal / 1.10)).toFixed(2)}€</span></div>
            <div className="pos-summary-total">
               <span className="pos-total-label">TOTAL</span>
               <span className="pos-total-amount">{cartTotal.toFixed(2)}€</span>
            </div>
            
            <div className="pos-actions">
               <button disabled={cartTotal <= 0 || isProcessing} onClick={() => handleSaveOrder('march')} className="pos-btn pos-btn-marchar">
                 {isProcessing ? <RefreshCw className="animate-spin" size={16}/> : <><Utensils size={16}/><span>Marchar</span></>}
               </button>
               <button disabled={cartTotal <= 0 || isProcessing} onClick={() => { console.log('--- Iniciando Checkout ---'); setShowCheckout(true); setShowMobileCart(false); }} className="pos-btn pos-btn-cobrar">
                 {isProcessing ? <RefreshCw className="animate-spin" size={16}/> : <><CreditCard size={16}/><span>Cobrar</span></>}
               </button>
            </div>
         </footer>
      </aside>

      {/* BOTÓN FLOTANTE CARRITO (MÓVIL) */}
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
                      {lastSavedOrder?.ticket_number ? `Ticket #${String(lastSavedOrder.ticket_number).split('-').pop()}` : 'Cobro completado'} · {(Number(lastSavedOrder?.total) || 0).toFixed(2)}€
                    </p>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '10px', width: '100%', marginTop: '20px' }}>
                      <button
                        type="button"
                        className="pos-btn pos-btn-marchar"
                        style={{ padding: '14px 10px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}
                        onClick={() => lastSavedOrder && printKitchenTicket(lastSavedOrder, { brandName })}
                      >
                        <ChefHat size={18} /> Comanda Cocina
                      </button>
                      <button
                        type="button"
                        className="pos-btn pos-btn-cobrar"
                        style={{ padding: '14px 10px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}
                        onClick={() => lastSavedOrder && printCustomerReceipt(lastSavedOrder, { brandName, taxRatePct: tpvTaxRatePct })}
                      >
                        <Printer size={18} /> Ticket / Cajón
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
                        { id: 'Local', label: 'Local' },
                        { id: 'Take-Away', label: 'Take-Away' },
                        { id: 'Delivery', label: 'Delivery' },
                      ].map(ch => {
                        const isActive =
                          ch.id === 'Delivery'
                            ? String(tableId || '').toLowerCase().includes('delivery')
                            : ch.id === 'Take-Away'
                              ? ['take-away', 'para llevar', 'recogida'].includes(String(tableId || '').toLowerCase())
                              : !String(tableId || '').toLowerCase().includes('delivery') &&
                                !['take-away', 'para llevar', 'recogida'].includes(String(tableId || '').toLowerCase());
                        return (
                          <button
                            key={ch.id}
                            type="button"
                            onClick={() => setTableId(ch.id)}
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
                    
                    <div className="pos-payment-grid">
                       <button onClick={() => handleSaveOrder('charge', 'cash')} disabled={isProcessing} className="pos-payment-btn cash"><Banknote size={40}/> Efectivo</button>
                       <button onClick={() => handleSaveOrder('charge', 'card')} disabled={isProcessing} className="pos-payment-btn card"><CreditCard size={40}/> Tarjeta</button>
                       <button onClick={() => handleSaveOrder('charge', 'bizum')} disabled={isProcessing} className="pos-payment-btn bizum"><Coffee size={40}/> Bizum</button>
                    </div>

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

      {/* CUENTAS ABIERTAS MODAL */}
      {showOpenOrders && (
         <div className="pos-modal-overlay">
            <div className="pos-modal-content" style={{ maxWidth: '900px', maxHeight: '85vh', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
               <div className="pos-modal-body" style={{ flex: 1, overflowY: 'auto' }}>
                 <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '32px' }}>
                    <div>
                       <h2 className="pos-modal-title">Cuentas Abiertas</h2>
                       <p className="pos-modal-subtitle">Comandas pendientes</p>
                    </div>
                    <button onClick={() => setShowOpenOrders(false)} className="pos-modal-close"><X size={32}/></button>
                 </div>
                 
                 <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '16px' }}>
                    {openOrdersList.map(order => (
                       <div key={order.id} onClick={() => loadOpenOrder(order)} className="pos-open-order-card" style={{ cursor: 'pointer' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '16px' }}>
                             <div style={{ flex: 1 }}>
                                <div style={{ fontWeight: 900, fontSize: '1.2rem', textTransform: 'uppercase', lineHeight: 1 }}>{order.customer_name}</div>
                                <div className="pos-badge" style={{ marginTop: '8px', display: 'inline-block' }}>EN COCINA</div>
                             </div>
                             <button onClick={(e) => handleDeleteOrder(e, order.id)} className="pos-btn-delete-order">
                                <Trash2 size={20} />
                             </button>
                          </div>
                          <div style={{ fontSize: '10px', fontWeight: 800, color: '#94a3b8', textTransform: 'uppercase', marginBottom: '12px' }}>
                             {order.table_id} • Pedido #{order.ticket_number?.split('-').pop()}
                          </div>
                          <div style={{ borderTop: '1px solid #f1f5f9', paddingTop: '12px', marginTop: 'auto' }}>
                             <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                <span style={{ fontWeight: 800, fontSize: '1.1rem' }}>Total</span>
                                <span style={{ fontWeight: 900, fontSize: '1.2rem', color: '#2563eb' }}>{(Number(order.total) || 0).toFixed(2)}€</span>
                             </div>
                          </div>
                       </div>
                    ))}
                 </div>
               </div>
            </div>
         </div>
      )}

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
                    style={{ width: '100%', padding: '20px', background: viewSettings.isEditMode ? '#10b981' : '#f59e0b', color: 'white', marginBottom: '12px' }}
                  >
                     {viewSettings.isEditMode ? 'Guardar Cambios' : 'Modo Reordenar'}
                  </button>

                  <button 
                    onClick={resetTicketCounter}
                    className="pos-btn" 
                    style={{ width: '100%', padding: '16px', background: '#f8fafc', color: '#ef4444', border: '1px solid #fee2e2' }}
                  >
                     Reiniciar Contador de Tickets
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
      />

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
