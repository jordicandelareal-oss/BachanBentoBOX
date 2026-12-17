import React, { useRef, useState } from 'react';
import { Clock, Users } from 'lucide-react';

export const DEFAULT_FLOORPLAN_COORDS = {
  T1: { pos_x: 24, pos_y: 8 },
  T2: { pos_x: 50, pos_y: 8 },
  T3: { pos_x: 76, pos_y: 8 },
  B1: { pos_x: 22, pos_y: 26 },
  B2: { pos_x: 22, pos_y: 36 },
  B3: { pos_x: 22, pos_y: 46 },
  M1: { pos_x: 80, pos_y: 24 },
  M2: { pos_x: 80, pos_y: 37 },
  M3: { pos_x: 80, pos_y: 50 },
  M4: { pos_x: 80, pos_y: 63 },
  M5: { pos_x: 80, pos_y: 76 },
  M6: { pos_x: 46, pos_y: 36 },
  M7: { pos_x: 46, pos_y: 66 },
};

function getFallbackCoords(table, idx) {
  const preset = DEFAULT_FLOORPLAN_COORDS[table.code];
  if (preset) return preset;
  if (table.zone === 'terrace') return { pos_x: 20 + ((idx % 4) * 20), pos_y: 8 };
  if (table.zone === 'bar') return { pos_x: 22, pos_y: 24 + ((idx % 4) * 10) };
  return { pos_x: 50 + ((idx % 3) * 15), pos_y: 30 + ((Math.floor(idx / 3) % 4) * 14) };
}

export default function RestaurantFloorPlan({
  tables = [],
  editable = false,
  onMoveTable = null,
  onSelectTable = null,
  getTableMeta = null,
  activeTableCode = null,
  minHeight = 520,
}) {
  const containerRef = useRef(null);
  const [draggingId, setDraggingId] = useState(null);
  const [dragPos, setDragPos] = useState(null);

  const handlePointerDown = (e, table, currentX, currentY) => {
    if (!editable) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraggingId(table.id);
    setDragPos({ x: currentX, y: currentY });
  };

  const handlePointerMove = (e) => {
    if (!editable || !draggingId || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const rawX = ((e.clientX - rect.left) / rect.width) * 100;
    const rawY = ((e.clientY - rect.top) / rect.height) * 100;
    const x = Math.max(4, Math.min(96, Number(rawX.toFixed(2))));
    const y = Math.max(4, Math.min(96, Number(rawY.toFixed(2))));
    setDragPos({ x, y });
  };

  const handlePointerUp = async (table) => {
    if (!editable || !draggingId || draggingId !== table.id) return;
    const finalPos = dragPos;
    setDraggingId(null);
    setDragPos(null);
    if (finalPos && onMoveTable) {
      await onMoveTable(table, finalPos.x, finalPos.y);
    }
  };

  return (
    <div
      ref={containerRef}
      onPointerMove={handlePointerMove}
      style={{
        position: 'relative',
        width: '100%',
        minHeight: `${minHeight}px`,
        background: '#f8fafc',
        border: '2px solid #cbd5e1',
        borderRadius: '16px',
        overflow: 'hidden',
        userSelect: 'none',
        touchAction: editable ? 'none' : 'auto',
      }}
    >
      {/* Terraza / Entrada (Exterior frontal) */}
      <div
        style={{
          position: 'absolute',
          left: '2%',
          top: '2%',
          width: '96%',
          height: '14%',
          borderRadius: '12px',
          background: 'rgba(22, 163, 74, 0.08)',
          border: '1.5px dashed #86efac',
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          padding: '6px 12px',
          pointerEvents: 'none',
        }}
      >
        <span style={{ fontSize: '0.7rem', fontWeight: 800, color: '#15803d', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
          🌿 Terraza Exterior
        </span>
        <span style={{ fontSize: '0.7rem', fontWeight: 800, color: '#0f172a', background: '#ffffff', padding: '2px 8px', borderRadius: '999px', border: '1px solid #cbd5e1' }}>
          🚪 Entrada Principal
        </span>
      </div>

      {/* La Barra (Izquierda, primera mitad) */}
      <div
        style={{
          position: 'absolute',
          left: '2%',
          top: '19%',
          width: '28%',
          height: '32%',
          borderRadius: '12px',
          background: '#fef3c7',
          border: '1.5px solid #f59e0b',
          padding: '8px 10px',
          pointerEvents: 'none',
        }}
      >
        <div style={{ fontSize: '0.72rem', fontWeight: 800, color: '#92400e', textTransform: 'uppercase' }}>
          🍶 Barra
        </div>
      </div>

      {/* La Cocina + Pase de Platos (Izquierda, segunda mitad) */}
      <div
        style={{
          position: 'absolute',
          left: '2%',
          top: '53%',
          width: '28%',
          height: '30%',
          borderRadius: '12px',
          background: '#f1f5f9',
          border: '1.5px solid #94a3b8',
          padding: '10px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          pointerEvents: 'none',
        }}
      >
        <div style={{ fontSize: '0.74rem', fontWeight: 800, color: '#334155', textTransform: 'uppercase' }}>
          🔥 Cocina
        </div>
        <div
          style={{
            alignSelf: 'flex-end',
            background: '#0f172a',
            color: '#ffffff',
            fontSize: '0.66rem',
            fontWeight: 800,
            padding: '4px 8px',
            borderRadius: '8px',
          }}
        >
          Ventana / Pase ➔
        </div>
      </div>

      {/* La Sala (Derecha) */}
      <div
        style={{
          position: 'absolute',
          left: '32%',
          top: '19%',
          width: '66%',
          height: '64%',
          borderRadius: '12px',
          background: '#ffffff',
          border: '1.5px solid #e2e8f0',
          padding: '8px 12px',
          pointerEvents: 'none',
        }}
      >
        <span style={{ fontSize: '0.72rem', fontWeight: 800, color: '#64748b', textTransform: 'uppercase' }}>
          🪑 Sala Interior
        </span>
      </div>

      {/* Pared del Fondo: Baño Señoras, Almacén, Baño Hombres */}
      <div
        style={{
          position: 'absolute',
          left: '2%',
          top: '85%',
          width: '29%',
          height: '12%',
          borderRadius: '10px',
          background: '#fce7f3',
          border: '1px solid #f9a8d4',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: '0.7rem',
          fontWeight: 800,
          color: '#9d174d',
          pointerEvents: 'none',
        }}
      >
        🚺 Baño Señoras
      </div>
      <div
        style={{
          position: 'absolute',
          left: '33%',
          top: '85%',
          width: '32%',
          height: '12%',
          borderRadius: '10px',
          background: '#e2e8f0',
          border: '1px solid #94a3b8',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: '0.7rem',
          fontWeight: 800,
          color: '#334155',
          pointerEvents: 'none',
        }}
      >
        📦 Almacén Privado
      </div>
      <div
        style={{
          position: 'absolute',
          left: '67%',
          top: '85%',
          width: '31%',
          height: '12%',
          borderRadius: '10px',
          background: '#dbeafe',
          border: '1px solid #93c5fd',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: '0.7rem',
          fontWeight: 800,
          color: '#1e40af',
          pointerEvents: 'none',
        }}
      >
        🚹 Baño Hombres
      </div>

      {/* Mesas */}
      {tables.map((t, idx) => {
        const fallback = getFallbackCoords(t, idx);
        const baseX = t.pos_x != null ? Number(t.pos_x) : fallback.pos_x;
        const baseY = t.pos_y != null ? Number(t.pos_y) : fallback.pos_y;
        const isDragging = draggingId === t.id;
        const x = isDragging && dragPos ? dragPos.x : baseX;
        const y = isDragging && dragPos ? dragPos.y : baseY;

        const meta = getTableMeta ? getTableMeta(t) : null;
        const isOccupied = Boolean(meta?.isOccupied);
        const isSelected = activeTableCode && activeTableCode === t.code;
        const isBar = t.zone === 'bar';
        const isFourSeats = Number(t.seats || 2) >= 4;

        const widthPx = isBar ? 74 : isFourSeats ? 108 : 84;
        const heightPx = isBar ? 42 : isFourSeats ? 64 : 52;

        return (
          <button
            key={t.id}
            type="button"
            onPointerDown={(e) => handlePointerDown(e, t, baseX, baseY)}
            onPointerUp={() => handlePointerUp(t)}
            onClick={() => {
              if (!editable && onSelectTable) onSelectTable(t);
            }}
            style={{
              position: 'absolute',
              left: `${x}%`,
              top: `${y}%`,
              transform: 'translate(-50%, -50%)',
              width: `${widthPx}px`,
              minHeight: `${heightPx}px`,
              borderRadius: isBar ? '999px' : '12px',
              border: isSelected
                ? '2.5px solid #2563eb'
                : isOccupied
                  ? '2px solid #dc2626'
                  : '1.5px solid #16a34a',
              background: isOccupied ? '#fef2f2' : '#ffffff',
              color: '#0f172a',
              boxShadow: isDragging
                ? '0 12px 24px rgba(15, 23, 42, 0.28)'
                : '0 2px 6px rgba(15, 23, 42, 0.10)',
              cursor: editable ? 'grab' : 'pointer',
              padding: '4px 6px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '2px',
              zIndex: isDragging ? 30 : isOccupied ? 15 : 10,
              transition: isDragging ? 'none' : 'box-shadow 0.15s ease',
            }}
            title={`${t.code} · ${t.label} (${t.seats} pl.)`}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontWeight: 900, fontSize: '0.78rem', lineHeight: 1.1 }}>
              <span>{t.code}</span>
              <span style={{ fontSize: '0.66rem', fontWeight: 700, color: '#64748b' }}>
                {t.seats}p
              </span>
            </div>

            {isOccupied ? (
              <>
                <div style={{ fontSize: '0.74rem', fontWeight: 900, color: '#b91c1c', lineHeight: 1.1 }}>
                  {Number(meta.total || 0).toFixed(2)} €
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.64rem', fontWeight: 700, color: '#475569' }}>
                  <Users size={10} /> {meta.guests || 1}
                  {meta.elapsedLabel ? ` · ${meta.elapsedLabel}` : ''}
                </div>
              </>
            ) : (
              <div style={{ fontSize: '0.66rem', fontWeight: 700, color: '#15803d', lineHeight: 1.1 }}>
                Libre
              </div>
            )}

            {meta?.nextReservationLabel && (
              <div
                style={{
                  position: 'absolute',
                  top: '-9px',
                  right: '-6px',
                  background: '#fef3c7',
                  color: '#92400e',
                  border: '1px solid #f59e0b',
                  borderRadius: '999px',
                  padding: '1px 5px',
                  fontSize: '0.6rem',
                  fontWeight: 800,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '2px',
                  whiteSpace: 'nowrap',
                }}
              >
                <Clock size={9} /> {meta.nextReservationLabel}
              </div>
            )}
          </button>
        );
      })}
    </div>
  );
}
