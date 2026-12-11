import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import {
  ShoppingBag,
  Plus,
  Minus,
  X,
  CheckCircle2,
  ShieldAlert,
  PauseCircle,
  AlertTriangle,
  MapPin,
  Clock,
} from 'lucide-react';
import { supabase } from '../lib/supabaseClient';
import { useAppSettings } from '../hooks/useAppSettings';
import { useLanguage } from '../i18n/LanguageContext';
import { ALLERGENS, normalizeAllergenList } from '../lib/allergens';
import { AllergenBadges, AllergenIcon } from './Common/AllergenBadges';
import LanguageToggle from './Common/LanguageToggle';

function isItemSoldOut(item) {
  if (!item) return true;
  if (item.is_sold_out === true) return true;
  if (item.in_stock === false || item.out_of_stock === true) return true;
  if (item.daily_stock_remaining !== null && item.daily_stock_remaining !== undefined && Number(item.daily_stock_remaining) <= 0) {
    return true;
  }
  return false;
}

function parseSubmitError(err) {
  const raw = String(err?.message || err?.details || err || 'Hubo un error enviando tu pedido.');
  if (raw.includes('QR_PAUSED:')) {
    return {
      code: 'QR_PAUSED',
      message: raw.split('QR_PAUSED:')[1].trim() || 'Los pedidos QR están pausados temporalmente.',
    };
  }
  if (raw.includes('SOLD_OUT:')) {
    return {
      code: 'SOLD_OUT',
      message: raw.split('SOLD_OUT:')[1].trim() || 'Uno de los platos seleccionados acaba de agotarse.',
    };
  }
  return {
    code: 'GENERIC',
    message: raw,
  };
}

export default function OrderingPortal() {
  const { tableCode } = useParams();
  const [searchParams] = useSearchParams();
  const normalizedTableCode = tableCode ? String(tableCode).trim().toUpperCase() : '';
  const isTableQr = Boolean(normalizedTableCode);

  const { businessConfig } = useAppSettings();
  const {
    t,
    lang,
    isJa,
    setLang,
    getLocalizedName,
    getLocalizedDescription,
    translateAllergen,
  } = useLanguage();

  // Soportar ?lang=ja o ?lang=es directamente en URLs QR
  useEffect(() => {
    const qLang = searchParams.get('lang');
    if (qLang === 'ja' || qLang === 'jp' || qLang === 'es') {
      setLang(qLang);
    }
  }, [searchParams, setLang]);

  const [menu, setMenu] = useState([]);
  const [cart, setCart] = useState([]);
  const [loading, setLoading] = useState(true);
  const [excludedAllergens, setExcludedAllergens] = useState([]);
  const [resolvedTable, setResolvedTable] = useState(null);

  const showAllergens = businessConfig?.publicShowAllergens !== false;
  const showOutOfStock = Boolean(businessConfig?.publicShowOutOfStock);
  const qrPaused = Boolean(businessConfig?.qrOrderingPaused);
  const qrPauseMessage = isJa
    ? t('qr.pausedDefault')
    : businessConfig?.qrPauseMessage || t('qr.pausedDefault');
  const qrEstimatedWaitMin = Number(businessConfig?.qrEstimatedWaitMin || 15);

  // Modal / Form States
  const [showCartModal, setShowCartModal] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitSuccess, setSubmitSuccess] = useState(false);
  const [submitError, setSubmitError] = useState(null);
  const [inlineNotice, setInlineNotice] = useState('');

  const [formData, setFormData] = useState({
    name: '',
    phone: '',
    time: '',
    notes: '',
  });

  const fetchMenu = useCallback(async (silent = false) => {
    try {
      if (!silent) setLoading(true);
      const { data, error } = await supabase.rpc('get_public_menu');
      if (error) throw error;
      setMenu(data || []);
    } catch (err) {
      console.error('Error cargando menú público:', err);
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  // Carga inicial + Realtime sobre menu_items para 86 / stock limitado en tiempo real
  useEffect(() => {
    fetchMenu(false);

    const channel = supabase
      .channel('public:menu_items:qr')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'menu_items' }, () => {
        fetchMenu(true);
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [fetchMenu]);

  // Resolver mesa física si se accede vía /qr/:tableCode
  useEffect(() => {
    if (!normalizedTableCode) {
      setResolvedTable(null);
      return;
    }
    let active = true;
    (async () => {
      try {
        const { data } = await supabase
          .from('restaurant_tables')
          .select('id, code, label, zone')
          .ilike('code', normalizedTableCode)
          .eq('is_active', true)
          .maybeSingle();
        if (active && data) {
          setResolvedTable(data);
        }
      } catch {
        // Fallback silencioso: mostrará el código directamente
      }
    })();
    return () => {
      active = false;
    };
  }, [normalizedTableCode]);

  // Sincronizar carrito si algún plato pasa a 86 o baja su daily_stock_remaining en vivo
  useEffect(() => {
    if (!menu.length) return;
    setCart((prev) =>
      prev
        .map((cartItem) => {
          const fresh = menu.find((m) => m.id === cartItem.id);
          if (!fresh || isItemSoldOut(fresh)) return null;
          const cap =
            fresh.daily_stock_remaining !== null && fresh.daily_stock_remaining !== undefined
              ? Number(fresh.daily_stock_remaining)
              : Infinity;
          return {
            ...cartItem,
            price: Number(fresh.price),
            daily_stock_remaining: fresh.daily_stock_remaining,
            quantity: Math.min(cartItem.quantity, cap),
          };
        })
        .filter((item) => item && item.quantity > 0)
    );
  }, [menu]);

  const toggleExcludedAllergen = (id) => {
    setExcludedAllergens((prev) =>
      prev.includes(id) ? prev.filter((a) => a !== id) : [...prev, id]
    );
  };

  const visibleMenu = useMemo(() => {
    return menu.filter((item) => {
      const soldOut = isItemSoldOut(item);
      if (!showOutOfStock && soldOut) return false;

      if (showAllergens && excludedAllergens.length > 0) {
        const itemAllergens = normalizeAllergenList(item.allergens);
        if (excludedAllergens.some((ex) => itemAllergens.includes(ex))) return false;
      }
      return true;
    });
  }, [menu, excludedAllergens, showAllergens, showOutOfStock]);

  // Franjas horarias desde businessConfig (para /carta Take-Away)
  const timeSlots = useMemo(() => {
    const buildSlots = (startStr, endStr) => {
      const [sh, sm] = String(startStr || '13:00').split(':').map(Number);
      const [eh, em] = String(endStr || '16:00').split(':').map(Number);
      if (!Number.isFinite(sh) || !Number.isFinite(eh)) return [];
      const out = [];
      let cur = sh * 60 + (sm || 0);
      const end = eh * 60 + (em || 0);
      while (cur <= end && out.length < 32) {
        const h = Math.floor(cur / 60);
        const m = cur % 60;
        out.push(`${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`);
        cur += 30;
      }
      return out;
    };
    return [
      ...buildSlots(businessConfig?.publicLunchStart || '13:00', businessConfig?.publicLunchEnd || '16:00'),
      ...buildSlots(businessConfig?.publicDinnerStart || '20:00', businessConfig?.publicDinnerEnd || '23:30'),
    ];
  }, [
    businessConfig?.publicLunchStart,
    businessConfig?.publicLunchEnd,
    businessConfig?.publicDinnerStart,
    businessConfig?.publicDinnerEnd,
  ]);

  const showTempNotice = (msg) => {
    setInlineNotice(msg);
    setTimeout(() => {
      setInlineNotice((prev) => (prev === msg ? '' : prev));
    }, 3200);
  };

  const addToCart = (product) => {
    const displayName = getLocalizedName(product);
    if (qrPaused) {
      showTempNotice(t('qr.errPaused'));
      return;
    }
    if (isItemSoldOut(product)) {
      showTempNotice(t('qr.errSoldOut', { name: displayName }));
      return;
    }

    const stockLimit =
      product.daily_stock_remaining !== null && product.daily_stock_remaining !== undefined
        ? Number(product.daily_stock_remaining)
        : Infinity;

    setCart((prev) => {
      const existing = prev.find((item) => item.id === product.id);
      if (existing) {
        if (existing.quantity >= stockLimit) {
          showTempNotice(t('qr.errMaxStock', { count: stockLimit, name: displayName }));
          return prev;
        }
        return prev.map((item) =>
          item.id === product.id ? { ...item, quantity: item.quantity + 1 } : item
        );
      }
      return [...prev, { ...product, price: Number(product.price || 0), quantity: 1 }];
    });
  };

  const updateQuantity = (id, delta) => {
    setCart((prev) =>
      prev
        .map((item) => {
          if (item.id !== id) return item;
          const stockLimit =
            item.daily_stock_remaining !== null && item.daily_stock_remaining !== undefined
              ? Number(item.daily_stock_remaining)
              : Infinity;
          const nextQty = Math.min(stockLimit, Math.max(0, item.quantity + delta));
          if (delta > 0 && item.quantity >= stockLimit) {
            showTempNotice(t('qr.errMaxStock', { count: stockLimit, name: getLocalizedName(item) }));
          }
          return { ...item, quantity: nextQty };
        })
        .filter((i) => i.quantity > 0)
    );
  };

  const cartTotal = cart.reduce((sum, item) => sum + Number(item.price || 0) * item.quantity, 0);
  const cartQty = cart.reduce((sum, item) => sum + item.quantity, 0);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitError(null);

    if (qrPaused) {
      setSubmitError({ code: 'QR_PAUSED', message: qrPauseMessage });
      return;
    }

    if (!isTableQr && (!formData.name.trim() || !formData.phone.trim() || !formData.time)) {
      setSubmitError({
        code: 'VALIDATION',
        message: isJa
          ? 'お名前・お電話番号・お受け取り時間をすべてご入力ください。'
          : 'Por favor completa nombre, teléfono y hora de recogida.',
      });
      return;
    }
    if (cart.length === 0) return;

    setIsSubmitting(true);
    try {
      const tableDisplayName = resolvedTable?.label || (normalizedTableCode ? `Mesa ${normalizedTableCode}` : '');
      const orderData = {
        customer_name: formData.name.trim() || (isTableQr ? tableDisplayName : 'Cliente Web'),
        customer_contact: formData.phone.trim() || null,
        delivery_time: isTableQr ? 'Sala' : formData.time,
        table_code: isTableQr ? normalizedTableCode : null,
        notes: formData.notes.trim() || null,
        total: Number(cartTotal.toFixed(2)),
        items: cart.map((item) => ({
          id: item.id,
          name: item.name,
          quantity: item.quantity,
          price: Number(item.price || 0),
          quantity_multiplier: item.quantity_multiplier || 1,
        })),
      };

      const { error } = await supabase.rpc('submit_guest_order', { p_order: orderData });
      if (error) throw error;

      setSubmitSuccess(true);
      setCart([]);
      setFormData((prev) => ({ ...prev, notes: '' }));
      fetchMenu(true);

      setTimeout(() => {
        setSubmitSuccess(false);
        setShowCartModal(false);
      }, 4500);
    } catch (err) {
      console.error('Error al enviar el pedido:', err);
      const parsed = parseSubmitError(err);
      setSubmitError(parsed);
      if (parsed.code === 'SOLD_OUT') {
        fetchMenu(true);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const tableHeaderLabel = resolvedTable
    ? `${resolvedTable.label} (${resolvedTable.code})`
    : normalizedTableCode
      ? `Mesa ${normalizedTableCode}`
      : null;

  return (
    <div style={{ backgroundColor: '#0b1120', minHeight: '100vh', color: '#f8fafc', paddingBottom: '96px', fontFamily: 'var(--font-base)' }}>
      {/* Header Estético con Identificación de Mesa QR, Idioma ES/日本語 y Filtro de Alérgenos (UE 1169/2011) */}
      <header style={{ position: 'relative', padding: '20px 16px 16px', textAlign: 'center', borderBottom: '1px solid rgba(255,255,255,0.1)', background: 'linear-gradient(180deg, #0f172a 0%, #0b1120 100%)' }}>
        <div style={{ position: 'absolute', top: '14px', right: '14px', zIndex: 5 }}>
          <LanguageToggle variant="dark" />
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '6px' }}>
          <img
            src="/bachan-header-logo.png"
            alt={businessConfig?.brandName || 'BaChan'}
            style={{ height: '36px', width: 'auto', display: 'block' }}
          />
          <p style={{ margin: '2px 0 8px 0', color: '#94a3b8', fontSize: '0.82rem', letterSpacing: '0.12em', textTransform: 'uppercase' }}>
            {isJa ? t('qr.subtitle') : (businessConfig?.brandSubtitle || 'Teishoku & Izakaya')}
          </p>

          {tableHeaderLabel && (
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '6px 14px',
                borderRadius: '999px',
                background: 'rgba(245, 230, 200, 0.14)',
                border: '1px solid rgba(245, 230, 200, 0.45)',
                color: '#f5e6c8',
                fontSize: '0.82rem',
                fontWeight: 800,
                marginBottom: '8px',
              }}
            >
              <MapPin size={14} />
              <span>{isJa ? `店内オーダー · ${tableHeaderLabel}` : `Pedido en Sala · ${tableHeaderLabel}`}</span>
            </div>
          )}
        </div>

        {/* Banner de Pausa de Emergencia QR */}
        {qrPaused && (
          <div
            role="alert"
            style={{
              maxWidth: '960px',
              margin: '10px auto 12px',
              padding: '14px 16px',
              borderRadius: '14px',
              background: 'rgba(245, 158, 11, 0.14)',
              border: '1px solid rgba(245, 158, 11, 0.5)',
              color: '#fde68a',
              textAlign: 'left',
              display: 'flex',
              alignItems: 'flex-start',
              gap: '12px',
            }}
          >
            <PauseCircle size={22} style={{ flexShrink: 0, marginTop: '2px', color: '#fbbf24' }} />
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 900, fontSize: '0.92rem', marginBottom: '2px', color: '#fef3c7' }}>
                {t('qr.pausedTitle')}
              </div>
              <div style={{ fontSize: '0.84rem', lineHeight: 1.45, color: '#fde68a' }}>
                {qrPauseMessage}
              </div>
              {qrEstimatedWaitMin > 0 && (
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', marginTop: '6px', fontSize: '0.76rem', fontWeight: 700, color: '#fbbf24' }}>
                  <Clock size={13} /> {t('qr.estimatedWait', { min: qrEstimatedWaitMin })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Filtro de Alérgenos */}
        {showAllergens && (
          <div style={{ maxWidth: '1000px', margin: '8px auto 0', textAlign: 'left' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '8px', flexWrap: 'wrap' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.78rem', color: '#cbd5e1', fontWeight: 700 }}>
                <ShieldAlert size={14} color="#fbbf24" />
                {excludedAllergens.length > 0
                  ? isJa
                    ? `${excludedAllergens.length}件のアレルゲンを含む料理を非表示中`
                    : `Ocultando platos con ${excludedAllergens.length} alérgeno(s)`
                  : t('qr.allergenFilterTitle')}
              </span>
              {excludedAllergens.length > 0 && (
                <button
                  type="button"
                  onClick={() => setExcludedAllergens([])}
                  style={{
                    background: 'rgba(239,68,68,0.18)',
                    border: '1px solid rgba(239,68,68,0.45)',
                    color: '#fca5a5',
                    fontSize: '0.72rem',
                    fontWeight: 700,
                    padding: '3px 10px',
                    borderRadius: '999px',
                    cursor: 'pointer',
                  }}
                >
                  {t('qr.clearFilters')}
                </button>
              )}
            </div>
            <div style={{ display: 'flex', gap: '6px', overflowX: 'auto', paddingBottom: '4px' }}>
              {ALLERGENS.map((al) => {
                const selected = excludedAllergens.includes(al.id);
                const alLabel = translateAllergen(al.id);
                return (
                  <button
                    key={al.id}
                    type="button"
                    onClick={() => toggleExcludedAllergen(al.id)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      padding: '5px 10px',
                      borderRadius: '999px',
                      border: selected ? '1px solid #ef4444' : '1px solid rgba(255,255,255,0.16)',
                      background: selected ? '#dc2626' : 'rgba(255,255,255,0.06)',
                      color: selected ? '#ffffff' : '#e2e8f0',
                      fontSize: '0.74rem',
                      fontWeight: 700,
                      whiteSpace: 'nowrap',
                      cursor: 'pointer',
                      flexShrink: 0,
                    }}
                    title={isJa ? alLabel : al.description}
                  >
                    <AllergenIcon id={al.id} size={13} />
                    <span>{alLabel}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </header>

      {/* Aviso efímero no bloqueante */}
      {inlineNotice && (
        <div
          style={{
            position: 'fixed',
            top: '16px',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 120,
            background: '#1e293b',
            border: '1px solid rgba(245, 230, 200, 0.45)',
            color: '#fef3c7',
            padding: '10px 18px',
            borderRadius: '999px',
            fontWeight: 700,
            fontSize: '0.84rem',
            boxShadow: '0 10px 30px rgba(0,0,0,0.45)',
            whiteSpace: 'nowrap',
          }}
        >
          {inlineNotice}
        </div>
      )}

      {/* Grid de Platos */}
      <main style={{ maxWidth: '1000px', margin: '0 auto', padding: '20px 16px' }}>
        {loading ? (
          <div style={{ textAlign: 'center', padding: '60px', opacity: 0.6 }}>{t('qr.loadingMenu')}</div>
        ) : visibleMenu.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '60px', opacity: 0.75 }}>
            {t('qr.emptyMenu')}
          </div>
        ) : (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(270px, 1fr))',
              gap: '20px',
            }}
          >
            {visibleMenu.map((item) => {
              const soldOut = isItemSoldOut(item);
              const limited =
                !soldOut &&
                item.daily_stock_remaining !== null &&
                item.daily_stock_remaining !== undefined;
              const inCart = cart.find((c) => c.id === item.id);
              const disabledAdd = soldOut || qrPaused;

              return (
                <div
                  key={item.id}
                  style={{
                    backgroundColor: '#131c31',
                    borderRadius: '16px',
                    border: soldOut ? '1px solid rgba(239,68,68,0.3)' : '1px solid rgba(255,255,255,0.08)',
                    overflow: 'hidden',
                    display: 'flex',
                    flexDirection: 'column',
                    opacity: soldOut ? 0.62 : 1,
                  }}
                >
                  <div
                    style={{
                      position: 'relative',
                      height: '200px',
                      backgroundColor: '#1e293b',
                      backgroundImage: item.image_url ? `url(${item.image_url})` : 'none',
                      backgroundSize: 'cover',
                      backgroundPosition: 'center',
                      display: 'flex',
                      alignItems: 'flex-end',
                      padding: '12px',
                      filter: soldOut ? 'grayscale(70%)' : 'none',
                    }}
                  >
                    {!item.image_url && <div style={{ opacity: 0.25, margin: 'auto', fontSize: '0.85rem' }}>{isJa ? '写真なし' : 'Sin foto'}</div>}
                    {soldOut && (
                      <span
                        style={{
                          position: 'absolute',
                          top: '12px',
                          left: '12px',
                          background: '#dc2626',
                          color: '#fff',
                          fontWeight: 900,
                          fontSize: '0.72rem',
                          letterSpacing: '0.06em',
                          padding: '5px 10px',
                          borderRadius: '999px',
                        }}
                      >
                        {t('qr.soldOutBadge')}
                      </span>
                    )}
                    {limited && (
                      <span
                        style={{
                          position: 'absolute',
                          top: '12px',
                          right: '12px',
                          background: 'rgba(15, 23, 42, 0.86)',
                          border: '1px solid rgba(251, 191, 36, 0.55)',
                          color: '#fde68a',
                          fontWeight: 800,
                          fontSize: '0.72rem',
                          padding: '4px 10px',
                          borderRadius: '999px',
                        }}
                      >
                        {t('qr.lastUnits', { count: item.daily_stock_remaining })}
                      </span>
                    )}
                  </div>

                  <div style={{ padding: '16px 18px 18px', flex: 1, display: 'flex', flexDirection: 'column' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
                      <div style={{ margin: '0 0 6px 0' }}>
                        <h3 style={{ margin: 0, fontSize: '1.08rem', color: '#fff', lineHeight: 1.25 }}>
                          {getLocalizedName(item)}
                        </h3>
                        {isJa && item.name_ja && item.name_ja !== item.name && (
                          <div style={{ fontSize: '0.72rem', color: '#64748b', marginTop: '2px' }}>
                            {item.name}
                          </div>
                        )}
                      </div>
                      <span style={{ fontWeight: 900, color: '#f5e6c8', whiteSpace: 'nowrap' }}>
                        {Number(item.price || 0).toFixed(2)} €
                      </span>
                    </div>
                    <p style={{ margin: '0 0 12px 0', color: '#94a3b8', fontSize: '0.86rem', flex: 1, lineHeight: 1.45 }}>
                      {getLocalizedDescription(item) ||
                        (isJa
                          ? '出来立ての家庭的な日本料理をご用意しております。'
                          : 'Cocina casera japonesa elaborada al momento.')}
                    </p>
                    {showAllergens && Array.isArray(item.allergens) && item.allergens.length > 0 && (
                      <div style={{ marginBottom: '12px' }}>
                        <AllergenBadges allergens={item.allergens} size="sm" showLabels={false} maxVisible={10} darkTheme />
                      </div>
                    )}

                    {inCart && !disabledAdd ? (
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          background: 'rgba(245, 230, 200, 0.12)',
                          border: '1px solid rgba(245, 230, 200, 0.45)',
                          borderRadius: '10px',
                          padding: '6px 10px',
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => updateQuantity(item.id, -1)}
                          style={{ background: 'rgba(255,255,255,0.1)', border: 'none', color: '#fff', width: '32px', height: '32px', borderRadius: '8px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                        >
                          <Minus size={16} />
                        </button>
                        <span style={{ fontWeight: 900, color: '#f5e6c8', fontSize: '0.95rem' }}>
                          {isJa ? `カート内: ${inCart.quantity}点` : `${inCart.quantity} en tu pedido`}
                        </span>
                        <button
                          type="button"
                          onClick={() => updateQuantity(item.id, 1)}
                          style={{ background: '#f5e6c8', border: 'none', color: '#0f172a', width: '32px', height: '32px', borderRadius: '8px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                        >
                          <Plus size={16} />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={disabledAdd}
                        onClick={() => addToCart(item)}
                        style={{
                          width: '100%',
                          padding: '11px 14px',
                          backgroundColor: disabledAdd ? 'rgba(255,255,255,0.05)' : '#f5e6c8',
                          border: disabledAdd ? '1px solid rgba(255,255,255,0.12)' : 'none',
                          color: disabledAdd ? '#64748b' : '#0f172a',
                          borderRadius: '10px',
                          fontWeight: 900,
                          fontSize: '0.9rem',
                          cursor: disabledAdd ? 'not-allowed' : 'pointer',
                        }}
                      >
                        {soldOut
                          ? t('qr.soldOutBadge')
                          : qrPaused
                            ? (isJa ? '注文一時停止中' : 'Pedidos pausados')
                            : (isJa ? '注文に追加' : 'Añadir al pedido')}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      {/* Botón flotante al carrito */}
      {cart.length > 0 && !qrPaused && (
        <div style={{ position: 'fixed', bottom: '20px', left: '0', right: '0', display: 'flex', justifyContent: 'center', zIndex: 20, padding: '0 16px' }}>
          <button
            type="button"
            onClick={() => {
              setSubmitError(null);
              setShowCartModal(true);
            }}
            style={{
              backgroundColor: '#f5e6c8',
              color: '#0f172a',
              border: 'none',
              padding: '15px 28px',
              borderRadius: '100px',
              fontWeight: 900,
              fontSize: '15px',
              boxShadow: '0 12px 30px rgba(0,0,0,0.55)',
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
              cursor: 'pointer',
            }}
          >
            <ShoppingBag size={19} />
            {t('qr.viewOrder')} ({cartQty}) • {cartTotal.toFixed(2)} €
          </button>
        </div>
      )}

      {/* Modal Confirmación de Pedido */}
      {showCartModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(2,6,23,0.86)',
            zIndex: 100,
            display: 'flex',
            alignItems: 'flex-end',
            justifyContent: 'center',
          }}
        >
          <div
            style={{
              backgroundColor: '#131c31',
              borderTop: '1px solid rgba(255,255,255,0.12)',
              width: '100%',
              maxWidth: '580px',
              borderTopLeftRadius: '24px',
              borderTopRightRadius: '24px',
              maxHeight: '92vh',
              overflowY: 'auto',
              padding: '24px',
              position: 'relative',
            }}
          >
            <button
              type="button"
              onClick={() => setShowCartModal(false)}
              aria-label="Cerrar"
              style={{ position: 'absolute', top: '20px', right: '20px', background: 'rgba(255,255,255,0.08)', border: 'none', borderRadius: '10px', width: '36px', height: '36px', color: '#fff', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
            >
              <X size={20} />
            </button>

            {submitSuccess ? (
              <div style={{ textAlign: 'center', padding: '48px 16px' }}>
                <div style={{ display: 'inline-flex', padding: '18px', borderRadius: '50%', backgroundColor: 'rgba(16,185,129,0.16)', color: '#34d399', marginBottom: '20px' }}>
                  <CheckCircle2 size={46} />
                </div>
                <h2 style={{ fontFamily: 'var(--font-brand)', color: '#f5e6c8', margin: '0 0 10px' }}>
                  {t('qr.successTitle')}
                </h2>
                <p style={{ color: '#cbd5e1', fontSize: '0.96rem', lineHeight: 1.5, margin: 0 }}>
                  {isTableQr
                    ? t('qr.successTableMsg', { table: tableHeaderLabel })
                    : t('qr.successTakeawayMsg')}
                </p>
              </div>
            ) : (
              <>
                <h2 style={{ marginTop: 0, marginBottom: '4px', color: '#fff', fontFamily: 'var(--font-brand)' }}>
                  {isTableQr ? `${t('qr.yourOrder')} · ${tableHeaderLabel}` : t('qr.yourOrder')}
                </h2>
                <p style={{ margin: '0 0 18px', color: '#94a3b8', fontSize: '0.84rem' }}>
                  {isTableQr
                    ? (isJa ? 'スタッフ・キッチンへ送信し、テーブルに追加します。' : 'Se enviará al equipo de sala/cocina para añadirlo a tu mesa.')
                    : (isJa ? '店頭でのお受け取り（お会計はお受け取り時）となります。' : 'Recogida en local. El pago se realiza al recoger.')}
                </p>

                {submitError && (
                  <div
                    role="alert"
                    style={{
                      marginBottom: '16px',
                      padding: '12px 14px',
                      borderRadius: '12px',
                      background: 'rgba(220, 38, 38, 0.16)',
                      border: '1px solid rgba(239, 68, 68, 0.5)',
                      color: '#fecaca',
                      fontSize: '0.86rem',
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: '10px',
                    }}
                  >
                    <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: '2px', color: '#f87171' }} />
                    <div>
                      <div style={{ fontWeight: 800, marginBottom: '2px' }}>
                        {submitError.code === 'SOLD_OUT'
                          ? 'Stock actualizado en cocina'
                          : submitError.code === 'QR_PAUSED'
                            ? 'Pedidos pausados'
                            : 'No se pudo enviar el pedido'}
                      </div>
                      <div>{submitError.message}</div>
                    </div>
                  </div>
                )}

                <div style={{ borderBottom: '1px solid rgba(255,255,255,0.1)', paddingBottom: '16px', marginBottom: '18px' }}>
                  {cart.map((item) => (
                    <div key={item.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', gap: '12px' }}>
                      <div style={{ flex: 1 }}>
                        <div style={{ fontWeight: 700, fontSize: '0.94rem' }}>{getLocalizedName(item)}</div>
                        <div style={{ color: '#94a3b8', fontSize: '0.82rem' }}>
                          {Number(item.price || 0).toFixed(2)} € × {item.quantity} = {(Number(item.price || 0) * item.quantity).toFixed(2)} €
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', backgroundColor: '#0b1120', borderRadius: '999px', padding: '4px 8px', border: '1px solid rgba(255,255,255,0.1)' }}>
                        <button type="button" onClick={() => updateQuantity(item.id, -1)} style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', display: 'inline-flex' }}><Minus size={15} /></button>
                        <span style={{ fontWeight: 800, minWidth: '18px', textAlign: 'center' }}>{item.quantity}</span>
                        <button type="button" onClick={() => updateQuantity(item.id, 1)} style={{ background: 'none', border: 'none', color: '#f5e6c8', cursor: 'pointer', display: 'inline-flex' }}><Plus size={15} /></button>
                      </div>
                    </div>
                  ))}
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 900, fontSize: '1.15rem', color: '#f5e6c8', marginTop: '14px' }}>
                    <span>{isJa ? '合計金額' : 'Total Estimado'}</span>
                    <span>{cartTotal.toFixed(2)} €</span>
                  </div>
                </div>

                <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                  <div>
                    <label style={{ display: 'block', marginBottom: '6px', color: '#cbd5e1', fontSize: '0.84rem', fontWeight: 700 }}>
                      {isTableQr ? (isJa ? 'お名前（任意）' : 'Tu nombre (opcional)') : t('qr.pickupName')}
                    </label>
                    <input
                      required={!isTableQr}
                      type="text"
                      value={formData.name}
                      onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                      style={{ width: '100%', padding: '13px 14px', borderRadius: '12px', backgroundColor: '#0b1120', border: '1px solid rgba(255,255,255,0.14)', color: '#fff', fontSize: '15px', boxSizing: 'border-box' }}
                      placeholder={isTableQr ? (isJa ? `例：${tableHeaderLabel} / 田中` : `Ej. ${tableHeaderLabel} / Marina`) : (isJa ? '例：山田 太郎' : 'Ej. Marina')}
                    />
                  </div>

                  {!isTableQr && (
                    <>
                      <div>
                        <label style={{ display: 'block', marginBottom: '6px', color: '#cbd5e1', fontSize: '0.84rem', fontWeight: 700 }}>
                          {t('qr.pickupPhone')} *
                        </label>
                        <input
                          required
                          type="tel"
                          value={formData.phone}
                          onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                          style={{ width: '100%', padding: '13px 14px', borderRadius: '12px', backgroundColor: '#0b1120', border: '1px solid rgba(255,255,255,0.14)', color: '#fff', fontSize: '15px', boxSizing: 'border-box' }}
                          placeholder={isJa ? '確認連絡用の電話番号...' : 'Para confirmar por WhatsApp...'}
                        />
                      </div>
                      <div>
                        <label style={{ display: 'block', marginBottom: '6px', color: '#cbd5e1', fontSize: '0.84rem', fontWeight: 700 }}>
                          {t('qr.pickupTime')}
                        </label>
                        <select
                          required
                          value={formData.time}
                          onChange={(e) => setFormData({ ...formData, time: e.target.value })}
                          style={{ width: '100%', padding: '13px 14px', borderRadius: '12px', backgroundColor: '#0b1120', border: '1px solid rgba(255,255,255,0.14)', color: '#fff', fontSize: '15px', boxSizing: 'border-box' }}
                        >
                          <option value="">{t('qr.selectTime')}</option>
                          {timeSlots.map((time) => (
                            <option key={time} value={time}>{time}</option>
                          ))}
                        </select>
                      </div>
                    </>
                  )}

                  <div>
                    <label style={{ display: 'block', marginBottom: '6px', color: '#cbd5e1', fontSize: '0.84rem', fontWeight: 700 }}>
                      {t('qr.orderNotes')}
                    </label>
                    <input
                      type="text"
                      value={formData.notes}
                      onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                      style={{ width: '100%', padding: '13px 14px', borderRadius: '12px', backgroundColor: '#0b1120', border: '1px solid rgba(255,255,255,0.14)', color: '#fff', fontSize: '15px', boxSizing: 'border-box' }}
                      placeholder={t('qr.orderNotesPlaceholder')}
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={isSubmitting || cart.length === 0 || qrPaused}
                    style={{
                      marginTop: '8px',
                      padding: '16px',
                      backgroundColor: qrPaused ? '#475569' : '#f5e6c8',
                      color: qrPaused ? '#cbd5e1' : '#0f172a',
                      border: 'none',
                      borderRadius: '12px',
                      fontWeight: 900,
                      fontSize: '1.05rem',
                      cursor: isSubmitting || qrPaused ? 'not-allowed' : 'pointer',
                      opacity: isSubmitting ? 0.7 : 1,
                    }}
                  >
                    {isSubmitting ? t('qr.submitting') : t('qr.submitOrder')}
                  </button>
                </form>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
