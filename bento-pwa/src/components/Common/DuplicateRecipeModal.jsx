import React, { useState, useEffect, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Copy, X, Loader2, AlertCircle, EyeOff } from 'lucide-react';

const normalizeName = (s) => (s || '').trim().toLowerCase();

function buildSuggestedName(originalName, existingSet) {
  const base = (originalName || 'Receta').trim();
  const first = `${base} (Copia)`;
  if (!existingSet.has(normalizeName(first))) return first;
  for (let i = 2; i <= 50; i += 1) {
    const candidate = `${base} (Copia ${i})`;
    if (!existingSet.has(normalizeName(candidate))) return candidate;
  }
  return `${base} (Copia ${Date.now().toString().slice(-3)})`;
}

/**
 * Modal táctil para duplicar cualquier Elaboración o Bento&Teishoku con nombre personalizado.
 * Crea la copia como borrador oculto en TPV (is_published = false, sin foto ni PVP)
 * y la abre inmediatamente en su editor.
 */
export default function DuplicateRecipeModal({
  isOpen,
  sourceRecipe,
  existingNames = [],
  onClose,
  onConfirm,
}) {
  const inputRef = useRef(null);
  const [name, setName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState('');

  const existingSet = useMemo(
    () => new Set((existingNames || []).map(normalizeName).filter(Boolean)),
    [existingNames]
  );

  useEffect(() => {
    if (!isOpen || !sourceRecipe) return;
    const suggested = buildSuggestedName(sourceRecipe.name, existingSet);
    setName(suggested);
    setServerError('');
    setSubmitting(false);

    // Enfocar y seleccionar todo el texto para escribir el nuevo nombre directamente
    const timer = setTimeout(() => {
      if (inputRef.current) {
        inputRef.current.focus();
        inputRef.current.select();
      }
    }, 30);
    return () => clearTimeout(timer);
  }, [isOpen, sourceRecipe, existingSet]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !submitting) {
        e.stopPropagation();
        onClose?.();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, submitting, onClose]);

  if (!isOpen || !sourceRecipe) return null;

  const cleanName = name.trim();
  const isDuplicate = cleanName.length > 0 && existingSet.has(normalizeName(cleanName));
  const validationError = !cleanName
    ? 'Introduce un nombre para la nueva ficha.'
    : isDuplicate
      ? `Ya existe una ficha llamada "${cleanName}". Elige otro nombre.`
      : '';

  const isBento = sourceRecipe?.recipe_type === 'bento';
  const kindLabel = isBento ? 'Bento / Teishoku' : 'Elaboración';

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting || validationError) return;
    setSubmitting(true);
    setServerError('');
    try {
      await onConfirm(cleanName);
    } catch (err) {
      setServerError(err?.message || 'No se pudo duplicar la ficha.');
      setSubmitting(false);
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Duplicar ${kindLabel}`}
      onClick={() => !submitting && onClose?.()}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 10060,
        background: 'rgba(8, 12, 22, 0.72)',
        backdropFilter: 'blur(6px)',
        WebkitBackdropFilter: 'blur(6px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '460px',
          background: '#ffffff',
          borderRadius: '22px',
          boxShadow: '0 25px 60px rgba(0, 0, 0, 0.35)',
          overflow: 'hidden',
        }}
      >
        <header
          style={{
            background: '#0f172a',
            color: '#ffffff',
            padding: '18px 20px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
            <span
              style={{
                width: '36px',
                height: '36px',
                borderRadius: '11px',
                background: 'rgba(245, 230, 200, 0.16)',
                color: '#f5e6c8',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <Copy size={18} />
            </span>
            <div style={{ minWidth: 0 }}>
              <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 900, color: '#f5e6c8' }}>
                Duplicar {kindLabel}
              </h3>
              <p
                style={{
                  margin: '2px 0 0',
                  fontSize: '0.76rem',
                  color: '#94a3b8',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
                title={sourceRecipe.name}
              >
                Original: {sourceRecipe.name}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => !submitting && onClose?.()}
            disabled={submitting}
            aria-label="Cerrar"
            style={{
              background: 'rgba(255, 255, 255, 0.1)',
              border: 'none',
              color: '#ffffff',
              width: '34px',
              height: '34px',
              borderRadius: '10px',
              cursor: submitting ? 'not-allowed' : 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <X size={18} />
          </button>
        </header>

        <form onSubmit={handleSubmit} style={{ padding: '20px' }}>
          <div style={{ marginBottom: '14px' }}>
            <label
              htmlFor="duplicate-recipe-name-input"
              style={{
                display: 'block',
                fontSize: '0.76rem',
                fontWeight: 800,
                textTransform: 'uppercase',
                letterSpacing: '0.04em',
                color: '#475569',
                marginBottom: '8px',
              }}
            >
              Nombre de la nueva ficha <span style={{ color: '#ef4444' }}>*</span>
            </label>
            <input
              ref={inputRef}
              id="duplicate-recipe-name-input"
              type="text"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (serverError) setServerError('');
              }}
              disabled={submitting}
              placeholder="Ej: Onigiri de Salmón Picante..."
              style={{
                width: '100%',
                boxSizing: 'border-box',
                padding: '13px 14px',
                borderRadius: '14px',
                border: `2px solid ${validationError || serverError ? '#fca5a5' : '#cbd5e1'}`,
                fontSize: '0.98rem',
                fontWeight: 700,
                color: '#0f172a',
                outline: 'none',
                background: '#f8fafc',
              }}
            />
          </div>

          {(validationError || serverError) && (
            <div
              role="alert"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '10px 12px',
                borderRadius: '12px',
                background: '#fef2f2',
                border: '1px solid #fecaca',
                color: '#b91c1c',
                fontSize: '0.8rem',
                fontWeight: 700,
                marginBottom: '14px',
              }}
            >
              <AlertCircle size={16} style={{ flexShrink: 0 }} />
              <span>{serverError || validationError}</span>
            </div>
          )}

          <div
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: '9px',
              padding: '11px 13px',
              borderRadius: '12px',
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              color: '#475569',
              fontSize: '0.78rem',
              lineHeight: 1.4,
              marginBottom: '18px',
            }}
          >
            <EyeOff size={15} style={{ color: '#0284c7', flexShrink: 0, marginTop: '2px' }} />
            <span>
              Se clonará el escandallo completo y la ficha técnica como <strong>borrador oculto en el TPV</strong> (sin foto ni PVP) y se abrirá automáticamente para editarla.
            </span>
          </div>

          <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              style={{
                padding: '12px 18px',
                borderRadius: '12px',
                border: '1px solid #cbd5e1',
                background: '#ffffff',
                color: '#334155',
                fontWeight: 800,
                fontSize: '0.88rem',
                cursor: submitting ? 'not-allowed' : 'pointer',
              }}
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submitting || Boolean(validationError)}
              style={{
                padding: '12px 20px',
                borderRadius: '12px',
                border: 'none',
                background: submitting || validationError ? '#94a3b8' : '#0f172a',
                color: '#f5e6c8',
                fontWeight: 900,
                fontSize: '0.88rem',
                cursor: submitting || validationError ? 'not-allowed' : 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
              }}
            >
              {submitting ? (
                <>
                  <Loader2 size={16} className="animate-spin" />
                  <span>Duplicando...</span>
                </>
              ) : (
                <>
                  <Copy size={16} />
                  <span>Duplicar y Editar</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}
