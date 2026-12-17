import React, { useRef, useState } from 'react';
import { Clock, Users } from 'lucide-react';
import './RestaurantFloorPlan.css';

export const DEFAULT_FLOORPLAN_COORDS = {
  T1: { pos_x: 18, pos_y: 10.5 },
  T2: { pos_x: 48, pos_y: 10.5 },
  T3: { pos_x: 78, pos_y: 10.5 },
  T4: { pos_x: 69, pos_y: 10.5 },
  T5: { pos_x: 88, pos_y: 10.5 },
  M1: { pos_x: 16, pos_y: 30 },
  M2: { pos_x: 16, pos_y: 41 },
  M3: { pos_x: 16, pos_y: 52 },
  M4: { pos_x: 16, pos_y: 63 },
  M5: { pos_x: 16, pos_y: 74 },
  M6: { pos_x: 46, pos_y: 37 },
  M7: { pos_x: 46, pos_y: 66 },
  B1: { pos_x: 63.5, pos_y: 27 },
  B2: { pos_x: 63.5, pos_y: 36.5 },
  B3: { pos_x: 63.5, pos_y: 46 },
};

function getFallbackCoords(table, idx) {
  const preset = DEFAULT_FLOORPLAN_COORDS[table.code];
  if (preset) return preset;
  if (table.zone === 'terrace') {
    const slots = [12, 31, 50, 69, 88];
    return { pos_x: slots[idx % slots.length], pos_y: 10.5 };
  }
  if (table.zone === 'bar') return { pos_x: 63.5, pos_y: 27 + ((idx % 4) * 9.5) };
  return { pos_x: idx % 2 === 0 ? 16 : 46, pos_y: 30 + ((Math.floor(idx / 2) % 5) * 11) };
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
    const x = Math.max(5, Math.min(95, Number(rawX.toFixed(2))));
    const y = Math.max(5, Math.min(95, Number(rawY.toFixed(2))));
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
    <div className="rfp-wrapper">
      <div
        ref={containerRef}
        onPointerMove={handlePointerMove}
        className="rfp-canvas"
        style={{
          minHeight: `${minHeight}px`,
          touchAction: editable ? 'none' : 'auto',
        }}
      >
        {/* Terraza Exterior */}
        <div className="rfp-terrace">
          <span className="rfp-terrace-label">🌿 Terraza Exterior</span>
        </div>

        {/* Muro fachada + Entrada Principal */}
        <div className="rfp-facade-wall" />
        <div className="rfp-entrance">🚪 Entrada Principal</div>

        {/* Sala Interior (Izquierda) */}
        <div className="rfp-sala">
          <span
            className="rfp-zone-tag"
            style={{ position: 'absolute', left: '50%', top: '6px', transform: 'translateX(-50%)', whiteSpace: 'nowrap' }}
          >
            🪑 Sala Interior
          </span>
        </div>

        {/* La Barra (Derecha superior) */}
        <div className="rfp-bar">
          <span className="rfp-zone-tag" style={{ color: '#92400e' }}>🍶 Barra</span>
          <div className="rfp-bar-counter" />
          <span className="rfp-bar-staff-label">Zona Camarero</span>
        </div>

        {/* La Cocina + Ventana / Pase (Derecha inferior) */}
        <div className="rfp-kitchen">
          <span className="rfp-zone-tag" style={{ color: '#334155', alignSelf: 'flex-end' }}>🔥 Cocina</span>
          <div className="rfp-pass-window">← Ventana / Pase</div>
        </div>

        {/* Pared del Fondo */}
        <div className="rfp-back-room rfp-wc-women">🚺 Baño Señoras</div>
        <div className="rfp-back-room rfp-storage">📦 Almacén Privado</div>
        <div className="rfp-back-room rfp-wc-men">🚹 Baño Hombres</div>

        {/* Mesas 2.5D */}
        {tables.map((t, idx) => {
          const fallback = getFallbackCoords(t, idx);
          const baseX = t.pos_x != null ? Number(t.pos_x) : fallback.pos_x;
          const baseY = t.pos_y != null ? Number(t.pos_y) : fallback.pos_y;
          const isDragging = draggingId === t.id;
          const x = isDragging && dragPos ? dragPos.x : baseX;
          const y = isDragging && dragPos ? dragPos.y : baseY;

          const meta = getTableMeta ? getTableMeta(t) : null;
          const isOccupied = Boolean(meta?.isOccupied);
          const isInactive = t.is_active === false;
          const isSelected = activeTableCode && activeTableCode === t.code;
          const isBar = t.zone === 'bar';
          const isFourSeats = Number(t.seats || 2) >= 4;
          const widthPx = isBar ? 68 : isFourSeats ? 102 : 82;

          return (
            <button
              key={t.id}
              type="button"
              onPointerDown={(e) => handlePointerDown(e, t, baseX, baseY)}
              onPointerUp={() => handlePointerUp(t)}
              onClick={() => {
                if (!editable && onSelectTable) onSelectTable(t);
              }}
              className={[
                'rfp-table-node',
                isInactive ? 'is-inactive' : isOccupied ? 'is-occupied' : 'is-free',
                isBar ? 'is-bar' : '',
                isSelected ? 'is-selected' : '',
                isDragging ? 'is-dragging' : '',
              ].join(' ')}
              style={{
                left: `${x}%`,
                top: `${y}%`,
                width: `${widthPx}px`,
                cursor: editable ? 'grab' : 'pointer',
                zIndex: isDragging ? 30 : isOccupied ? 15 : 10,
              }}
              title={`${t.code} · ${t.label} (${t.seats} pl.)`}
            >
              {!isBar && (
                <div className="rfp-chairs-row" style={{ marginBottom: '2px' }}>
                  <span className="rfp-chair" />
                  {isFourSeats && <span className="rfp-chair" />}
                </div>
              )}

              <div className="rfp-table-surface">
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontWeight: 900, fontSize: '0.78rem', lineHeight: 1.1 }}>
                  <span>{t.code}</span>
                  <span style={{ fontSize: '0.66rem', fontWeight: 700, color: '#64748b' }}>
                    {t.seats}p
                  </span>
                </div>

                {isInactive ? (
                  <div style={{ fontSize: '0.64rem', fontWeight: 800, color: '#64748b', lineHeight: 1.1 }}>
                    Inactiva
                  </div>
                ) : isOccupied ? (
                  <>
                    <div style={{ fontSize: '0.75rem', fontWeight: 900, color: '#b45309', lineHeight: 1.1 }}>
                      {Number(meta.total || 0).toFixed(2).replace('.', ',')} €
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.63rem', fontWeight: 700, color: '#475569' }}>
                      <Users size={10} /> {meta.guests || 1}
                      {meta.elapsedLabel ? ` · ⏱ ${meta.elapsedLabel}` : ''}
                    </div>
                  </>
                ) : (
                  <div style={{ fontSize: '0.66rem', fontWeight: 800, color: '#15803d', lineHeight: 1.1 }}>
                    Libre
                  </div>
                )}
              </div>

              {!isBar && (
                <div className="rfp-chairs-row" style={{ marginTop: '2px' }}>
                  <span className="rfp-chair" />
                  {isFourSeats && <span className="rfp-chair" />}
                </div>
              )}

              {meta?.nextReservationLabel && (
                <div
                  style={{
                    position: 'absolute',
                    top: '-10px',
                    right: '-8px',
                    background: '#fef3c7',
                    color: '#92400e',
                    border: '1px solid #f59e0b',
                    borderRadius: '999px',
                    padding: '1px 6px',
                    fontSize: '0.6rem',
                    fontWeight: 800,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '2px',
                    whiteSpace: 'nowrap',
                    boxShadow: '0 2px 4px rgba(0,0,0,0.12)',
                  }}
                >
                  <Clock size={9} /> {meta.nextReservationLabel}
                </div>
              )}
            </button>
          );
        })}
      </div>

      <div className="rfp-legend">
        <div className="rfp-legend-items">
          <span><span className="rfp-legend-dot" style={{ background: '#16a34a' }} />Libre</span>
          <span><span className="rfp-legend-dot" style={{ background: '#d97706' }} />Ocupada</span>
          <span><span className="rfp-legend-dot" style={{ background: '#f59e0b' }} />Reserva próxima</span>
        </div>
        <span>Barra Rápida disponible en cabecera</span>
      </div>
    </div>
  );
}
