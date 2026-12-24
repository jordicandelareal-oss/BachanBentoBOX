import React, { useState, useMemo, useRef, useEffect } from 'react';
import { Search, X } from 'lucide-react';

/**
 * Combobox compacto con filtro en tiempo real para vincular líneas de factura
 * a insumos existentes de Almacén, mostrando nombre, unidad (Gr/Ud) y coste actual.
 */
export default function IngredientSearchCombobox({
  ingredients = [],
  value = '',
  onChange,
  placeholder = 'Buscar insumo...',
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const wrapperRef = useRef(null);

  const selected = useMemo(
    () => (value ? ingredients.find((i) => i.id === value) || null : null),
    [ingredients, value]
  );

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const filtered = useMemo(() => {
    const q = query
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    if (!q) return ingredients.slice(0, 40);
    return ingredients
      .filter((ing) => {
        const nameNorm = String(ing.name || '')
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '');
        return nameNorm.includes(q);
      })
      .slice(0, 40);
  }, [ingredients, query]);

  const formatOptionLabel = (ing) => {
    const isWeight = ing.calculation_type === 'peso';
    const unit = isWeight ? 'Gr' : 'Ud';
    const cost = Number(ing.net_cost_per_unit || 0);
    const costStr =
      cost > 0
        ? ` · ${cost.toLocaleString('es-ES', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          })} €/${isWeight ? 'kg' : 'ud'}`
        : '';
    return `${ing.name} (${unit})${costStr}`;
  };

  return (
    <div ref={wrapperRef} style={{ position: 'relative', minWidth: '220px', width: '100%' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '4px',
          border: '1px solid #cbd5e1',
          borderRadius: '7px',
          background: '#fff',
          padding: '4px 7px',
        }}
        onClick={() => setOpen(true)}
      >
        <Search size={12} style={{ color: '#94a3b8', flexShrink: 0 }} />
        <input
          type="text"
          value={open ? query : selected ? `${selected.name} (${selected.calculation_type === 'peso' ? 'Gr' : 'Ud'})` : ''}
          placeholder={selected ? `${selected.name} (${selected.calculation_type === 'peso' ? 'Gr' : 'Ud'})` : placeholder}
          onFocus={() => {
            setOpen(true);
            setQuery('');
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!open) setOpen(true);
          }}
          style={{
            border: 'none',
            outline: 'none',
            width: '100%',
            fontSize: '0.73rem',
            fontWeight: selected && !open ? 700 : 500,
            color: '#0f172a',
            background: 'transparent',
            padding: 0,
          }}
        />
        {(value || query) && (
          <button
            type="button"
            title="Limpiar selección"
            onClick={(e) => {
              e.stopPropagation();
              setQuery('');
              onChange('');
              setOpen(true);
            }}
            style={{
              border: 'none',
              background: 'transparent',
              padding: 0,
              cursor: 'pointer',
              color: '#94a3b8',
              display: 'inline-flex',
            }}
          >
            <X size={12} />
          </button>
        )}
      </div>

      {open && (
        <div
          style={{
            position: 'absolute',
            top: 'calc(100% + 2px)',
            left: 0,
            right: 0,
            minWidth: '250px',
            maxHeight: '210px',
            overflowY: 'auto',
            background: '#fff',
            border: '1px solid #cbd5e1',
            borderRadius: '8px',
            boxShadow: '0 10px 25px rgba(15, 23, 42, 0.16)',
            zIndex: 50,
          }}
        >
          {filtered.length === 0 ? (
            <div style={{ padding: '8px 10px', fontSize: '0.72rem', color: '#64748b' }}>
              Sin coincidencias
            </div>
          ) : (
            filtered.map((ing) => {
              const isSelected = ing.id === value;
              return (
                <button
                  key={ing.id}
                  type="button"
                  onClick={() => {
                    onChange(ing.id);
                    setQuery('');
                    setOpen(false);
                  }}
                  style={{
                    display: 'block',
                    width: '100%',
                    textAlign: 'left',
                    padding: '6px 9px',
                    border: 'none',
                    borderBottom: '1px solid #f1f5f9',
                    background: isSelected ? '#e0f2fe' : '#fff',
                    color: '#0f172a',
                    fontSize: '0.72rem',
                    fontWeight: isSelected ? 800 : 500,
                    cursor: 'pointer',
                  }}
                >
                  {formatOptionLabel(ing)}
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
