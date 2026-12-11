import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useLanguage } from '../../i18n/LanguageContext';
import {
  X,
  FileText,
  Search,
  CheckCircle2,
  AlertTriangle,
  Download,
  Printer,
  UserPlus,
  Loader2,
  Building2,
} from 'lucide-react';
import { supabase } from '../../lib/supabaseClient';
import { validateSpanishTaxId } from '../../lib/fiscalUtils';
import { createCustomer, updateCustomer } from '../../lib/customerService';
import { downloadInvoicePdf } from '../../utils/invoicePdf';
import { printCustomerReceipt } from '../../lib/thermalPrint';

/**
 * Modal reutilizable de Factura Completa (NIF/CIF):
 *  - mode === 'checkout' (en POS antes de cobrar): selecciona/crea cliente fiscal y devuelve los datos al checkout.
 *  - mode === 'convert'  (en Historial sobre ticket FS cobrado): llama a convert_order_to_full_invoice (FR + FC) y ofrece PDF A4 / 80mm.
 */
export default function FullInvoiceModal({
  isOpen,
  mode = 'checkout', // 'checkout' | 'convert'
  order = null, // requerido si mode === 'convert'
  customers = [],
  initialData = null,
  businessConfig = {},
  activeStaff = null,
  onClose,
  onSelectForCheckout, // (fiscalData) => void
  onConverted, // (newFcOrder) => void
}) {
  const { t, isJa } = useLanguage();
  const [search, setSearch] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [taxId, setTaxId] = useState('');
  const [fiscalName, setFiscalName] = useState('');
  const [fiscalAddress, setFiscalAddress] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [city, setCity] = useState('');
  const [province, setProvince] = useState('');
  const [saveToCustomers, setSaveToCustomers] = useState(true);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [convertedOrder, setConvertedOrder] = useState(null);

  useEffect(() => {
    if (!isOpen) return;
    setError('');
    setConvertedOrder(null);
    setSearch('');

    const src = initialData || {};
    setSelectedCustomerId(src.customer_id || order?.customer_id || '');
    setTaxId(src.customer_tax_id || order?.customer_tax_id || '');
    setFiscalName(src.customer_fiscal_name || order?.customer_fiscal_name || order?.customer_name || '');
    setFiscalAddress(src.customer_fiscal_address || order?.customer_fiscal_address || '');
    setPostalCode(src.postal_code || '');
    setCity(src.city || '');
    setProvince(src.province || '');
  }, [isOpen, initialData, order]);

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = Array.isArray(customers) ? customers : [];
    if (!q) return list.slice(0, 8);
    return list
      .filter(
        (c) =>
          String(c.name || '').toLowerCase().includes(q) ||
          String(c.fiscal_name || '').toLowerCase().includes(q) ||
          String(c.tax_id || '').toLowerCase().includes(q) ||
          String(c.phone || '').includes(q)
      )
      .slice(0, 10);
  }, [customers, search]);

  if (!isOpen) return null;

  const handlePickCustomer = (cust) => {
    setSelectedCustomerId(cust.id || '');
    setTaxId((cust.tax_id || '').toUpperCase());
    setFiscalName(cust.fiscal_name || cust.name || '');
    setFiscalAddress(cust.fiscal_address || cust.address || '');
    setPostalCode(cust.postal_code || '');
    setCity(cust.city || '');
    setProvince(cust.province || '');
    setError('');
  };

  const buildFullAddress = () => {
    const loc = [postalCode.trim(), city.trim(), province.trim() && province.trim() !== city.trim() ? `(${province.trim()})` : '']
      .filter(Boolean)
      .join(' ');
    return [fiscalAddress.trim(), loc].filter(Boolean).join(' · ');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    const taxCheck = validateSpanishTaxId(taxId, { allowEmpty: false });
    if (!taxCheck.valid) {
      setError(taxCheck.error || 'NIF/CIF no válido.');
      return;
    }
    if (!fiscalName.trim() || fiscalName.trim().length < 2) {
      setError('La Razón Social o Nombre Fiscal es obligatoria.');
      return;
    }

    const fullAddr = buildFullAddress();
    setSubmitting(true);
    try {
      let resolvedCustomerId = selectedCustomerId || null;

      // Persistir / actualizar datos fiscales en la ficha del cliente si está marcado
      if (saveToCustomers) {
        if (resolvedCustomerId) {
          await updateCustomer(resolvedCustomerId, {
            tax_id: taxCheck.normalized,
            fiscal_name: fiscalName.trim(),
            fiscal_address: fiscalAddress.trim(),
            postal_code: postalCode.trim(),
            city: city.trim(),
            province: province.trim(),
          });
        } else {
          const created = await createCustomer({
            name: fiscalName.trim(),
            tax_id: taxCheck.normalized,
            fiscal_name: fiscalName.trim(),
            fiscal_address: fiscalAddress.trim(),
            postal_code: postalCode.trim(),
            city: city.trim(),
            province: province.trim(),
            address: fullAddr,
            notes: 'Creado desde emisión de Factura Completa (NIF/CIF).',
          });
          if (created?.success && created?.data?.id) {
            resolvedCustomerId = created.data.id;
          }
        }
      }

      if (mode === 'checkout') {
        onSelectForCheckout?.({
          customer_id: resolvedCustomerId,
          customer_name: fiscalName.trim(),
          customer_tax_id: taxCheck.normalized,
          customer_fiscal_name: fiscalName.trim(),
          customer_fiscal_address: fullAddr,
          postal_code: postalCode.trim(),
          city: city.trim(),
          province: province.trim(),
        });
        onClose?.();
        return;
      }

      // mode === 'convert' -> RPC convert_order_to_full_invoice
      const { data, error: rpcErr } = await supabase.rpc('convert_order_to_full_invoice', {
        p_order_id: order.id,
        p_customer_tax_id: taxCheck.normalized,
        p_customer_fiscal_name: fiscalName.trim(),
        p_customer_fiscal_address: fullAddr || null,
        p_customer_id: resolvedCustomerId,
        p_staff_id: activeStaff?.id || null,
        p_staff_name: activeStaff?.name || null,
      });

      if (rpcErr) throw rpcErr;
      if (!data?.ok) {
        throw new Error(data?.error || 'No se pudo emitir la Factura Completa.');
      }

      const newOrder = data.order;
      setConvertedOrder(newOrder);
      onConverted?.(newOrder, data.rectificative_number);
    } catch (err) {
      setError(err?.message || 'Error al procesar la Factura Completa.');
    } finally {
      setSubmitting(false);
    }
  };

  return createPortal(
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 11000,
        background: 'rgba(15, 23, 42, 0.72)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
      }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '560px',
          maxHeight: '92vh',
          overflowY: 'auto',
          background: '#ffffff',
          borderRadius: '20px',
          boxShadow: '0 25px 50px -12px rgba(0,0,0,0.35)',
          border: '1px solid #e2e8f0',
        }}
      >
        <header
          style={{
            background: '#0f172a',
            color: '#fff',
            padding: '18px 20px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderTopLeftRadius: '20px',
            borderTopRightRadius: '20px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <Building2 size={20} color="#f5e6c8" />
            <div>
              <h3 style={{ margin: 0, fontSize: '1.02rem', fontWeight: 900, color: '#f5e6c8' }}>
                {t('invoice.title')}
              </h3>
              <p style={{ margin: '2px 0 0', fontSize: '0.76rem', color: '#94a3b8' }}>
                {isJa
                  ? t('invoice.alwaysSpanishNote')
                  : mode === 'convert'
                    ? `Ticket original: ${order?.ticket_number || 'FS'} · Se emitirá Rectificativa FR + Factura FC`
                    : 'Se asignará serie correlativa FC-2026 con QR Veri*Factu y PDF A4'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{
              background: 'rgba(255,255,255,0.1)',
              border: 'none',
              color: '#fff',
              width: '32px',
              height: '32px',
              borderRadius: '10px',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <X size={18} />
          </button>
        </header>

        <div style={{ padding: '20px' }}>
          {convertedOrder ? (
            <div style={{ textAlign: 'center', padding: '12px 6px' }}>
              <div
                style={{
                  display: 'inline-flex',
                  padding: '14px',
                  borderRadius: '50%',
                  background: '#dcfce7',
                  color: '#15803d',
                  marginBottom: '12px',
                }}
              >
                <CheckCircle2 size={36} />
              </div>
              <h4 style={{ margin: '0 0 6px', fontSize: '1.15rem', color: '#0f172a', fontWeight: 900 }}>
                Factura Completa Emitida: {convertedOrder.ticket_number}
              </h4>
              <p style={{ margin: '0 0 18px', fontSize: '0.86rem', color: '#475569' }}>
                {convertedOrder.customer_fiscal_name} · NIF/CIF: <strong>{convertedOrder.customer_tax_id}</strong>
              </p>

              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', justifyContent: 'center' }}>
                <button
                  type="button"
                  onClick={() =>
                    downloadInvoicePdf(convertedOrder, {
                      businessConfig,
                      staffId: activeStaff?.id,
                      staffName: activeStaff?.name,
                    })
                  }
                  style={{
                    flex: '1 1 180px',
                    padding: '12px 16px',
                    borderRadius: '12px',
                    border: 'none',
                    background: '#0f172a',
                    color: '#f5e6c8',
                    fontWeight: 900,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '8px',
                  }}
                >
                  <Download size={16} /> Descargar PDF A4
                </button>
                <button
                  type="button"
                  onClick={() =>
                    printCustomerReceipt(convertedOrder, {
                      businessConfig,
                      brandName: businessConfig?.brandName || 'BaChan',
                    })
                  }
                  style={{
                    flex: '1 1 180px',
                    padding: '12px 16px',
                    borderRadius: '12px',
                    border: '1px solid #cbd5e1',
                    background: '#f8fafc',
                    color: '#0f172a',
                    fontWeight: 800,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '8px',
                  }}
                >
                  <Printer size={16} /> Imprimir 80 mm
                </button>
              </div>
              <button
                type="button"
                onClick={onClose}
                style={{
                  marginTop: '14px',
                  background: 'transparent',
                  border: 'none',
                  color: '#64748b',
                  fontWeight: 700,
                  cursor: 'pointer',
                  fontSize: '0.85rem',
                }}
              >
                Cerrar ventana
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              {/* Buscador rápido de cliente existente */}
              {customers.length > 0 && (
                <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '12px' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.76rem', fontWeight: 800, color: '#475569', marginBottom: '6px', textTransform: 'uppercase' }}>
                    <Search size={13} /> Buscar cliente existente (Nombre o NIF/CIF)
                  </label>
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Escribe para autorrellenar datos fiscales..."
                    style={{
                      width: '100%',
                      padding: '8px 10px',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      fontSize: '0.86rem',
                      boxSizing: 'border-box',
                    }}
                  />
                  {filteredCustomers.length > 0 && (
                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '8px' }}>
                      {filteredCustomers.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => handlePickCustomer(c)}
                          style={{
                            padding: '5px 10px',
                            borderRadius: '999px',
                            border: selectedCustomerId === c.id ? '1px solid #0f172a' : '1px solid #cbd5e1',
                            background: selectedCustomerId === c.id ? '#0f172a' : '#ffffff',
                            color: selectedCustomerId === c.id ? '#f5e6c8' : '#334155',
                            fontSize: '0.75rem',
                            fontWeight: 700,
                            cursor: 'pointer',
                          }}
                        >
                          {c.fiscal_name || c.name}
                          {c.tax_id ? ` · ${c.tax_id}` : ''}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {error && (
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: '10px',
                    background: '#fef2f2',
                    border: '1px solid #fecaca',
                    color: '#991b1b',
                    fontSize: '0.83rem',
                    fontWeight: 700,
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                  }}
                >
                  <AlertTriangle size={16} />
                  <span>{error}</span>
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.4fr', gap: '10px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 800, color: '#334155', marginBottom: '4px' }}>
                    NIF / NIE / CIF *
                  </label>
                  <input
                    type="text"
                    required
                    value={taxId}
                    onChange={(e) => {
                      setTaxId(e.target.value.toUpperCase());
                      if (error) setError('');
                    }}
                    placeholder="B12345678"
                    style={{ width: '100%', padding: '10px 12px', borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '0.9rem', fontWeight: 700, boxSizing: 'border-box' }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 800, color: '#334155', marginBottom: '4px' }}>
                    Razón Social / Nombre Fiscal *
                  </label>
                  <input
                    type="text"
                    required
                    value={fiscalName}
                    onChange={(e) => setFiscalName(e.target.value)}
                    placeholder="Empresa S.L. o Nombre y Apellidos"
                    style={{ width: '100%', padding: '10px 12px', borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '0.9rem', boxSizing: 'border-box' }}
                  />
                </div>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 800, color: '#334155', marginBottom: '4px' }}>
                  Domicilio Fiscal
                </label>
                <input
                  type="text"
                  value={fiscalAddress}
                  onChange={(e) => setFiscalAddress(e.target.value)}
                  placeholder="Calle, número, piso..."
                  style={{ width: '100%', padding: '10px 12px', borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '0.88rem', boxSizing: 'border-box' }}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '0.7fr 1fr 1fr', gap: '8px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.76rem', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>C.P.</label>
                  <input
                    type="text"
                    value={postalCode}
                    onChange={(e) => setPostalCode(e.target.value)}
                    placeholder="03008"
                    style={{ width: '100%', padding: '9px 10px', borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '0.86rem', boxSizing: 'border-box' }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.76rem', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>Ciudad</label>
                  <input
                    type="text"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    placeholder="Alicante"
                    style={{ width: '100%', padding: '9px 10px', borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '0.86rem', boxSizing: 'border-box' }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.76rem', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>Provincia</label>
                  <input
                    type="text"
                    value={province}
                    onChange={(e) => setProvince(e.target.value)}
                    placeholder="Alicante"
                    style={{ width: '100%', padding: '9px 10px', borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '0.86rem', boxSizing: 'border-box' }}
                  />
                </div>
              </div>

              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.82rem', color: '#334155', cursor: 'pointer', fontWeight: 600 }}>
                <input
                  type="checkbox"
                  checked={saveToCustomers}
                  onChange={(e) => setSaveToCustomers(e.target.checked)}
                />
                <UserPlus size={14} color="#0284c7" />
                <span>Guardar/actualizar estos datos fiscales en la ficha de Clientes</span>
              </label>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '6px' }}>
                <button
                  type="button"
                  onClick={onClose}
                  style={{
                    padding: '10px 16px',
                    borderRadius: '10px',
                    border: '1px solid #cbd5e1',
                    background: '#fff',
                    color: '#475569',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  style={{
                    padding: '10px 18px',
                    borderRadius: '10px',
                    border: 'none',
                    background: '#0f172a',
                    color: '#f5e6c8',
                    fontWeight: 900,
                    cursor: submitting ? 'wait' : 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '8px',
                  }}
                >
                  {submitting ? <Loader2 size={16} className="animate-spin" /> : <FileText size={16} />}
                  <span>
                    {submitting
                      ? 'Emitiendo...'
                      : mode === 'convert'
                        ? 'Emitir Factura Completa (FC)'
                        : 'Aplicar Factura Completa al Cobro'}
                  </span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
