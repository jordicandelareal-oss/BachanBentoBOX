import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Phone,
  MessageSquare,
  Trash2,
  Save,
  Loader2,
  CheckCircle2,
  User,
  Receipt,
  Heart,
} from 'lucide-react';
import { CUSTOMER_LANGUAGES } from '../../lib/customerService';
import { validateSpanishTaxId } from '../../lib/fiscalUtils';
import { supabase } from '../../lib/supabaseClient';
import './CustomerDetailModal.css';

const fmtEur = (n) => `${Number(n || 0).toFixed(2).replace('.', ',')} €`;

const formatTicketNumber = (order, fallbackIdx) => {
  const raw = order?.ticket_number || order?.order_number;
  if (!raw) return `#${String(fallbackIdx + 1).padStart(4, '0')}`;
  const digits = String(raw).match(/(\d+)$/)?.[1];
  if (digits) return `#${digits.padStart(4, '0')}`;
  return String(raw).startsWith('#') ? String(raw) : `#${raw}`;
};

const classifyChannel = (tableId) => {
  const s = String(tableId || '').toLowerCase();
  if (s.includes('delivery') || s.includes('glovo') || s.includes('uber') || s.includes('just eat')) {
    return { label: 'Delivery', cls: 'is-delivery' };
  }
  if (s.includes('llevar') || s.includes('take') || s.includes('recogida')) {
    return { label: 'Take-Away', cls: 'is-takeaway' };
  }
  return { label: 'Local', cls: 'is-local' };
};

const formatDateShort = (iso) => {
  if (!iso) return 'Sin visitas';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Sin visitas';
  return d.toLocaleDateString('es-ES', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
};

const formatRelativeDays = (iso) => {
  if (!iso) return 'Aún sin pedidos';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const diffDays = Math.floor((Date.now() - d.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays <= 0) return 'Hoy';
  if (diffDays === 1) return 'Hace 1 día';
  return `Hace ${diffDays} días`;
};

const formatTicketDateTime = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('es-ES', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

export default function CustomerDetailModal({
  customer,
  onClose,
  onSave,
  onDelete,
  onOpenWhatsApp,
}) {
  const [form, setForm] = useState({
    name: '',
    phone: '',
    email: '',
    address: '',
    birthday: '',
    allergens: '',
    notes: '',
    loyalty_tier: 'standard',
    discount_percent: 0,
    favorite_dish: '',
    language: 'es',
    tax_id: '',
    fiscal_name: '',
    fiscal_address: '',
    postal_code: '',
    city: '',
    province: '',
  });
  const [saving, setSaving] = useState(false);
  const [savedFlag, setSavedFlag] = useState(false);
  const [nifError, setNifError] = useState('');
  const [recentOrders, setRecentOrders] = useState([]);

  // Carga bajo demanda de los últimos 30 tickets de este cliente
  useEffect(() => {
    if (!customer?.id) {
      setRecentOrders([]);
      return;
    }
    let cancelled = false;
    supabase
      .rpc('get_customer_recent_orders', {
        p_customer_id: customer.id,
        p_name: customer.name || null,
        p_phone: customer.phone || null,
        p_limit: 30,
      })
      .then(({ data, error }) => {
        if (cancelled) return;
        if (!error && Array.isArray(data)) {
          setRecentOrders(data);
        } else {
          setRecentOrders(Array.isArray(customer.stats?.orders) ? customer.stats.orders : []);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [customer?.id, customer?.name, customer?.phone]);

  useEffect(() => {
    if (!customer) return;
    setForm({
      name: customer.name || '',
      phone: customer.phone || '',
      email: customer.email || '',
      address: customer.address || '',
      birthday: customer.birthday || '',
      allergens: customer.allergens || '',
      notes: customer.notes || '',
      loyalty_tier: customer.loyalty_tier || 'standard',
      discount_percent: Number(customer.discount_percent || 0),
      favorite_dish: customer.favorite_dish || '',
      language: customer.language || 'es',
      tax_id: customer.tax_id || '',
      fiscal_name: customer.fiscal_name || '',
      fiscal_address: customer.fiscal_address || '',
      postal_code: customer.postal_code || '',
      city: customer.city || '',
      province: customer.province || '',
    });
    setSavedFlag(false);
    setNifError('');
  }, [customer]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (!customer) return null;

  const stats = customer.stats || {};
  const ordersList = recentOrders.length > 0 ? recentOrders : (Array.isArray(stats.orders) ? stats.orders : []);
  const totalSpent = Number(stats.totalSpent || 0);
  const ordersCount = Number(stats.ordersCount || ordersList.length || 0);
  const averageTicket = Number(stats.averageTicket || 0);
  const lastOrderDate = stats.lastOrderDate || null;

  const initials = (form.name || customer.name || 'C')
    .split(' ')
    .map((p) => p[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);

  const handleChange = (field, value) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    if (savedFlag) setSavedFlag(false);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) {
      alert('El nombre del cliente es obligatorio');
      return;
    }
    const taxCheck = validateSpanishTaxId(form.tax_id, { allowEmpty: true });
    if (!taxCheck.valid) {
      setNifError(taxCheck.error || 'NIF/CIF no válido');
      return;
    }
    setNifError('');
    setSaving(true);
    try {
      const res = await onSave(customer.id, { ...form, tax_id: taxCheck.normalized });
      if (res?.success) {
        setSavedFlag(true);
      }
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div className="cdm-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label={`Ficha de ${customer.name}`}>
      <div className="cdm-dialog" onClick={(e) => e.stopPropagation()}>
        {/* Header estilo Proveedores */}
        <header className="cdm-header">
          <div className="cdm-header-left">
            <div className="cdm-avatar">{initials}</div>
            <div style={{ minWidth: 0 }}>
              <h2 className="cdm-title">{form.name || customer.name}</h2>
              <div className="cdm-meta-row">
                <span>
                  {form.loyalty_tier === 'vip'
                    ? 'VIP'
                    : form.loyalty_tier === 'gold'
                    ? 'GOLD'
                    : form.loyalty_tier === 'frequent'
                    ? 'HABITUAL'
                    : 'ESTÁNDAR'}
                </span>
                <span>•</span>
                <span>{Number(form.discount_percent || 0)}% DTO TPV</span>
                <span>•</span>
                <span>{ordersCount} {ordersCount === 1 ? 'PEDIDO' : 'PEDIDOS'}</span>
              </div>
            </div>
          </div>

          <div className="cdm-header-actions">
            {form.phone && (
              <a href={`tel:${form.phone}`} className="cdm-icon-btn" title="Llamar por teléfono">
                <Phone size={17} />
              </a>
            )}
            <button
              type="button"
              className="cdm-icon-btn is-wa"
              title="Enviar oferta o felicitación por WhatsApp"
              onClick={() => onOpenWhatsApp?.({ ...customer, ...form })}
            >
              <MessageSquare size={17} />
            </button>
            <button
              type="button"
              className="cdm-icon-btn is-danger"
              title="Eliminar cliente"
              onClick={() => onDelete?.(customer.id, customer.name)}
            >
              <Trash2 size={17} />
            </button>
            <button type="button" className="cdm-icon-btn" onClick={onClose} aria-label="Cerrar">
              <X size={19} />
            </button>
          </div>
        </header>

        {/* Body */}
        <div className="cdm-body">
          {/* Bloque 1: KPIs en vivo desde public.orders */}
          <div className="cdm-kpi-grid">
            <div className="cdm-kpi-card">
              <span className="cdm-kpi-label">Total Gastado</span>
              <span className="cdm-kpi-value">{fmtEur(totalSpent)}</span>
              <span className="cdm-kpi-sub">Pedidos reales TPV</span>
            </div>

            <div className="cdm-kpi-card">
              <span className="cdm-kpi-label">Nº de Pedidos</span>
              <span className="cdm-kpi-value">{ordersCount}</span>
              <span className="cdm-kpi-sub">Sin tickets de prueba</span>
            </div>

            <div className="cdm-kpi-card">
              <span className="cdm-kpi-label">Ticket Medio</span>
              <span className="cdm-kpi-value">{fmtEur(averageTicket)}</span>
              <span className="cdm-kpi-sub">Promedio por visita</span>
            </div>

            <div className="cdm-kpi-card">
              <span className="cdm-kpi-label">Última Visita</span>
              <span className="cdm-kpi-value" style={{ fontSize: '1.02rem' }}>
                {formatDateShort(lastOrderDate)}
              </span>
              <span className="cdm-kpi-sub">{formatRelativeDays(lastOrderDate)}</span>
            </div>
          </div>

          {/* Bloque 2: Datos del Cliente (editable) */}
          <section className="cdm-section">
            <div className="cdm-section-head">
              <h3 className="cdm-section-title">
                <User size={16} />
                <span>Datos del Cliente</span>
              </h3>
              <span className="cdm-section-badge">Edición directa</span>
            </div>

            <form className="cdm-section-body" onSubmit={handleSubmit}>
              <div className="cdm-form-grid">
                <div className="cdm-field">
                  <label>Nombre completo *</label>
                  <input
                    type="text"
                    required
                    className="cdm-input"
                    value={form.name}
                    onChange={(e) => handleChange('name', e.target.value)}
                    placeholder="Nombre del cliente"
                  />
                </div>

                <div className="cdm-field">
                  <label>Teléfono</label>
                  <input
                    type="tel"
                    className="cdm-input"
                    value={form.phone}
                    onChange={(e) => handleChange('phone', e.target.value)}
                    placeholder="+34 600 000 000"
                  />
                </div>

                <div className="cdm-field">
                  <label>Email</label>
                  <input
                    type="email"
                    className="cdm-input"
                    value={form.email}
                    onChange={(e) => handleChange('email', e.target.value)}
                    placeholder="cliente@correo.com"
                  />
                </div>

                <div className="cdm-field">
                  <label>Dirección de entrega</label>
                  <input
                    type="text"
                    className="cdm-input"
                    value={form.address}
                    onChange={(e) => handleChange('address', e.target.value)}
                    placeholder="Calle, número, piso..."
                  />
                </div>

                <div className="cdm-field">
                  <label>Nivel Fidelidad</label>
                  <select
                    className="cdm-select"
                    value={form.loyalty_tier}
                    onChange={(e) => handleChange('loyalty_tier', e.target.value)}
                  >
                    <option value="standard">Estándar</option>
                    <option value="frequent">Habitual</option>
                    <option value="gold">Gold</option>
                    <option value="vip">VIP</option>
                  </select>
                </div>

                <div className="cdm-field">
                  <label>Descuento TPV (%)</label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    className="cdm-input"
                    value={form.discount_percent}
                    onChange={(e) => handleChange('discount_percent', Number(e.target.value || 0))}
                  />
                </div>

                <div className="cdm-field">
                  <label>Cumpleaños</label>
                  <input
                    type="date"
                    className="cdm-input"
                    value={form.birthday || ''}
                    onChange={(e) => handleChange('birthday', e.target.value)}
                  />
                </div>

                <div className="cdm-field">
                  <label>Idioma de contacto</label>
                  <select
                    className="cdm-select"
                    value={form.language}
                    onChange={(e) => handleChange('language', e.target.value)}
                  >
                    {CUSTOMER_LANGUAGES.map((l) => (
                      <option key={l.code} value={l.code}>
                        {l.flag} {l.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="cdm-field is-full">
                  <label>Alérgenos / Restricciones</label>
                  <input
                    type="text"
                    className="cdm-input"
                    value={form.allergens}
                    onChange={(e) => handleChange('allergens', e.target.value)}
                    placeholder="Ej. Sin gluten, alergia a marisco..."
                  />
                </div>

                <div className="cdm-field is-full">
                  <label>Notas y Preferencias</label>
                  <textarea
                    className="cdm-textarea"
                    value={form.notes}
                    onChange={(e) => handleChange('notes', e.target.value)}
                    placeholder="Preferencias de plato, salsa extra, horarios habituales..."
                  />
                </div>

                {/* Subbloque Datos Fiscales (Factura Completa NIF/CIF) */}
                <div className="cdm-field is-full" style={{ marginTop: '8px', paddingTop: '12px', borderTop: '1px dashed #cbd5e1' }}>
                  <label style={{ color: '#0f172a', fontWeight: 800, fontSize: '0.8rem', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    Datos Fiscales para Factura Completa (NIF / CIF)
                  </label>
                </div>

                <div className="cdm-field">
                  <label>NIF / NIE / CIF</label>
                  <input
                    type="text"
                    className="cdm-input"
                    value={form.tax_id}
                    onChange={(e) => {
                      handleChange('tax_id', e.target.value.toUpperCase());
                      if (nifError) setNifError('');
                    }}
                    placeholder="B12345678 o 12345678Z"
                  />
                  {nifError && <span style={{ color: '#dc2626', fontSize: '0.74rem', fontWeight: 700, marginTop: '4px' }}>{nifError}</span>}
                </div>

                <div className="cdm-field">
                  <label>Razón Social / Nombre Fiscal</label>
                  <input
                    type="text"
                    className="cdm-input"
                    value={form.fiscal_name}
                    onChange={(e) => handleChange('fiscal_name', e.target.value)}
                    placeholder="Empresa S.L. o Nombre completo"
                  />
                </div>

                <div className="cdm-field is-full">
                  <label>Domicilio Fiscal</label>
                  <input
                    type="text"
                    className="cdm-input"
                    value={form.fiscal_address}
                    onChange={(e) => handleChange('fiscal_address', e.target.value)}
                    placeholder="Calle, número, piso..."
                  />
                </div>

                <div className="cdm-field">
                  <label>Código Postal</label>
                  <input
                    type="text"
                    className="cdm-input"
                    value={form.postal_code}
                    onChange={(e) => handleChange('postal_code', e.target.value)}
                    placeholder="03008"
                  />
                </div>

                <div className="cdm-field">
                  <label>Ciudad</label>
                  <input
                    type="text"
                    className="cdm-input"
                    value={form.city}
                    onChange={(e) => handleChange('city', e.target.value)}
                    placeholder="Alicante"
                  />
                </div>

                <div className="cdm-field">
                  <label>Provincia</label>
                  <input
                    type="text"
                    className="cdm-input"
                    value={form.province}
                    onChange={(e) => handleChange('province', e.target.value)}
                    placeholder="Alicante"
                  />
                </div>
              </div>

              <div className="cdm-form-footer">
                {savedFlag && (
                  <span className="cdm-saved-hint">
                    <CheckCircle2 size={15} />
                    Cambios guardados en Supabase
                  </span>
                )}
                <button type="submit" className="cdm-btn-save" disabled={saving}>
                  {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
                  <span>{saving ? 'Guardando...' : 'Guardar Cambios'}</span>
                </button>
              </div>
            </form>
          </section>

          {/* Bloque 3: Historial de Últimos Tickets del Cliente */}
          <section className="cdm-section">
            <div className="cdm-section-head">
              <h3 className="cdm-section-title">
                <Receipt size={16} />
                <span>Historial de Últimos Tickets</span>
              </h3>
              <span className="cdm-section-badge">{ordersList.length} tickets</span>
            </div>

            <div className="cdm-section-body">
              {stats.topDishes && stats.topDishes.length > 0 && (
                <div style={{ marginBottom: '14px' }}>
                  <div
                    style={{
                      fontSize: '0.74rem',
                      fontWeight: 800,
                      color: '#64748b',
                      textTransform: 'uppercase',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '5px',
                    }}
                  >
                    <Heart size={13} color="#e11d48" /> Platos más pedidos
                  </div>
                  <div className="cdm-dishes-strip">
                    {stats.topDishes.slice(0, 4).map((d, idx) => (
                      <span key={idx} className="cdm-dish-chip">
                        {d.name} · {d.count} uds
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {ordersList.length > 0 ? (
                <div className="cdm-tickets-list">
                  {ordersList.slice(0, 20).map((order, idx) => {
                    const ch = classifyChannel(order.table_id);
                    const itemsList = Array.isArray(order.items) ? order.items : [];
                    const inlineSummary =
                      itemsList.length > 0
                        ? itemsList
                            .map((it) => `${it.quantity || 1}× ${it.name || it.title || 'Artículo'}`)
                            .join(', ')
                        : 'Comanda TPV';

                    return (
                      <div key={order.id || idx} className="cdm-ticket-row">
                        <div className="cdm-ticket-top">
                          <div className="cdm-ticket-meta">
                            <span className="cdm-ticket-num">{formatTicketNumber(order, idx)}</span>
                            <span className="cdm-ticket-date">
                              {formatTicketDateTime(order.sold_at || order.created_at)}
                            </span>
                            <span className={`cdm-channel-badge ${ch.cls}`}>{ch.label}</span>
                          </div>
                          <span className="cdm-ticket-total">{fmtEur(order.total)}</span>
                        </div>
                        <div className="cdm-ticket-items">{inlineSummary}</div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="cdm-empty-tickets">
                  Este cliente todavía no tiene tickets registrados en el TPV.
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>,
    document.body
  );
}
