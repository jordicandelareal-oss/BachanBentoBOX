import React from 'react';
import { ALLERGENS, ALLERGEN_MAP, normalizeAllergenList } from '../../lib/allergens';
import { useLanguage } from '../../i18n/LanguageContext';
import './Allergens.css';

/**
 * Iconografía SVG vectorial limpia para los 14 alérgenos oficiales (UE 1169/2011).
 * 100% inline SVG (compatible con exportación PNG en Flyers/html-to-image).
 */
export function AllergenIcon({ id, size = 14, className = '' }) {
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.9,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    className: `allergen-svg-icon ${className}`.trim(),
    'aria-hidden': true,
  };

  switch (id) {
    case 'gluten': // Espiga de trigo
      return (
        <svg {...common}>
          <path d="M12 21V5" />
          <path d="M12 5c-2.5 0-4-1.5-4-3 2.5 0 4 1.5 4 3Z" />
          <path d="M12 5c2.5 0 4-1.5 4-3-2.5 0-4 1.5-4 3Z" />
          <path d="M12 10c-3 0-4.5-1.5-4.5-3.5 3 0 4.5 1.5 4.5 3.5Z" />
          <path d="M12 10c3 0 4.5-1.5 4.5-3.5-3 0-4.5 1.5-4.5 3.5Z" />
          <path d="M12 15c-3 0-4.5-1.5-4.5-3.5 3 0 4.5 1.5 4.5 3.5Z" />
          <path d="M12 15c3 0 4.5-1.5 4.5-3.5-3 0-4.5 1.5-4.5 3.5Z" />
        </svg>
      );
    case 'crustaceans': // Langostino / gamba estilizada
      return (
        <svg {...common}>
          <path d="M17 7c2.5 2 3 6.5.5 9.5-2 2.4-6 3-9 1.5-2-1-3-3-2.5-5 .5-1.8 2.2-2.5 4-2" />
          <path d="M17 7c-1.5-1.5-4-2-6.5-1.5" />
          <path d="M11 5.5 8 3" />
          <path d="M12.5 5.2 11 2.5" />
          <path d="M12 12l4 3" />
          <path d="M14 10l4 1.5" />
          <circle cx="14.5" cy="7.5" r="0.8" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'eggs': // Huevo
      return (
        <svg {...common}>
          <path d="M12 3C8.5 3 5.5 9.5 5.5 14a6.5 6.5 0 0 0 13 0C18.5 9.5 15.5 3 12 3Z" />
          <path d="M9.5 14.5a2.5 2.5 0 0 0 2.5 2.5" />
        </svg>
      );
    case 'fish': // Pescado
      return (
        <svg {...common}>
          <path d="M19 12c-2.5-4-7-5.5-11.5-4.5L4 12l3.5 4.5C12 17.5 16.5 16 19 12Z" />
          <path d="M19 12l3-3v6l-3-3Z" />
          <circle cx="9" cy="11.5" r="0.9" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'peanuts': // Vaina de cacahuete
      return (
        <svg {...common}>
          <path d="M8.5 4.5a3.5 3.5 0 0 1 6.2 1.8c.2 1.2-.4 2.2-.4 3.2s1.2 1.8 1.5 3.3a4.2 4.2 0 1 1-7.8 2.2c-.3-1.5.5-2.6.5-3.8s-1.2-2-1-3.5a3.5 3.5 0 0 1 1-3.2Z" />
          <path d="M10.5 7.5h1.5" />
          <path d="M11 14.5h2" />
        </svg>
      );
    case 'soy': // Vaina de soja / edamame
      return (
        <svg {...common}>
          <path d="M19 5c-5.5 0-12 4.5-14 13.5 8.5-1.5 14-7.5 14-13.5Z" />
          <circle cx="10.5" cy="14" r="1.4" fill="currentColor" stroke="none" />
          <circle cx="14" cy="10.5" r="1.4" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'milk': // Botella de leche
      return (
        <svg {...common}>
          <path d="M9 3h6" />
          <path d="M10 3v3.5L7.5 10v9a2 2 0 0 0 2 2h5a2 2 0 0 0 2-2v-9L14 6.5V3" />
          <path d="M7.5 13h9" />
        </svg>
      );
    case 'tree_nuts': // Bellota / fruto de cáscara
      return (
        <svg {...common}>
          <path d="M12 4V2.5" />
          <path d="M5.5 10c0-3 2.9-5.5 6.5-5.5s6.5 2.5 6.5 5.5H5.5Z" />
          <path d="M7 10v2.5c0 4 2.2 7.5 5 8.5 2.8-1 5-4.5 5-8.5V10" />
        </svg>
      );
    case 'celery': // Tallo y hojas de apio
      return (
        <svg {...common}>
          <path d="M9 21v-8c0-2-1.5-3.5-3-4.5" />
          <path d="M15 21v-8c0-2 1.5-3.5 3-4.5" />
          <path d="M12 21V9" />
          <path d="M12 9c-1.5-2-1.5-4.5 0-6 1.5 1.5 1.5 4 0 6Z" />
          <path d="M9 12c-2.5-.5-4-2-4-4 2 0 3.5 1.2 4 4Z" />
          <path d="M15 12c2.5-.5 4-2 4-4-2 0-3.5 1.2-4 4Z" />
        </svg>
      );
    case 'mustard': // Flor / semillas de mostaza
      return (
        <svg {...common}>
          <path d="M12 21v-8" />
          <circle cx="12" cy="8.5" r="2.2" />
          <circle cx="8" cy="10.5" r="1.8" />
          <circle cx="16" cy="10.5" r="1.8" />
          <circle cx="10" cy="5.5" r="1.5" />
          <circle cx="14" cy="5.5" r="1.5" />
        </svg>
      );
    case 'sesame': // 3 semillas de sésamo
      return (
        <svg {...common}>
          <path d="M12 3.5c-1.8 2-2.2 4.5 0 6.5 2.2-2 1.8-4.5 0-6.5Z" />
          <path d="M6.8 12.5c-1.6 1.8-1.8 4.2.4 6 2-1.8 1.6-4.2-.4-6Z" />
          <path d="M17.2 12.5c-2 1.8-2.4 4.2-.4 6 2.2-1.8 2-4.2.4-6Z" />
        </svg>
      );
    case 'sulphites': // Matraz / molécula SO2
      return (
        <svg {...common}>
          <path d="M9 3h6" />
          <path d="M10 3v5.5L5.5 17a2.5 2.5 0 0 0 2.2 3.7h8.6a2.5 2.5 0 0 0 2.2-3.7L14 8.5V3" />
          <path d="M7.5 15.5h9" />
        </svg>
      );
    case 'lupin': // Flor de altramuz
      return (
        <svg {...common}>
          <path d="M12 21V6" />
          <circle cx="12" cy="5" r="1.5" />
          <circle cx="9.2" cy="8.5" r="1.6" />
          <circle cx="14.8" cy="8.5" r="1.6" />
          <circle cx="8.5" cy="12.5" r="1.8" />
          <circle cx="15.5" cy="12.5" r="1.8" />
          <path d="M9 17.5c1 .5 2 .5 3 0 1 .5 2 .5 3 0" />
        </svg>
      );
    case 'molluscs': // Concha / molusco
      return (
        <svg {...common}>
          <path d="M12 19c5 0 8.5-3.2 8.5-7.5A8.5 8.5 0 0 0 3.5 11.5C3.5 15.8 7 19 12 19Z" />
          <path d="M12 19V4" />
          <path d="M12 19 7 6" />
          <path d="M12 19 17 6" />
          <path d="M9 19.5h6" />
        </svg>
      );
    default:
      return null;
  }
}

/**
 * Tira compacta de badges de alérgenos (para tarjetas de TPV, Elaboraciones, Insumos, Flyers y Carta Pública)
 */
export function AllergenBadges({
  allergens = [],
  size = 'mini', // 'xs' | 'mini' | 'sm' | 'md'
  maxVisible = 6,
  showLabels = false,
  darkTheme = false,
  className = '',
}) {
  const { translateAllergen, isJa } = useLanguage();
  const list = normalizeAllergenList(allergens);
  if (list.length === 0) return null;

  const visible = maxVisible > 0 ? list.slice(0, maxVisible) : list;
  const overflow = list.length - visible.length;
  const overflowNames =
    overflow > 0
      ? list
          .slice(maxVisible)
          .map((id) => translateAllergen(id) || ALLERGEN_MAP[id]?.label || id)
          .join(', ')
      : '';

  const iconSize = size === 'xs' ? 11 : size === 'mini' ? 12 : size === 'sm' ? 14 : 16;

  return (
    <div
      className={`allergen-badges-row size-${size} ${showLabels ? 'with-labels' : ''} ${darkTheme ? 'dark' : ''} ${className}`.trim()}
      aria-label={`${isJa ? 'アレルゲン' : 'Alérgenos'}: ${list.map((id) => translateAllergen(id)).join(', ')}`}
    >
      {visible.map((id) => {
        const meta = ALLERGEN_MAP[id];
        if (!meta) return null;
        const localizedLabel = translateAllergen(id) || meta.label;
        return (
          <span
            key={id}
            className="allergen-badge-chip"
            style={{
              '--al-color': meta.color,
              '--al-bg': meta.bg,
              '--al-border': meta.border,
            }}
            title={isJa ? localizedLabel : `${meta.label}: ${meta.description}`}
          >
            <AllergenIcon id={id} size={iconSize} />
            {showLabels && <span className="allergen-badge-label">{localizedLabel}</span>}
          </span>
        );
      })}
      {overflow > 0 && (
        <span
          className="allergen-badge-overflow"
          title={`${isJa ? 'その他のアレルゲン' : 'También contiene'}: ${overflowNames}`}
        >
          +{overflow}
        </span>
      )}
    </div>
  );
}

/**
 * Leyenda compacta de alérgenos (muestra todos los 14 o solo un subconjunto activo)
 */
export function AllergenLegend({
  allergenIds = null,
  compact = false,
  darkTheme = false,
  title = 'Leyenda de Alérgenos (Regl. UE 1169/2011)',
  className = '',
}) {
  const { translateAllergen, isJa } = useLanguage();
  const ids =
    Array.isArray(allergenIds) && allergenIds.length > 0
      ? normalizeAllergenList(allergenIds)
      : ALLERGENS.map((a) => a.id);

  if (ids.length === 0) return null;

  const displayTitle =
    isJa && title === 'Leyenda de Alérgenos (Regl. UE 1169/2011)'
      ? 'アレルゲン一覧 (EU規則 1169/2011)'
      : title;

  return (
    <div className={`allergen-legend ${compact ? 'compact' : ''} ${darkTheme ? 'dark' : ''} ${className}`.trim()}>
      {displayTitle && <div className="allergen-legend-title">{displayTitle}</div>}
      <div className="allergen-legend-grid">
        {ids.map((id) => {
          const meta = ALLERGEN_MAP[id];
          if (!meta) return null;
          const localizedLabel = translateAllergen(id) || meta.label;
          return (
            <span
              key={id}
              className="allergen-legend-item"
              style={{
                '--al-color': meta.color,
                '--al-bg': meta.bg,
                '--al-border': meta.border,
              }}
              title={isJa ? localizedLabel : meta.description}
            >
              <span className="allergen-legend-dot">
                <AllergenIcon id={id} size={compact ? 11 : 13} />
              </span>
              <span className="allergen-legend-name">{localizedLabel}</span>
            </span>
          );
        })}
      </div>
    </div>
  );
}

export default AllergenBadges;
