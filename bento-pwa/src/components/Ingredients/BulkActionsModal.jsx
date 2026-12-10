import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Truck,
  Tag,
  MapPin,
  SlidersHorizontal,
  Trash2,
  Loader2,
  AlertTriangle,
  CheckCircle2,
} from 'lucide-react';
import { supabase } from '../../lib/supabaseClient';
import { STORAGE_LOCATIONS } from '../../utils/inventoryAnalytics';

/**
 * Modal compacto para ejecutar acciones masivas sobre los insumos seleccionados:
 * - 'provider': Asignar proveedor en bloque
 * - 'category': Asignar categoría y subcategoría en bloque
 * - 'location': Asignar ubicación en almacén en bloque
 * - 'minmax':   Fijar Stock Mínimo / Máximo en bloque
 * - 'delete':   Eliminar seleccionados (solo huérfanos sin referencias en recetas)
 */
export default function BulkActionsModal({
  action, // 'provider' | 'category' | 'location' | 'minmax' | 'delete'
  selectedIngredients = [],
  providers = [],
  categories = [],
  usageById = {},
  onClose,
  onBulkUpdate,
  onBulkDeleteOrphans,
}) {
  const [providerId, setProviderId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [subcategoryId, setSubcategoryId] = useState('');
  const [subcategories, setSubcategories] = useState([]);
  const [locationValue, setLocationValue] = useState('');
  const [minStockVal, setMinStockVal] = useState('');
  const [maxStockVal, setMaxStockVal] = useState('');
  const [busy, setBusy] = useState(false);
  const [deleteReport, setDeleteReport] = useState(null);

  useEffect(() => {
    setDeleteReport(null);
    setBusy(false);
    setProviderId('');
    setCategoryId('');
    setSubcategoryId('');
    setLocationValue('');
    setMinStockVal('');
    setMaxStockVal('');
  }, [action]);

  useEffect(() => {
    if (action !== 'category' || !categoryId) {
      setSubcategories([]);
      setSubcategoryId('');
      return;
    }
    let cancelled = false;
    supabase
      .from('subcategories')
      .select('id, name, sort_order')
      .eq('category_id', categoryId)
      .order('sort_order', { ascending: true })
      .order('name', { ascending: true })
      .then(({ data }) => {
        if (!cancelled) {
          setSubcategories(data || []);
          setSubcategoryId('');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [action, categoryId]);

  if (!action || selectedIngredients.length === 0) return null;

  const selectedIds = selectedIngredients.map((i) => i.id);
  const orphanSelected = selectedIngredients.filter(
    (i) => !(usageById[i.id]?.recipe_count > 0)
  );
  const usedSelected = selectedIngredients.filter(
    (i) => (usageById[i.id]?.recipe_count || 0) > 0
  );

  const metaByAction = {
    provider: { title: 'Asignar Proveedor en Bloque', icon: Truck },
    category: { title: 'Asignar Categoría en Bloque', icon: Tag },
    location: { title: 'Asignar Ubicación en Almacén', icon: MapPin },
    minmax: { title: 'Fijar Stock Mínimo / Máximo', icon: SlidersHorizontal },
    delete: { title: 'Eliminar Insumos Huérfanos', icon: Trash2 },
  };
  const MetaIcon = metaByAction[action]?.icon || Tag;

  const handleApply = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      if (action === 'provider') {
        const prov = providers.find((p) => p.id === providerId);
        const res = await onBulkUpdate(selectedIds, {
          provider_id: providerId || null,
          provider: prov ? prov.name : null,
        });
        if (!res.success) alert(res.error);
        else onClose(true);
      } else if (action === 'category') {
        if (!categoryId) {
          alert('Selecciona una categoría.');
          setBusy(false);
          return;
        }
        const res = await onBulkUpdate(selectedIds, {
          category_id: categoryId,
          subcategory_id: subcategoryId || null,
        });
        if (!res.success) alert(res.error);
        else onClose(true);
      } else if (action === 'location') {
        const cleanLoc = locationValue.trim() || null;
        const res = await onBulkUpdate(selectedIds, {
          storage_location: cleanLoc,
        });
        if (!res.success) alert(res.error);
        else onClose(true);
      } else if (action === 'minmax') {
        const patch = {};
        if (minStockVal !== '') {
          const n = parseFloat(minStockVal);
          if (Number.isFinite(n) && n >= 0) patch.min_stock = n;
        }
        if (maxStockVal !== '') {
          const n = parseFloat(maxStockVal);
          if (Number.isFinite(n) && n >= 0) patch.max_stock = n;
        }
        if (Object.keys(patch).length === 0) {
          alert('Indica al menos Stock Mínimo o Stock Máximo.');
          setBusy(false);
          return;
        }
        const res = await onBulkUpdate(selectedIds, patch);
        if (!res.success) alert(res.error);
        else onClose(true);
      } else if (action === 'delete') {
        const res = await onBulkDeleteOrphans(selectedIds);
        if (!res.success) {
          alert(res.error || 'Error eliminando insumos huérfanos.');
        } else {
          setDeleteReport(res);
          if (res.skipped.length === 0) {
            onClose(true);
          }
        }
      }
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={metaByAction[action]?.title || 'Acción masiva'}
      onClick={() => !busy && onClose(Boolean(deleteReport))}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 10150,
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
          maxWidth: '490px',
          maxHeight: '88dvh',
          background: '#ffffff',
          borderRadius: '22px',
          boxShadow: '0 25px 60px rgba(0, 0, 0, 0.35)',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        <header
          style={{
            background: action === 'delete' ? '#7f1d1d' : '#0f172a',
            color: '#fff',
            padding: '16px 20px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <MetaIcon size={19} color="#f5e6c8" />
            <div>
              <h3 style={{ margin: 0, fontSize: '0.98rem', fontWeight: 900, color: '#f5e6c8' }}>
                {metaByAction[action]?.title}
              </h3>
              <p style={{ margin: '2px 0 0', fontSize: '0.75rem', color: 'rgba(255,255,255,0.75)' }}>
                {selectedIngredients.length}{' '}
                {selectedIngredients.length === 1 ? 'insumo seleccionado' : 'insumos seleccionados'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => !busy && onClose(Boolean(deleteReport))}
            style={{
              background: 'rgba(255,255,255,0.12)',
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
        </header>

        <form onSubmit={handleApply} style={{ padding: '20px', overflowY: 'auto' }}>
          {action === 'provider' && (
            <div style={{ marginBottom: '18px' }}>
              <label className="form-label" style={{ display: 'block', marginBottom: '8px' }}>
                Selecciona el proveedor para los {selectedIngredients.length} insumos
              </label>
              <select
                value={providerId}
                onChange={(e) => setProviderId(e.target.value)}
                style={{
                  width: '100%',
                  padding: '12px 14px',
                  borderRadius: '12px',
                  border: '2px solid #cbd5e1',
                  fontSize: '0.92rem',
                  fontWeight: 700,
                }}
              >
                <option value="">— Quitar proveedor asignado —</option>
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {action === 'category' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', marginBottom: '18px' }}>
              <div>
                <label className="form-label" style={{ display: 'block', marginBottom: '6px' }}>
                  Categoría *
                </label>
                <select
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                  required
                  style={{
                    width: '100%',
                    padding: '12px 14px',
                    borderRadius: '12px',
                    border: '2px solid #cbd5e1',
                    fontSize: '0.92rem',
                    fontWeight: 700,
                  }}
                >
                  <option value="">— Elegir Categoría —</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="form-label" style={{ display: 'block', marginBottom: '6px' }}>
                  Subcategoría (opcional)
                </label>
                <select
                  value={subcategoryId}
                  onChange={(e) => setSubcategoryId(e.target.value)}
                  disabled={!categoryId}
                  style={{
                    width: '100%',
                    padding: '12px 14px',
                    borderRadius: '12px',
                    border: '2px solid #cbd5e1',
                    fontSize: '0.92rem',
                    fontWeight: 700,
                  }}
                >
                  <option value="">— Sin subcategoría —</option>
                  {subcategories.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {action === 'location' && (
            <div style={{ marginBottom: '18px' }}>
              <label className="form-label" style={{ display: 'block', marginBottom: '8px' }}>
                Zona física en almacén
              </label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' }}>
                {STORAGE_LOCATIONS.map((loc) => (
                  <button
                    key={loc}
                    type="button"
                    onClick={() => setLocationValue(loc)}
                    style={{
                      padding: '8px 12px',
                      borderRadius: '999px',
                      border: `1px solid ${locationValue === loc ? '#0f172a' : '#cbd5e1'}`,
                      background: locationValue === loc ? '#0f172a' : '#f8fafc',
                      color: locationValue === loc ? '#f5e6c8' : '#334155',
                      fontSize: '0.8rem',
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    {loc}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setLocationValue('')}
                  style={{
                    padding: '8px 12px',
                    borderRadius: '999px',
                    border: '1px dashed #cbd5e1',
                    background: '#fff',
                    color: '#64748b',
                    fontSize: '0.78rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  Limpiar ubicación
                </button>
              </div>
              <input
                type="text"
                value={locationValue}
                onChange={(e) => setLocationValue(e.target.value)}
                placeholder="O escribe una ubicación personalizada (ej. Estantería B2)..."
                style={{
                  width: '100%',
                  boxSizing: 'border-box',
                  padding: '12px 14px',
                  borderRadius: '12px',
                  border: '2px solid #cbd5e1',
                  fontSize: '0.9rem',
                  fontWeight: 700,
                }}
              />
            </div>
          )}

          {action === 'minmax' && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '18px' }}>
              <div>
                <label className="form-label" style={{ display: 'block', marginBottom: '6px' }}>
                  Stock Mínimo (g / ud)
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={minStockVal}
                  onChange={(e) => setMinStockVal(e.target.value)}
                  placeholder="Sin cambio"
                  style={{
                    width: '100%',
                    boxSizing: 'border-box',
                    padding: '12px',
                    borderRadius: '12px',
                    border: '2px solid #cbd5e1',
                    fontSize: '0.95rem',
                    fontWeight: 800,
                  }}
                />
              </div>
              <div>
                <label className="form-label" style={{ display: 'block', marginBottom: '6px' }}>
                  Stock Máximo (g / ud)
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={maxStockVal}
                  onChange={(e) => setMaxStockVal(e.target.value)}
                  placeholder="Sin cambio"
                  style={{
                    width: '100%',
                    boxSizing: 'border-box',
                    padding: '12px',
                    borderRadius: '12px',
                    border: '2px solid #cbd5e1',
                    fontSize: '0.95rem',
                    fontWeight: 800,
                  }}
                />
              </div>
              <p style={{ gridColumn: '1 / -1', margin: 0, fontSize: '0.76rem', color: '#64748b' }}>
                Deja un campo vacío si solo quieres actualizar el otro.
              </p>
            </div>
          )}

          {action === 'delete' && !deleteReport && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginBottom: '18px' }}>
              <div
                style={{
                  padding: '12px 14px',
                  borderRadius: '12px',
                  background: '#f8fafc',
                  border: '1px solid #e2e8f0',
                  fontSize: '0.84rem',
                  color: '#334155',
                }}
              >
                Se eliminarán permanentemente <strong>{orphanSelected.length}</strong> insumos huérfanos (sin uso en ninguna elaboración ni bento).
              </div>

              {usedSelected.length > 0 && (
                <div
                  style={{
                    padding: '12px 14px',
                    borderRadius: '12px',
                    background: '#fffbeb',
                    border: '1px solid #fcd34d',
                    color: '#92400e',
                    fontSize: '0.8rem',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 800, marginBottom: '6px' }}>
                    <AlertTriangle size={15} />
                    <span>
                      {usedSelected.length}{' '}
                      {usedSelected.length === 1 ? 'insumo protegido se omitirá' : 'insumos protegidos se omitirán'} por estar en recetas:
                    </span>
                  </div>
                  <ul style={{ margin: 0, paddingLeft: '18px', maxHeight: '140px', overflowY: 'auto' }}>
                    {usedSelected.map((ing) => (
                      <li key={ing.id} style={{ marginBottom: '3px' }}>
                        <strong>{ing.name}</strong> → {(usageById[ing.id]?.recipe_names || []).join(', ')}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {action === 'delete' && deleteReport && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginBottom: '18px' }}>
              <div
                style={{
                  padding: '12px 14px',
                  borderRadius: '12px',
                  background: '#ecfdf5',
                  border: '1px solid #86efac',
                  color: '#166534',
                  fontSize: '0.84rem',
                  fontWeight: 700,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                }}
              >
                <CheckCircle2 size={18} />
                <span>
                  Eliminados {deleteReport.deletedCount} insumos huérfanos correctamente.
                </span>
              </div>
              {deleteReport.skipped.length > 0 && (
                <div
                  style={{
                    padding: '12px 14px',
                    borderRadius: '12px',
                    background: '#fffbeb',
                    border: '1px solid #fcd34d',
                    color: '#92400e',
                    fontSize: '0.8rem',
                  }}
                >
                  <div style={{ fontWeight: 800, marginBottom: '6px' }}>
                    Omitidos por estar en uso ({deleteReport.skipped.length}):
                  </div>
                  <ul style={{ margin: 0, paddingLeft: '18px', maxHeight: '160px', overflowY: 'auto' }}>
                    {deleteReport.skipped.map((sk) => (
                      <li key={sk.id} style={{ marginBottom: '3px' }}>
                        <strong>{sk.name}</strong> → {(sk.recipes || []).join(', ')}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
            {deleteReport ? (
              <button
                type="button"
                onClick={() => onClose(true)}
                style={{
                  padding: '11px 20px',
                  borderRadius: '12px',
                  border: 'none',
                  background: '#0f172a',
                  color: '#f5e6c8',
                  fontWeight: 900,
                  cursor: 'pointer',
                }}
              >
                Entendido
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => onClose(false)}
                  disabled={busy}
                  style={{
                    padding: '11px 18px',
                    borderRadius: '12px',
                    border: '1px solid #cbd5e1',
                    background: '#fff',
                    color: '#334155',
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={busy || (action === 'delete' && orphanSelected.length === 0)}
                  style={{
                    padding: '11px 20px',
                    borderRadius: '12px',
                    border: 'none',
                    background:
                      action === 'delete'
                        ? orphanSelected.length === 0
                          ? '#94a3b8'
                          : '#dc2626'
                        : '#0f172a',
                    color: action === 'delete' ? '#fff' : '#f5e6c8',
                    fontWeight: 900,
                    cursor:
                      busy || (action === 'delete' && orphanSelected.length === 0)
                        ? 'not-allowed'
                        : 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '7px',
                  }}
                >
                  {busy && <Loader2 size={16} className="animate-spin" />}
                  <span>
                    {action === 'delete'
                      ? `Eliminar ${orphanSelected.length} huérfano${orphanSelected.length === 1 ? '' : 's'}`
                      : 'Aplicar a seleccionados'}
                  </span>
                </button>
              </>
            )}
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}
