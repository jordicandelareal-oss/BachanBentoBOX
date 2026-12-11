import React, { useState } from 'react';
import { ShieldAlert, RotateCcw, Plus, Ban, Check, ChevronDown, ChevronUp, Info } from 'lucide-react';
import { ALLERGENS, ALLERGEN_MAP, normalizeAllergenList } from '../../lib/allergens';
import { AllergenIcon } from './AllergenBadges';
import { useLanguage } from '../../i18n/LanguageContext';
import './Allergens.css';

/**
 * Selector táctil de los 14 alérgenos oficiales (UE 1169/2011).
 *
 * Modos:
 *  - mode="ingredient": Selección directa en Insumos (value: string[], onChange(nextList))
 *  - mode="recipe": Herencia automática + overrides manuales (añadir trazas / excluir heredados)
 *      inherited: string[]
 *      added: string[]
 *      removed: string[]
 *      origins: { [allergenId]: string[] }
 *      onChangeOverrides({ added, removed })
 */
export default function AllergenSelector({
  mode = 'ingredient',
  value = [],
  onChange,
  inherited = [],
  added = [],
  removed = [],
  origins = {},
  onChangeOverrides,
  reviewed = true,
  onToggleReviewed,
  defaultExpanded = false,
}) {
  const { translateAllergen, isJa } = useLanguage();
  const [expanded, setExpanded] = useState(defaultExpanded);

  if (mode === 'ingredient') {
    const activeSet = new Set(normalizeAllergenList(value));
    const activeList = Array.from(activeSet);

    const toggleAllergen = (id) => {
      const next = new Set(activeSet);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      onChange?.(normalizeAllergenList(Array.from(next)));
    };

    return (
      <div className="allergen-selector-card">
        <div className="allergen-selector-header">
          <div className="allergen-selector-title-wrap">
            <ShieldAlert size={16} className="allergen-selector-header-icon" />
            <div>
              <div className="allergen-selector-title">
                Alérgenos (UE 1169/2011)
                <span className="allergen-count-pill">
                  {activeList.length === 0 ? 'Sin alérgenos' : `${activeList.length} activos`}
                </span>
              </div>
              <p className="allergen-selector-subtitle">
                Marca los alérgenos presentes según la etiqueta del producto
              </p>
            </div>
          </div>

          {typeof onToggleReviewed === 'function' && (
            <button
              type="button"
              onClick={() => onToggleReviewed(!reviewed)}
              className={`allergen-reviewed-toggle ${reviewed ? 'is-reviewed' : 'is-pending'}`}
              title={reviewed ? 'Etiqueta revisada y validada' : 'Marcar etiqueta como revisada'}
            >
              {reviewed ? <Check size={12} /> : <Info size={12} />}
              <span>{reviewed ? 'Validado' : 'Revisar etiqueta'}</span>
            </button>
          )}
        </div>

        <div className="allergen-grid-14">
          {ALLERGENS.map((al) => {
            const isActive = activeSet.has(al.id);
            return (
              <button
                key={al.id}
                type="button"
                onClick={() => toggleAllergen(al.id)}
                className={`allergen-tile ${isActive ? 'state-active' : 'state-off'}`}
                style={{
                  '--al-color': al.color,
                  '--al-bg': al.bg,
                  '--al-border': al.border,
                }}
                aria-pressed={isActive}
                title={al.description}
              >
                <span className="allergen-tile-icon">
                  <AllergenIcon id={al.id} size={16} />
                </span>
                <span className="allergen-tile-name">{translateAllergen(al.id)}</span>
                {isActive && (
                  <span className="allergen-tile-mark" aria-hidden="true">
                    <Check size={11} />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  // ── MODO RECETA (ELABORACIONES Y BENTOS): HERENCIA + OVERRIDES MANUALES ──
  const inheritedSet = new Set(normalizeAllergenList(inherited));
  const addedSet = new Set(normalizeAllergenList(added));
  const removedSet = new Set(normalizeAllergenList(removed));

  const effectiveList = normalizeAllergenList([
    ...Array.from(inheritedSet).filter((id) => !removedSet.has(id)),
    ...Array.from(addedSet).filter((id) => !removedSet.has(id)),
  ]);

  const hasOverrides = addedSet.size > 0 || removedSet.size > 0;

  const handleRecipeTileClick = (id) => {
    const nextAdded = new Set(addedSet);
    const nextRemoved = new Set(removedSet);

    if (inheritedSet.has(id)) {
      // Heredado: alternar entre activo (normal) y excluido manualmente
      nextAdded.delete(id);
      if (nextRemoved.has(id)) {
        nextRemoved.delete(id);
      } else {
        nextRemoved.add(id);
      }
    } else {
      // No heredado: alternar entre inactivo y añadido manualmente
      nextRemoved.delete(id);
      if (nextAdded.has(id)) {
        nextAdded.delete(id);
      } else {
        nextAdded.add(id);
      }
    }

    onChangeOverrides?.({
      added: normalizeAllergenList(Array.from(nextAdded)),
      removed: normalizeAllergenList(Array.from(nextRemoved)),
    });
  };

  const handleResetAuto = () => {
    onChangeOverrides?.({ added: [], removed: [] });
  };

  // Resumen de trazabilidad: qué componentes aportan cada alérgeno heredado
  const originEntries = Array.from(inheritedSet)
    .map((id) => ({
      id,
      label: translateAllergen(id) || ALLERGEN_MAP[id]?.label || id,
      sources: origins?.[id] || [],
    }))
    .filter((e) => e.sources.length > 0);

  return (
    <div className="allergen-selector-card recipe-mode">
      <div className="allergen-selector-header">
        <button
          type="button"
          className="allergen-selector-collapse-btn"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
        >
          <div className="allergen-selector-title-wrap">
            <ShieldAlert size={16} className="allergen-selector-header-icon" />
            <div style={{ textAlign: 'left' }}>
              <div className="allergen-selector-title">
                Alérgenos de la Elaboración
                <span className="allergen-count-pill">
                  {effectiveList.length === 0 ? 'Sin alérgenos' : `${effectiveList.length} activos`}
                </span>
              </div>
              <p className="allergen-selector-subtitle">
                Heredados automáticamente de insumos y sub-recetas · pulsa para añadir o excluir
              </p>
            </div>
          </div>
          <span className="allergen-collapse-chevron">
            {expanded ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
          </span>
        </button>
      </div>

      {/* Resumen siempre visible de alérgenos efectivos + excluidos */}
      <div className="allergen-summary-pills">
        {effectiveList.length === 0 && removedSet.size === 0 ? (
          <span className="allergen-empty-pill">Sin alérgenos detectados ni añadidos</span>
        ) : (
          <>
            {effectiveList.map((id) => {
              const meta = ALLERGEN_MAP[id];
              const isManualAdded = !inheritedSet.has(id) && addedSet.has(id);
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => handleRecipeTileClick(id)}
                  className={`allergen-summary-chip ${isManualAdded ? 'is-manual' : 'is-auto'}`}
                  style={{
                    '--al-color': meta.color,
                    '--al-bg': meta.bg,
                    '--al-border': meta.border,
                  }}
                  title={
                    isManualAdded
                      ? `${meta.label} (añadido manualmente) — clic para quitar`
                      : `${meta.label} (heredado de: ${(origins?.[id] || []).join(', ') || 'receta'}) — clic para excluir`
                  }
                >
                  <AllergenIcon id={id} size={13} />
                  <span>{meta.label}</span>
                  <span className="allergen-origin-tag">
                    {isManualAdded ? '+MANUAL' : 'AUTO'}
                  </span>
                </button>
              );
            })}

            {Array.from(removedSet)
              .filter((id) => inheritedSet.has(id))
              .map((id) => {
                const meta = ALLERGEN_MAP[id];
                return (
                  <button
                    key={`rem-${id}`}
                    type="button"
                    onClick={() => handleRecipeTileClick(id)}
                    className="allergen-summary-chip is-excluded"
                    title={`${meta.label} excluido manualmente — clic para restaurar`}
                  >
                    <AllergenIcon id={id} size={13} />
                    <span style={{ textDecoration: 'line-through' }}>{meta.label}</span>
                    <span className="allergen-origin-tag">EXCLUIDO</span>
                  </button>
                );
              })}
          </>
        )}

        {hasOverrides && (
          <button
            type="button"
            className="allergen-reset-btn"
            onClick={handleResetAuto}
            title="Eliminar ajustes manuales y volver al cálculo automático"
          >
            <RotateCcw size={12} />
            <span>Restablecer auto</span>
          </button>
        )}
      </div>

      {/* Cuadrícula completa de 14 alérgenos (desplegable para añadir/excluir) */}
      {expanded && (
        <div className="allergen-expanded-panel">
          <div className="allergen-grid-14">
            {ALLERGENS.map((al) => {
              const isInherited = inheritedSet.has(al.id);
              const isExcluded = isInherited && removedSet.has(al.id);
              const isManualAdd = !isInherited && addedSet.has(al.id);
              const isActiveAuto = isInherited && !isExcluded;

              let stateClass = 'state-off';
              let statusLabel = '';
              if (isActiveAuto) {
                stateClass = 'state-inherited';
                statusLabel = 'Heredado';
              } else if (isManualAdd) {
                stateClass = 'state-manual-add';
                statusLabel = 'Manual +';
              } else if (isExcluded) {
                stateClass = 'state-excluded';
                statusLabel = 'Excluido';
              }

              return (
                <button
                  key={al.id}
                  type="button"
                  onClick={() => handleRecipeTileClick(al.id)}
                  className={`allergen-tile ${stateClass}`}
                  style={{
                    '--al-color': al.color,
                    '--al-bg': al.bg,
                    '--al-border': al.border,
                  }}
                  title={
                    isActiveAuto
                      ? `${al.label}: heredado (${(origins?.[al.id] || []).join(', ')}). Pulsa para excluir.`
                      : isExcluded
                      ? `${al.label}: excluido manualmente. Pulsa para restaurar.`
                      : isManualAdd
                      ? `${al.label}: añadido manualmente. Pulsa para quitar.`
                      : `Pulsa para añadir ${al.label} manualmente (ej. trazas)`
                  }
                >
                  <span className="allergen-tile-icon">
                    <AllergenIcon id={al.id} size={16} />
                  </span>
                  <span className="allergen-tile-text">
                    <span className="allergen-tile-name">{al.label}</span>
                    {statusLabel && <span className="allergen-tile-status">{statusLabel}</span>}
                  </span>
                  <span className="allergen-tile-mark" aria-hidden="true">
                    {isActiveAuto && <Check size={11} />}
                    {isManualAdd && <Plus size={11} />}
                    {isExcluded && <Ban size={11} />}
                  </span>
                </button>
              );
            })}
          </div>

          {originEntries.length > 0 && (
            <div className="allergen-traceability">
              <Info size={13} className="shrink-0 mt-0.5" />
              <div>
                <strong>Origen automático: </strong>
                {originEntries.map((e, i) => (
                  <span key={e.id}>
                    {i > 0 ? ' · ' : ''}
                    <strong>{e.label}</strong> ({e.sources.join(', ')})
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
