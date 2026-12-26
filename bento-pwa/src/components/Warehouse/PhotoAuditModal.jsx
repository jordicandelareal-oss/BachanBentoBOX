import React, { useEffect, useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Camera, X, Loader2, AlertTriangle, Unlink, CheckCircle2, ImageOff } from 'lucide-react';
import { compressImage, uploadImage } from '../../lib/imageUtils';

/**
 * Modal de Auditoría Visual de Fotos de Insumos:
 *   - Sin foto (X)
 *   - Baja resolución / Pixeladas (< 500 px) (Y)
 *   - Enlaces rotos (Z)
 * Permite subir o reemplazar fotos HD directamente desde cámara / galería.
 */
export default function PhotoAuditModal({
  isOpen,
  onClose,
  ingredients = [],
  onUpdateIngredient,
  onRefresh,
}) {
  const [activeTab, setActiveTab] = useState('missing'); // 'missing' | 'lowres' | 'broken'
  const [scanning, setScanning] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [lowResItems, setLowResItems] = useState([]);
  const [brokenItems, setBrokenItems] = useState([]);
  const [uploadingId, setUploadingId] = useState(null);
  const [toast, setToast] = useState('');
  const fileInputRef = useRef(null);
  const targetIdRef = useRef(null);

  const missingItems = ingredients.filter(
    (i) => !i.image_url || String(i.image_url).trim() === ''
  );

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;

    const withPhotos = ingredients.filter(
      (i) => i.image_url && String(i.image_url).trim() !== ''
    );
    setScanning(true);
    setProgress({ done: 0, total: withPhotos.length });
    setLowResItems([]);
    setBrokenItems([]);

    const checkOne = (ing) =>
      new Promise((resolve) => {
        const img = new Image();
        let settled = false;
        const finish = (res) => {
          if (settled) return;
          settled = true;
          resolve(res);
        };
        const timer = setTimeout(() => finish({ kind: 'broken', ing, reason: 'Timeout' }), 8000);
        img.onload = () => {
          clearTimeout(timer);
          const w = img.naturalWidth || 0;
          const h = img.naturalHeight || 0;
          if (w < 500 || h < 500) {
            finish({ kind: 'lowres', ing, w, h });
          } else {
            finish({ kind: 'ok', ing, w, h });
          }
        };
        img.onerror = () => {
          clearTimeout(timer);
          finish({ kind: 'broken', ing, reason: 'Error de carga / HTTP' });
        };
        img.src = ing.image_url;
      });

    (async () => {
      const lr = [];
      const br = [];
      let done = 0;
      const conc = 6;
      for (let i = 0; i < withPhotos.length; i += conc) {
        if (cancelled) return;
        const batch = withPhotos.slice(i, i + conc);
        const results = await Promise.all(batch.map(checkOne));
        for (const r of results) {
          done += 1;
          if (r.kind === 'lowres') lr.push({ ...r.ing, _w: r.w, _h: r.h });
          if (r.kind === 'broken') br.push({ ...r.ing, _reason: r.reason });
        }
        if (!cancelled) {
          setProgress({ done, total: withPhotos.length });
          setLowResItems([...lr]);
          setBrokenItems([...br]);
        }
      }
      if (!cancelled) setScanning(false);
    })();

    return () => {
      cancelled = true;
    };
  }, [isOpen, ingredients]);

  if (!isOpen) return null;

  const triggerUpload = (ingId) => {
    if (uploadingId) return;
    targetIdRef.current = ingId;
    fileInputRef.current?.click();
  };

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    const targetId = targetIdRef.current;
    e.target.value = '';
    if (!file || !targetId) return;
    setUploadingId(targetId);
    try {
      const compressed = await compressImage(file, 1000, 0.88);
      const url = await uploadImage(compressed, 'images', 'ingredients');
      const res = await onUpdateIngredient(targetId, { image_url: url });
      if (res?.success !== false) {
        setToast('Foto HD guardada correctamente');
        setTimeout(() => setToast(''), 2800);
        await onRefresh?.();
      } else {
        alert(res?.error || 'No se pudo actualizar la foto.');
      }
    } catch (err) {
      alert('Error subiendo foto: ' + (err?.message || err));
    } finally {
      setUploadingId(null);
      targetIdRef.current = null;
    }
  };

  const listToShow =
    activeTab === 'missing'
      ? missingItems
      : activeTab === 'lowres'
      ? lowResItems
      : brokenItems;

  return createPortal(
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 10250,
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
          background: '#fff',
          borderRadius: '20px',
          width: 'min(820px, 95vw)',
          maxHeight: '88vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          boxShadow: '0 24px 60px rgba(0,0,0,0.35)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabecera */}
        <div
          style={{
            padding: '14px 18px',
            background: '#0f172a',
            color: '#fff',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '10px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Camera size={18} color="#38bdf8" />
            <div>
              <div style={{ fontWeight: 800, fontSize: '0.96rem' }}>Auditar Fotos de Insumos</div>
              <div style={{ fontSize: '0.72rem', color: '#94a3b8' }}>
                {scanning
                  ? `Analizando resoluciones... (${progress.done}/${progress.total})`
                  : `${ingredients.length} insumos analizados · Umbral HD: 500×500 px`}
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
              width: '32px',
              height: '32px',
              borderRadius: '8px',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <X size={17} />
          </button>
        </div>

        {/* Pestañas */}
        <div
          style={{
            display: 'flex',
            gap: '6px',
            padding: '10px 16px',
            background: '#f8fafc',
            borderBottom: '1px solid #e2e8f0',
            overflowX: 'auto',
          }}
        >
          {[
            { id: 'missing', label: `Sin foto (${missingItems.length})`, icon: ImageOff, color: '#475569' },
            { id: 'lowres', label: `Baja resolución (${lowResItems.length})`, icon: AlertTriangle, color: '#b45309' },
            { id: 'broken', label: `Enlaces rotos (${brokenItems.length})`, icon: Unlink, color: '#dc2626' },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '7px 13px',
                  borderRadius: '999px',
                  border: `1px solid ${active ? '#0f172a' : '#cbd5e1'}`,
                  background: active ? '#0f172a' : '#fff',
                  color: active ? '#fff' : tab.color,
                  fontWeight: 700,
                  fontSize: '0.79rem',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                <Icon size={14} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Lista */}
        <div style={{ padding: '12px 16px', overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {toast && (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '8px 12px', borderRadius: '10px', background: '#ecfdf5', border: '1px solid #a7f3d0', color: '#065f46', fontSize: '0.8rem', fontWeight: 700 }}>
              <CheckCircle2 size={15} /> {toast}
            </div>
          )}

          {listToShow.length === 0 ? (
            <div style={{ padding: '32px', textAlign: 'center', color: '#64748b', fontSize: '0.86rem' }}>
              {scanning && activeTab !== 'missing'
                ? 'Escaneando imágenes...'
                : 'No hay incidencias en esta categoría.'}
            </div>
          ) : (
            listToShow.map((ing) => (
              <div
                key={ing.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '12px',
                  padding: '8px 12px',
                  borderRadius: '12px',
                  border: '1px solid #e2e8f0',
                  background: '#fff',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                  {activeTab === 'lowres' && ing.image_url ? (
                    <img
                      src={ing.image_url}
                      alt={ing.name}
                      style={{
                        width: '44px',
                        height: '44px',
                        borderRadius: '8px',
                        objectFit: 'cover',
                        border: '1px solid #cbd5e1',
                        flexShrink: 0,
                      }}
                    />
                  ) : (
                    <div
                      style={{
                        width: '44px',
                        height: '44px',
                        borderRadius: '8px',
                        background: '#f1f5f9',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        color: '#94a3b8',
                        flexShrink: 0,
                      }}
                    >
                      {activeTab === 'broken' ? <Unlink size={18} /> : <ImageOff size={18} />}
                    </div>
                  )}
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: '0.84rem', color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {ing.name}
                    </div>
                    <div style={{ fontSize: '0.72rem', color: '#64748b' }}>
                      {ing.provider || 'Sin proveedor'}
                      {activeTab === 'lowres' && ing._w ? ` · ${ing._w}×${ing._h} px` : ''}
                      {activeTab === 'broken' && ing._reason ? ` · ${ing._reason}` : ''}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={uploadingId === ing.id}
                  onClick={() => triggerUpload(ing.id)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                    padding: '7px 12px',
                    borderRadius: '9px',
                    border: 'none',
                    background: '#0f172a',
                    color: '#fff',
                    fontSize: '0.76rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                    flexShrink: 0,
                  }}
                >
                  {uploadingId === ing.id ? <Loader2 size={14} className="animate-spin" /> : <Camera size={14} />}
                  <span>{activeTab === 'missing' ? 'Subir foto' : 'Reemplazar HD'}</span>
                </button>
              </div>
            ))
          )}
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          style={{ display: 'none' }}
          onChange={handleFileChange}
        />
      </div>
    </div>,
    document.body
  );
}
