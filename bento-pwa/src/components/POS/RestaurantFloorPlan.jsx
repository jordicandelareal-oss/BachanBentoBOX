import React, { useRef, useState } from 'react';
import { Clock, Users } from 'lucide-react';
import { DEFAULT_FLOORPLAN_LAYOUT, normalizeFloorplanLayout } from '../../lib/appSettingsDefaults';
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
  M6: { pos_x: 45, pos_y: 37 },
  M7: { pos_x: 45, pos_y: 66 },
  B1: { pos_x: 61.5, pos_y: 26 },
  B2: { pos_x: 61.5, pos_y: 35.5 },
  B3: { pos_x: 61.5, pos_y: 45 },
};

const ARROW_CHAR = {
  none: '',
  left: '← ',
  right: '→ ',
  up: '↑ ',
  down: '↓ ',
};

function getFallbackCoords(table, idx) {
  const preset = DEFAULT_FLOORPLAN_COORDS[table.code];
  if (preset) return preset;
  if (table.zone === 'terrace') {
    const slots = [12, 31, 50, 69, 88];
    return { pos_x: slots[idx % slots.length], pos_y: 9.5 };
  }
  if (table.zone === 'bar') return { pos_x: 59, pos_y: 28 + ((idx % 4) * 8.5) };
  return { pos_x: idx % 2 === 0 ? 16 : 46, pos_y: 30 + ((Math.floor(idx / 2) % 5) * 11) };
}

export default function RestaurantFloorPlan({
  tables = [],
  layout = DEFAULT_FLOORPLAN_LAYOUT,
  forcedSize = null,
  editable = false,
  onMoveTable = null,
  onLayoutChange = null,
  selectedLabelId = null,
  onSelectLabel = null,
  onSelectTable = null,
  getTableMeta = null,
  activeTableCode = null,
}) {
  const containerRef = useRef(null);
  const cfg = normalizeFloorplanLayout(layout);

  // Dragging state: { kind: 'table' | 'label' | 'divider', id, x, y }
  const [dragState, setDragState] = useState(null);

  const terraceTop = 2;
  const terraceH = cfg.terraceHeightPct;
  const interiorTop = terraceTop + terraceH + 2.5;
  const backH = cfg.backHeightPct;
  const backTop = 98 - backH;
  const interiorH = Math.max(30, backTop - interiorTop - 2);

  const salaLeft = 2;
  const salaW = cfg.salaWidthPct - 2;
  const rightColLeft = cfg.salaWidthPct + 2;
  const rightColW = 98 - rightColLeft;

  const barH = Math.min(cfg.barHeightPct, interiorH - 16);
  const kitchenTop = interiorTop + barH + 2;
  const kitchenH = Math.max(14, interiorH - barH - 2);

  const wcWomenW = cfg.wcWomenWidthPct;
  const storageW = cfg.storageWidthPct;
  const wcMenLeft = 2 + wcWomenW + 1.5 + storageW + 1.5;
  const wcMenW = Math.max(14, 98 - wcMenLeft);

  const getRelativePct = (clientX, clientY) => {
    const rect = containerRef.current.getBoundingClientRect();
    const x = Math.max(3, Math.min(97, Number((((clientX - rect.left) / rect.width) * 100).toFixed(2))));
    const y = Math.max(3, Math.min(97, Number((((clientY - rect.top) / rect.height) * 100).toFixed(2))));
    return { x, y };
  };

  const handlePointerMove = (e) => {
    if (!editable || !dragState || !containerRef.current) return;
    const { x, y } = getRelativePct(e.clientX, e.clientY);
    setDragState((prev) => (prev ? { ...prev, x, y } : null));
  };

  const handlePointerUp = async () => {
    if (!editable || !dragState) return;
    const current = dragState;
    setDragState(null);

    if (current.kind === 'table' && onMoveTable) {
      const tbl = tables.find((t) => t.id === current.id);
      if (tbl) await onMoveTable(tbl, current.x, current.y);
    } else if (current.kind === 'label' && onLayoutChange) {
      const nextLabels = cfg.labels.map((l) =>
        l.id === current.id ? { ...l, x: current.x, y: current.y } : l
      );
      onLayoutChange({ ...cfg, labels: nextLabels });
    } else if (current.kind === 'divider' && onLayoutChange) {
      if (current.id === 'div_terrace') {
        onLayoutChange({ ...cfg, terraceHeightPct: Math.round(Math.max(10, Math.min(28, current.y - 2))) });
      } else if (current.id === 'div_sala') {
        onLayoutChange({ ...cfg, salaWidthPct: Math.round(Math.max(45, Math.min(75, current.x))) });
      } else if (current.id === 'div_bar') {
        onLayoutChange({ ...cfg, barHeightPct: Math.round(Math.max(20, Math.min(48, current.y - interiorTop))) });
      } else if (current.id === 'div_back') {
        onLayoutChange({ ...cfg, backHeightPct: Math.round(Math.max(8, Math.min(22, 98 - current.y))) });
      }
    }
  };

  return (
    <div className="rfp-wrapper">
      <div
        ref={containerRef}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        className="rfp-canvas"
        style={{
          ...(forcedSize
            ? { width: `${forcedSize.width}px`, height: `${forcedSize.height}px` }
            : { maxWidth: `${cfg.canvasWidth}px`, aspectRatio: `${cfg.canvasWidth} / ${cfg.canvasHeight}` }),
          touchAction: editable ? 'none' : 'auto',
        }}
      >
        {/* Terraza Exterior */}
        <div
          className="rfp-terrace"
          style={{ height: `${terraceH}%` }}
        />

        {/* Muro fachada */}
        <div
          className="rfp-facade-wall"
          style={{ top: `${terraceTop + terraceH + 1}%` }}
        />

        {/* Sala Interior (Izquierda) */}
        <div
          className="rfp-sala"
          style={{
            left: `${salaLeft}%`,
            top: `${interiorTop}%`,
            width: `${salaW}%`,
            height: `${interiorH}%`,
          }}
        />

        {/* La Barra (Derecha superior, limpia) */}
        <div
          className="rfp-bar"
          style={{
            left: `${rightColLeft}%`,
            top: `${interiorTop}%`,
            width: `${rightColW}%`,
            height: `${barH}%`,
          }}
        />

        {/* La Cocina (Derecha inferior) */}
        <div
          className="rfp-kitchen"
          style={{
            left: `${rightColLeft}%`,
            top: `${kitchenTop}%`,
            width: `${rightColW}%`,
            height: `${kitchenH}%`,
          }}
        />

        {/* Pared del Fondo */}
        <div
          className="rfp-back-room rfp-wc-women"
          style={{ left: '2%', top: `${backTop}%`, width: `${wcWomenW}%`, height: `${backH}%` }}
        />
        <div
          className="rfp-back-room rfp-storage"
          style={{ left: `${2 + wcWomenW + 1.5}%`, top: `${backTop}%`, width: `${storageW}%`, height: `${backH}%` }}
        />
        <div
          className="rfp-back-room rfp-wc-men"
          style={{ left: `${wcMenLeft}%`, top: `${backTop}%`, width: `${wcMenW}%`, height: `${backH}%` }}
        />

        {/* Divisores arrastrables en modo edición */}
        {editable && onLayoutChange && (
          <>
            <div
              className="rfp-divider-handle"
              title="Arrastra para ajustar altura de Terraza"
              onPointerDown={(e) => {
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                setDragState({ kind: 'divider', id: 'div_terrace', x: 50, y: terraceTop + terraceH + 1 });
              }}
              style={{ left: '35%', top: `${terraceTop + terraceH + 0.5}%`, width: '30%', height: '10px', cursor: 'ns-resize' }}
            />
            <div
              className="rfp-divider-handle"
              title="Arrastra para ajustar ancho Sala / Barra-Cocina"
              onPointerDown={(e) => {
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                setDragState({ kind: 'divider', id: 'div_sala', x: cfg.salaWidthPct, y: 50 });
              }}
              style={{ left: `${cfg.salaWidthPct - 0.5}%`, top: `${interiorTop + 8}%`, width: '10px', height: '30%', cursor: 'ew-resize' }}
            />
            <div
              className="rfp-divider-handle"
              title="Arrastra para ajustar división Barra / Cocina"
              onPointerDown={(e) => {
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                setDragState({ kind: 'divider', id: 'div_bar', x: 80, y: kitchenTop - 1 });
              }}
              style={{ left: `${rightColLeft + 4}%`, top: `${kitchenTop - 1.5}%`, width: `${Math.max(10, rightColW - 8)}%`, height: '10px', cursor: 'ns-resize' }}
            />
            <div
              className="rfp-divider-handle"
              title="Arrastra para ajustar altura de Aseos / Almacén"
              onPointerDown={(e) => {
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                setDragState({ kind: 'divider', id: 'div_back', x: 50, y: backTop });
              }}
              style={{ left: '35%', top: `${backTop - 1.2}%`, width: '30%', height: '10px', cursor: 'ns-resize' }}
            />
          </>
        )}

        {/* Etiquetas arquitectónicas */}
        {cfg.labels.map((lbl) => {
          if (!lbl.visible && !editable) return null;
          const isDragging = dragState?.kind === 'label' && dragState.id === lbl.id;
          const x = isDragging ? dragState.x : lbl.x;
          const y = isDragging ? dragState.y : lbl.y;
          const arrow = ARROW_CHAR[lbl.arrowDirection] || '';
          const displayText = `${arrow}${lbl.text}`;

          return (
            <div
              key={lbl.id}
              onPointerDown={(e) => {
                if (!editable) return;
                e.preventDefault();
                e.stopPropagation();
                e.currentTarget.setPointerCapture(e.pointerId);
                setDragState({ kind: 'label', id: lbl.id, x: lbl.x, y: lbl.y });
                if (onSelectLabel) onSelectLabel(lbl.id);
              }}
              className={[
                'rfp-label-node',
                `is-${lbl.variant || 'zone'}`,
                editable ? 'is-editable' : '',
                editable && selectedLabelId === lbl.id ? 'is-selected-label' : '',
              ].join(' ')}
              style={{
                left: `${x}%`,
                top: `${y}%`,
                opacity: lbl.visible ? 1 : 0.35,
                pointerEvents: editable ? 'auto' : 'none',
              }}
            >
              {displayText}
            </div>
          );
        })}

        {/* Mesas 2.5D */}
        {tables.map((t, idx) => {
          const fallback = getFallbackCoords(t, idx);
          const baseX = t.pos_x != null ? Number(t.pos_x) : fallback.pos_x;
          const baseY = t.pos_y != null ? Number(t.pos_y) : fallback.pos_y;
          const isDragging = dragState?.kind === 'table' && dragState.id === t.id;
          const x = isDragging ? dragState.x : baseX;
          const y = isDragging ? dragState.y : baseY;

          const meta = getTableMeta ? getTableMeta(t) : null;
          const isOccupied = Boolean(meta?.isOccupied);
          const isInactive = t.is_active === false;
          const isSelected = activeTableCode && activeTableCode === t.code;
          const isBar = t.zone === 'bar';
          const isFourSeats = Number(t.seats || 2) >= 4;
          const widthPx = isBar ? 64 : isFourSeats ? 96 : 78;

          return (
            <button
              key={t.id}
              type="button"
              onPointerDown={(e) => {
                if (!editable) return;
                e.preventDefault();
                e.stopPropagation();
                e.currentTarget.setPointerCapture(e.pointerId);
                setDragState({ kind: 'table', id: t.id, x: baseX, y: baseY });
              }}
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
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontWeight: 900, fontSize: '0.76rem', lineHeight: 1.1 }}>
                  <span>{t.code}</span>
                  <span style={{ fontSize: '0.64rem', fontWeight: 700, color: '#64748b' }}>
                    {t.seats}p
                  </span>
                </div>

                {isInactive ? (
                  <div style={{ fontSize: '0.62rem', fontWeight: 800, color: '#64748b', lineHeight: 1.1 }}>
                    Inactiva
                  </div>
                ) : isOccupied ? (
                  <>
                    <div style={{ fontSize: '0.73rem', fontWeight: 900, color: '#b45309', lineHeight: 1.1 }}>
                      {Number(meta.total || 0).toFixed(2).replace('.', ',')} €
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '3px', fontSize: '0.61rem', fontWeight: 700, color: '#475569' }}>
                      <Users size={9} /> {meta.guests || 1}
                      {meta.elapsedLabel ? ` · ⏱ ${meta.elapsedLabel}` : ''}
                    </div>
                  </>
                ) : (
                  <div style={{ fontSize: '0.64rem', fontWeight: 800, color: '#15803d', lineHeight: 1.1 }}>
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
                    fontSize: '0.58rem',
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

      <div className="rfp-legend" style={{ maxWidth: `${cfg.canvasWidth}px` }}>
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
