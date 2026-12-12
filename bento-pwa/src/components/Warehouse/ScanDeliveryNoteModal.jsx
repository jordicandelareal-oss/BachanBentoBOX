import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Camera, FileText, CheckCircle2, Loader2, Upload } from 'lucide-react';
import { useStaffSession } from '../../hooks/useStaffSession';
import { useLanguage } from '../../i18n/LanguageContext';
import { compressImage, blobToBase64 } from '../../lib/imageUtils';
import { scanDeliveryNoteWithNana, executeNanaAction } from '../../lib/geminiClient';

export default function ScanDeliveryNoteModal({
  isOpen,
  onClose,
  ingredients = [],
  onCompleted,
}) {
  const { activeStaff } = useStaffSession();
  const { lang, t } = useLanguage();

  const [scanning, setScanning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [docMeta, setDocMeta] = useState(null);
  const [lines, setLines] = useState([]);

  if (!isOpen) return null;

  const handleFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    setScanning(true);
    try {
      const compressed = await compressImage(file);
      const b64 = await blobToBase64(compressed);
      const res = await scanDeliveryNoteWithNana({
        staffId: activeStaff?.id,
        lang,
        imagesBase64: [b64],
      });
      setDocMeta({
        supplier_name: res.supplier_name,
        document_date: res.document_date,
        document_number: res.document_number,
      });
      setLines(Array.isArray(res.lines) ? res.lines : []);
    } catch (err) {
      setError(err.message || 'Error al analizar el albarán.');
    } finally {
      setScanning(false);
    }
  };

  const updateLine = (idx, patch) => {
    setLines((prev) => prev.map((row, i) => (i === idx ? { ...row, ...patch } : row)));
  };

  const handleConfirm = async () => {
    const valid = lines.filter((l) => l.apply && l.ingredient_id && Number(l.quantity_received) > 0);
    if (valid.length === 0) {
      setError('Selecciona al menos una línea vinculada a un insumo con cantidad > 0.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await executeNanaAction({
        staffId: activeStaff?.id,
        action: {
          type: 'confirm_delivery_note',
          supplier_name: docMeta?.supplier_name || null,
          document_number: docMeta?.document_number || null,
          document_date: docMeta?.document_date || null,
          lines: valid,
        },
      });
      onCompleted?.();
      onClose?.();
    } catch (err) {
      setError(err.message || 'No se pudo guardar la recepción.');
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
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
      onClick={onClose}
    >
      <div
        style={{
          background: '#ffffff',
          borderRadius: '20px',
          width: '100%',
          maxWidth: '860px',
          maxHeight: '90vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          boxShadow: '0 24px 60px rgba(0, 0, 0, 0.35)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            padding: '16px 20px',
            background: '#0f172a',
            color: '#ffffff',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <FileText size={20} color="#38bdf8" />
            <div>
              <div style={{ fontWeight: 800, fontSize: '1rem' }}>
                {t('nana.scanDeliveryNote')} (Nana IA v2)
              </div>
              <div style={{ fontSize: '0.78rem', color: '#94a3b8' }}>
                Lectura automática de albaranes · Suma stock y actualiza precios tras confirmar
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{
              background: 'rgba(255,255,255,0.1)',
              border: 'none',
              color: '#fff',
              width: '34px',
              height: '34px',
              borderRadius: '10px',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <X size={18} />
          </button>
        </div>

        <div style={{ padding: '18px 20px', overflowY: 'auto', flex: 1 }}>
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginBottom: '14px' }}>
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                padding: '10px 16px',
                borderRadius: '12px',
                background: '#0284c7',
                color: '#fff',
                fontWeight: 800,
                fontSize: '0.88rem',
                cursor: scanning ? 'not-allowed' : 'pointer',
              }}
            >
              <Camera size={17} />
              <span>Fotografiar Albarán</span>
              <input
                type="file"
                accept="image/*"
                capture="environment"
                style={{ display: 'none' }}
                disabled={scanning}
                onChange={handleFile}
              />
            </label>

            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                padding: '10px 16px',
                borderRadius: '12px',
                background: '#f1f5f9',
                color: '#0f172a',
                border: '1px solid #cbd5e1',
                fontWeight: 700,
                fontSize: '0.88rem',
                cursor: scanning ? 'not-allowed' : 'pointer',
              }}
            >
              <Upload size={17} />
              <span>Subir Imagen</span>
              <input
                type="file"
                accept="image/*"
                style={{ display: 'none' }}
                disabled={scanning}
                onChange={handleFile}
              />
            </label>
          </div>

          {scanning && (
            <div style={{ padding: '24px', textAlign: 'center', color: '#0369a1', fontWeight: 700 }}>
              <Loader2 size={28} className="animate-spin" style={{ margin: '0 auto 8px' }} />
              Analizando albarán con Gemini 2.5 Flash...
            </div>
          )}

          {error && (
            <div
              style={{
                padding: '10px 14px',
                borderRadius: '10px',
                background: '#fef2f2',
                border: '1px solid #fecaca',
                color: '#b91c1c',
                fontSize: '0.85rem',
                fontWeight: 700,
                marginBottom: '12px',
              }}
            >
              {error}
            </div>
          )}

          {docMeta && !scanning && (
            <div
              style={{
                padding: '10px 14px',
                borderRadius: '12px',
                background: '#f8fafc',
                border: '1px solid #e2e8f0',
                fontSize: '0.84rem',
                marginBottom: '12px',
                display: 'flex',
                gap: '16px',
                flexWrap: 'wrap',
              }}
            >
              <span><strong>Proveedor:</strong> {docMeta.supplier_name || '—'}</span>
              <span><strong>Nº Doc:</strong> {docMeta.document_number || '—'}</span>
              <span><strong>Fecha:</strong> {docMeta.document_date || '—'}</span>
            </div>
          )}

          {lines.length > 0 && !scanning && (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.83rem' }}>
                <thead>
                  <tr style={{ background: '#f1f5f9', textAlign: 'left' }}>
                    <th style={{ padding: '8px' }}>OK</th>
                    <th style={{ padding: '8px' }}>Artículo Albarán</th>
                    <th style={{ padding: '8px' }}>Insumo en Almacén</th>
                    <th style={{ padding: '8px' }}>+ Cantidad</th>
                    <th style={{ padding: '8px' }}>Precio Compra (€)</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line, idx) => (
                    <tr key={idx} style={{ borderBottom: '1px solid #e2e8f0' }}>
                      <td style={{ padding: '8px' }}>
                        <input
                          type="checkbox"
                          checked={Boolean(line.apply)}
                          onChange={(e) => updateLine(idx, { apply: e.target.checked })}
                        />
                      </td>
                      <td style={{ padding: '8px' }}>
                        <div style={{ fontWeight: 700 }}>{line.raw_name}</div>
                        <div style={{ fontSize: '0.75rem', color: '#64748b' }}>
                          {line.unit_hint || ''} {line.supplier_sku ? `· SKU: ${line.supplier_sku}` : ''}
                        </div>
                      </td>
                      <td style={{ padding: '8px' }}>
                        <select
                          value={line.ingredient_id || ''}
                          onChange={(e) =>
                            updateLine(idx, {
                              ingredient_id: e.target.value || null,
                              apply: Boolean(e.target.value),
                            })
                          }
                          style={{
                            width: '100%',
                            padding: '6px 8px',
                            borderRadius: '8px',
                            border: '1px solid #cbd5e1',
                          }}
                        >
                          <option value="">— Sin vincular —</option>
                          {ingredients.map((ing) => (
                            <option key={ing.id} value={ing.id}>
                              {ing.name} (Stock: {ing.stock ?? 0})
                            </option>
                          ))}
                        </select>
                      </td>
                      <td style={{ padding: '8px' }}>
                        <input
                          type="number"
                          step="0.001"
                          value={line.quantity_received ?? ''}
                          onChange={(e) => updateLine(idx, { quantity_received: e.target.value })}
                          style={{
                            width: '90px',
                            padding: '6px 8px',
                            borderRadius: '8px',
                            border: '1px solid #cbd5e1',
                          }}
                        />
                      </td>
                      <td style={{ padding: '8px' }}>
                        <input
                          type="number"
                          step="0.01"
                          value={line.unit_price ?? ''}
                          placeholder="—"
                          onChange={(e) => updateLine(idx, { unit_price: e.target.value })}
                          style={{
                            width: '90px',
                            padding: '6px 8px',
                            borderRadius: '8px',
                            border: '1px solid #cbd5e1',
                          }}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div
          style={{
            padding: '14px 20px',
            borderTop: '1px solid #e2e8f0',
            display: 'flex',
            justifyContent: 'flex-end',
            gap: '10px',
          }}
        >
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: '10px 16px',
              borderRadius: '10px',
              border: '1px solid #cbd5e1',
              background: '#fff',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            {t('nana.cancelAction')}
          </button>
          <button
            type="button"
            disabled={saving || scanning || lines.length === 0}
            onClick={handleConfirm}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '10px 18px',
              borderRadius: '10px',
              border: 'none',
              background: '#059669',
              color: '#fff',
              fontWeight: 800,
              cursor: saving ? 'not-allowed' : 'pointer',
              opacity: saving || scanning || lines.length === 0 ? 0.6 : 1,
            }}
          >
            {saving ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />}
            <span>Confirmar Recepción</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
