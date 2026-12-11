import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Ban, X, AlertTriangle, PackageCheck, Loader2 } from 'lucide-react';
import { supabase } from '../../lib/supabaseClient';
import { useLanguage } from '../../i18n/LanguageContext';

const VOID_REASONS = [
  'Error camarero',
  'Devolución cocina',
  'Fallo datáfono',
  'Cortesía',
  'Otro',
];

const fmtEur = (n) => `${Number(n || 0).toFixed(2).replace('.', ',')} €`;

export default function VoidOrderModal({
  isOpen,
  order,
  activeStaff,
  onClose,
  onVoided,
}) {
  const { t } = useLanguage();
  const [selectedReason, setSelectedReason] = useState('Error camarero');
  const [customNote, setCustomNote] = useState('');
  const [restoreStock, setRestoreStock] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setSelectedReason('Error camarero');
    setCustomNote('');
    setRestoreStock(false);
    setErrorMsg('');
  }, [isOpen, order?.id]);

  if (!isOpen || !order) return null;

  const finalReason =
    selectedReason === 'Otro'
      ? customNote.trim()
      : customNote.trim()
        ? `${selectedReason} — ${customNote.trim()}`
        : selectedReason;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!finalReason || finalReason.length < 3) {
      setErrorMsg('Indica el motivo de la anulación.');
      return;
    }

    setSaving(true);
    setErrorMsg('');
    try {
      const { data, error } = await supabase.rpc('void_pos_order', {
        p_order_id: order.id,
        p_reason: finalReason,
        p_restore_stock: restoreStock,
        p_staff_id: activeStaff?.id || null,
        p_staff_name: activeStaff?.name || null,
      });

      if (error) throw error;
      if (!data?.ok) throw new Error(data?.error || 'No se pudo anular el ticket');

      onVoided?.(data.order);
      onClose();
    } catch (err) {
      setErrorMsg(err?.message || 'Error al anular el ticket');
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9700,
        background: 'rgba(15, 23, 42, 0.72)',
        backdropFilter: 'blur(6px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
      }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        style={{
          width: '100%',
          maxWidth: '480px',
          background: '#ffffff',
          borderRadius: '20px',
          overflow: 'hidden',
          boxShadow: '0 28px 64px -16px rgba(0,0,0,0.45)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <header
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: '16px 20px',
            background: '#991b1b',
            color: '#ffffff',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <Ban size={20} />
            <div>
              <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 900 }}>
                {t('voidOrder.title')}
              </h3>
              <p style={{ margin: '2px 0 0', fontSize: '0.78rem', opacity: 0.9 }}>
                {order.ticket_number || `#${String(order.id).slice(-4)}`} · {fmtEur(order.total)} · {order.customer_name || 'Mostrador'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{
              background: 'rgba(255,255,255,0.14)',
              border: 'none',
              color: '#ffffff',
              width: '34px',
              height: '34px',
              borderRadius: '10px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
            }}
          >
            <X size={18} />
          </button>
        </header>

        <form onSubmit={handleSubmit} style={{ padding: '18px 20px 20px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {errorMsg && (
            <div style={{ padding: '10px 12px', borderRadius: '10px', background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', fontSize: '0.82rem', fontWeight: 700, display: 'flex', gap: '8px', alignItems: 'center' }}>
              <AlertTriangle size={16} /> {errorMsg}
            </div>
          )}

          <div>
            <label style={{ display: 'block', fontSize: '0.76rem', fontWeight: 900, textTransform: 'uppercase', color: '#475569', marginBottom: '8px' }}>
              Motivo obligatorio de anulación
            </label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
              {VOID_REASONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setSelectedReason(r)}
                  style={{
                    padding: '7px 12px',
                    borderRadius: '999px',
                    border: selectedReason === r ? '1.5px solid #991b1b' : '1px solid #cbd5e1',
                    background: selectedReason === r ? '#fef2f2' : '#ffffff',
                    color: selectedReason === r ? '#991b1b' : '#334155',
                    fontSize: '0.8rem',
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '0.76rem', fontWeight: 800, color: '#475569', marginBottom: '6px' }}>
              {selectedReason === 'Otro' ? 'Especifica el motivo (obligatorio):' : 'Observaciones adicionales (opcional):'}
            </label>
            <input
              type="text"
              required={selectedReason === 'Otro'}
              value={customNote}
              onChange={(e) => setCustomNote(e.target.value)}
              placeholder="Ej. Se cobró por error en mesa equivocada..."
              style={{
                width: '100%',
                padding: '10px 12px',
                borderRadius: '10px',
                border: '1.5px solid #cbd5e1',
                fontSize: '0.86rem',
                boxSizing: 'border-box',
              }}
            />
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              padding: '12px 14px',
              borderRadius: '12px',
              background: restoreStock ? '#ecfdf5' : '#f8fafc',
              border: restoreStock ? '1.5px solid #a7f3d0' : '1px solid #e2e8f0',
            }}
          >
            <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-start' }}>
              <PackageCheck size={18} style={{ color: restoreStock ? '#047857' : '#64748b', marginTop: '2px', flexShrink: 0 }} />
              <div>
                <div style={{ fontWeight: 800, fontSize: '0.84rem', color: '#0f172a' }}>
                  ¿Devolver artículos al stock?
                </div>
                <div style={{ fontSize: '0.73rem', color: '#64748b', marginTop: '2px' }}>
                  {restoreStock
                    ? 'Se repondrán las cantidades en ingredientes (bebidas/envases sin abrir).'
                    : 'No modifica inventario: queda registrado como plato ya elaborado / merma.'}
                </div>
              </div>
            </div>
            <input
              type="checkbox"
              checked={restoreStock}
              onChange={(e) => setRestoreStock(e.target.checked)}
              style={{ width: '20px', height: '20px', accentColor: '#047857', cursor: 'pointer', flexShrink: 0 }}
            />
          </div>

          <div style={{ fontSize: '0.72rem', color: '#64748b', background: '#f8fafc', padding: '8px 10px', borderRadius: '8px' }}>
            El ticket <strong>no se borra físicamente</strong>: queda trazado como <code>cancelled</code> por{' '}
            <strong>{activeStaff?.name || 'Operario'}</strong> con fecha/hora y motivo.
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.4fr', gap: '10px', marginTop: '4px' }}>
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              style={{
                padding: '11px',
                borderRadius: '12px',
                border: '1px solid #cbd5e1',
                background: '#ffffff',
                color: '#475569',
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              style={{
                padding: '11px',
                borderRadius: '12px',
                border: 'none',
                background: '#dc2626',
                color: '#ffffff',
                fontWeight: 900,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
              }}
            >
              {saving ? <Loader2 size={16} className="animate-spin" /> : <Ban size={16} />}
              <span>Confirmar Anulación</span>
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}
