import React, { useState, useEffect } from 'react';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
  useSortable
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  X,
  ChevronUp,
  ChevronDown,
  GripVertical,
  ArrowUpDown,
  Check,
  Loader2
} from 'lucide-react';
import './CategoryOrderModal.css';

function SortableCategoryRow({
  item,
  index,
  total,
  labelField,
  onMove,
  disabled
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging
  } = useSortable({ id: item.id, disabled });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 30 : 'auto'
  };

  const label = item?.[labelField] || item?.name || item?.Name || 'Sin nombre';

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`cat-order-item ${isDragging ? 'is-dragging' : ''}`}
    >
      <button
        type="button"
        className="cat-order-drag-handle"
        aria-label={`Arrastrar ${label}`}
        title="Arrastrar para reordenar"
        disabled={disabled}
        {...attributes}
        {...listeners}
      >
        <GripVertical size={18} />
      </button>

      <div className="cat-order-item-info">
        <span className="cat-order-item-name">{label}</span>
        <span className="cat-order-badge">ORDEN: {index + 1}</span>
      </div>

      <div className="cat-order-arrows">
        <button
          type="button"
          className="cat-order-arrow-btn"
          onClick={() => onMove(index, -1)}
          disabled={disabled || index === 0}
          aria-label={`Subir ${label}`}
          title="Mover arriba"
        >
          <ChevronUp size={18} />
        </button>
        <button
          type="button"
          className="cat-order-arrow-btn"
          onClick={() => onMove(index, 1)}
          disabled={disabled || index === total - 1}
          aria-label={`Bajar ${label}`}
          title="Mover abajo"
        >
          <ChevronDown size={18} />
        </button>
      </div>
    </div>
  );
}

export default function CategoryOrderModal({
  isOpen,
  title = 'Ordenar Categorías',
  subtitle = 'Arrastra o usa las flechas para definir el orden en toda la app',
  items = [],
  labelField = 'name',
  onClose,
  onSave
}) {
  const [draft, setDraft] = useState([]);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState(null);

  useEffect(() => {
    if (isOpen) {
      setDraft([...(items || [])]);
      setErrorMsg(null);
      setSaving(false);
    }
  }, [isOpen, items]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, saving, onClose]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 120, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  if (!isOpen) return null;

  const handleMove = (index, direction) => {
    const target = index + direction;
    if (target < 0 || target >= draft.length) return;
    setDraft((prev) => arrayMove(prev, index, target));
  };

  const handleDragEnd = (event) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    setDraft((prev) => {
      const oldIndex = prev.findIndex((c) => c.id === active.id);
      const newIndex = prev.findIndex((c) => c.id === over.id);
      if (oldIndex === -1 || newIndex === -1) return prev;
      return arrayMove(prev, oldIndex, newIndex);
    });
  };

  const handleConfirm = async () => {
    if (saving || draft.length === 0) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await onSave(draft);
      if (res && res.success === false) {
        setErrorMsg(res.error || 'No se pudo guardar el orden.');
        setSaving(false);
        return;
      }
      onClose();
    } catch (err) {
      setErrorMsg(err?.message || 'Error al guardar el orden.');
      setSaving(false);
    }
  };

  return (
    <div
      className="cat-order-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cat-order-modal-title"
      onClick={() => !saving && onClose()}
    >
      <div className="cat-order-modal" onClick={(e) => e.stopPropagation()}>
        <div className="cat-order-header">
          <div className="cat-order-header-left">
            <div className="cat-order-icon">
              <ArrowUpDown size={20} />
            </div>
            <div>
              <h2 id="cat-order-modal-title" className="cat-order-title">{title}</h2>
              <p className="cat-order-subtitle">{subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            className="cat-order-close"
            onClick={() => !saving && onClose()}
            aria-label="Cerrar"
            disabled={saving}
          >
            <X size={20} />
          </button>
        </div>

        <div className="cat-order-body">
          {errorMsg && (
            <div className="cat-order-error" role="alert">
              {errorMsg}
            </div>
          )}

          {draft.length === 0 ? (
            <p className="cat-order-empty">No hay categorías para ordenar.</p>
          ) : (
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragEnd={handleDragEnd}
            >
              <SortableContext
                items={draft.map((c) => c.id)}
                strategy={verticalListSortingStrategy}
              >
                <div className="cat-order-list">
                  {draft.map((item, idx) => (
                    <SortableCategoryRow
                      key={item.id}
                      item={item}
                      index={idx}
                      total={draft.length}
                      labelField={labelField}
                      onMove={handleMove}
                      disabled={saving}
                    />
                  ))}
                </div>
              </SortableContext>
            </DndContext>
          )}
        </div>

        <div className="cat-order-footer">
          <button
            type="button"
            className="cat-order-btn-cancel"
            onClick={onClose}
            disabled={saving}
          >
            Cancelar
          </button>
          <button
            type="button"
            className="cat-order-btn-save"
            onClick={handleConfirm}
            disabled={saving || draft.length === 0}
          >
            {saving ? (
              <>
                <Loader2 size={16} className="animate-spin" />
                Guardando...
              </>
            ) : (
              <>
                <Check size={16} />
                Guardar Orden
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
