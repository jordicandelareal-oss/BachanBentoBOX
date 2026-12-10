import React, { useEffect, useState, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  TrendingUp,
  AlertTriangle,
  ChefHat,
  CookingPot,
  Loader2,
  Store,
  CheckCircle2,
} from 'lucide-react';
import { supabase } from '../../lib/supabaseClient';
import { useAppSettings } from '../../hooks/useAppSettings';
import {
  computePriceVariation,
  computeIngredientRecipeImpact,
} from '../../utils/inventoryAnalytics';

const fmtEur = (n) => `${Number(n || 0).toFixed(2).replace('.', ',')} €`;
const fmtPct = (n) => `${Number(n || 0).toFixed(1).replace('.', ',')} %`;

/**
 * Modal de Impacto en Carta y Escandallos para un insumo con subida de precio.
 * Recorre recursivamente recipe_ingredients y lista todas las Elaboraciones y Bentos/Teishokus afectados.
 */
export default function PriceImpactModal({
  ingredient,
  recipes: propRecipes = null,
  recipeIngredients: propRecipeIngredients = null,
  menuItems: propMenuItems = null,
  onClose,
}) {
  const { costingConfig } = useAppSettings();
  const targetMarginPct = Number(costingConfig?.targetMarginPct ?? 70);

  const [loading, setLoading] = useState(!propRecipes || !propRecipeIngredients);
  const [recipes, setRecipes] = useState(propRecipes || []);
  const [recipeIngredients, setRecipeIngredients] = useState(propRecipeIngredients || []);
  const [menuItems, setMenuItems] = useState(propMenuItems || []);

  useEffect(() => {
    if (!ingredient?.id) return;
    if (propRecipes && propRecipeIngredients) {
      setRecipes(propRecipes);
      setRecipeIngredients(propRecipeIngredients);
      setMenuItems(propMenuItems || []);
      setLoading(false);
      return;
    }

    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        const [recRes, riRes, miRes] = await Promise.all([
          supabase
            .from('recipes')
            .select(
              'id, name, recipe_type, cost_per_portion, portions, net_yield, yield_scenario, serving_weight_g, sale_price, is_published, unit:units!Unid_Id(name)'
            ),
          supabase
            .from('recipe_ingredients')
            .select('recipe_id, ingredient_id, child_recipe_id, quantity'),
          supabase
            .from('menu_items')
            .select('id, recipe_id, price, quantity_multiplier'),
        ]);
        if (cancelled) return;
        setRecipes(
          (recRes.data || []).map((r) => ({
            ...r,
            unit_name: r.unit?.name || 'ud',
            cost_per_portion: Number(r.cost_per_portion || 0),
          }))
        );
        setRecipeIngredients(riRes.data || []);
        setMenuItems(miRes.data || []);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [ingredient?.id, propRecipes, propRecipeIngredients, propMenuItems]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose?.();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const variation = useMemo(
    () => computePriceVariation(ingredient),
    [ingredient]
  );

  const impactedRecipes = useMemo(
    () =>
      computeIngredientRecipeImpact({
        ingredient,
        recipes,
        recipeIngredients,
        menuItems,
        targetMarginPct,
      }),
    [ingredient, recipes, recipeIngredients, menuItems, targetMarginPct]
  );

  if (!ingredient) return null;

  const belowMarginCount = impactedRecipes.filter((r) => r.belowTargetMargin).length;
  const unitSuffix = ingredient.calculation_type === 'unidad' ? '/ud' : '/kg';
  const changedDateLabel = variation.changedAt
    ? new Date(variation.changedAt).toLocaleDateString('es-ES', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      })
    : '';

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Impacto de subida en ${ingredient.name}`}
      onClick={(e) => {
        e.stopPropagation();
        onClose?.();
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 10200,
        background: 'rgba(8, 12, 22, 0.74)',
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
          maxWidth: '680px',
          maxHeight: '88dvh',
          background: '#ffffff',
          borderRadius: '22px',
          boxShadow: '0 25px 60px rgba(0, 0, 0, 0.4)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        {/* Cabecera */}
        <header
          style={{
            background: '#0f172a',
            color: '#fff',
            padding: '18px 20px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
            <span
              style={{
                width: '38px',
                height: '38px',
                borderRadius: '12px',
                background: 'rgba(239, 68, 68, 0.2)',
                color: '#fca5a5',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <TrendingUp size={20} />
            </span>
            <div style={{ minWidth: 0 }}>
              <h3 style={{ margin: 0, fontSize: '1.02rem', fontWeight: 900, color: '#f5e6c8' }}>
                Impacto en Escandallos y Carta
              </h3>
              <p
                style={{
                  margin: '2px 0 0',
                  fontSize: '0.78rem',
                  color: '#cbd5e1',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {ingredient.name}
                {changedDateLabel ? ` · Cambio detectado el ${changedDateLabel}` : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            style={{
              background: 'rgba(255,255,255,0.1)',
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

        {/* Resumen de variación */}
        <div
          style={{
            padding: '14px 20px',
            background: '#f8fafc',
            borderBottom: '1px solid #e2e8f0',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#64748b' }}>
              Coste neto anterior:{' '}
              <strong style={{ color: '#334155', textDecoration: 'line-through' }}>
                {variation.previous !== null ? `${fmtEur(variation.previous)}${unitSuffix}` : '—'}
              </strong>
            </span>
            <span style={{ color: '#94a3b8' }}>→</span>
            <span style={{ fontSize: '0.84rem', fontWeight: 800, color: '#0f172a' }}>
              Actual: {fmtEur(variation.current)}{unitSuffix}
            </span>
            {variation.hasHistory && variation.pct !== null && (
              <span
                style={{
                  padding: '3px 9px',
                  borderRadius: '999px',
                  fontSize: '0.76rem',
                  fontWeight: 900,
                  background: variation.pct > 0 ? '#fee2e2' : '#dcfce7',
                  color: variation.pct > 0 ? '#b91c1c' : '#15803d',
                  border: `1px solid ${variation.pct > 0 ? '#fca5a5' : '#86efac'}`,
                }}
              >
                {variation.pct > 0 ? `▲ +${fmtPct(variation.pct)}` : `▼ ${fmtPct(variation.pct)}`}
              </span>
            )}
          </div>

          <div style={{ fontSize: '0.76rem', fontWeight: 700, color: '#475569' }}>
            Margen objetivo: <strong>{targetMarginPct}%</strong>
          </div>
        </div>

        {/* Lista de recetas afectadas */}
        <div style={{ padding: '16px 20px', overflowY: 'auto', flex: 1 }}>
          {loading ? (
            <div style={{ padding: '36px 0', textAlign: 'center', color: '#64748b' }}>
              <Loader2 size={26} className="animate-spin" style={{ margin: '0 auto 10px' }} />
              <div style={{ fontSize: '0.84rem', fontWeight: 700 }}>Calculando impacto recursivo en escandallos...</div>
            </div>
          ) : impactedRecipes.length === 0 ? (
            <div
              style={{
                padding: '32px 16px',
                textAlign: 'center',
                background: '#f8fafc',
                borderRadius: '16px',
                border: '1px dashed #cbd5e1',
              }}
            >
              <CheckCircle2 size={32} color="#10b981" style={{ margin: '0 auto 8px' }} />
              <div style={{ fontWeight: 800, color: '#0f172a', fontSize: '0.92rem' }}>
                Sin impacto en recetas activas
              </div>
              <p style={{ margin: '4px 0 0', color: '#64748b', fontSize: '0.8rem' }}>
                Este insumo no está vinculado actualmente a ninguna elaboración ni Bento/Teishoku.
              </p>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {belowMarginCount > 0 && (
                <div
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
                    fontWeight: 800,
                  }}
                >
                  <AlertTriangle size={16} style={{ flexShrink: 0 }} />
                  <span>
                    {belowMarginCount}{' '}
                    {belowMarginCount === 1
                      ? 'plato queda por debajo'
                      : 'platos quedan por debajo'}{' '}
                    del margen objetivo ({targetMarginPct}%). Revisa su PVP.
                  </span>
                </div>
              )}

              {impactedRecipes.map((rec) => {
                const isBento = rec.recipeType === 'bento';
                return (
                  <div
                    key={rec.recipeId}
                    style={{
                      padding: '12px 14px',
                      borderRadius: '14px',
                      border: `1px solid ${rec.belowTargetMargin ? '#fca5a5' : '#e2e8f0'}`,
                      background: rec.belowTargetMargin ? '#fff5f5' : '#ffffff',
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '10px',
                    }}
                  >
                    <div style={{ minWidth: '180px', flex: '1 1 220px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        {isBento ? (
                          <ChefHat size={15} color="#0284c7" />
                        ) : (
                          <CookingPot size={15} color="#475569" />
                        )}
                        <strong style={{ fontSize: '0.9rem', color: '#0f172a' }}>{rec.name}</strong>
                        {rec.isPublished && (
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '3px',
                              fontSize: '0.68rem',
                              fontWeight: 800,
                              padding: '2px 7px',
                              borderRadius: '999px',
                              background: '#e0f2fe',
                              color: '#0369a1',
                            }}
                          >
                            <Store size={10} /> TPV
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: '0.73rem', color: '#64748b', marginTop: '3px' }}>
                        {rec.isDirect ? 'Uso directo' : `Vía sub-receta: ${rec.viaSubrecipes.join(', ')}`}
                        {rec.isDirect && rec.viaSubrecipes.length > 0
                          ? ` + vía ${rec.viaSubrecipes.join(', ')}`
                          : ''}
                        {' · '}Base: {rec.unitLabel}
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap' }}>
                      <div style={{ textAlign: 'right' }}>
                        <div style={{ fontSize: '0.68rem', fontWeight: 800, color: '#64748b', textTransform: 'uppercase' }}>
                          Coste {rec.unitLabel}
                        </div>
                        <div style={{ fontSize: '0.84rem', fontWeight: 800, color: '#0f172a' }}>
                          <span style={{ color: '#94a3b8', fontWeight: 600, marginRight: '5px' }}>
                            {fmtEur(rec.previousCost)}
                          </span>
                          → {fmtEur(rec.currentCost)}
                          {Math.abs(rec.deltaCostEur) >= 0.005 && (
                            <span
                              style={{
                                marginLeft: '5px',
                                fontSize: '0.74rem',
                                color: rec.deltaCostEur > 0 ? '#dc2626' : '#16a34a',
                              }}
                            >
                              ({rec.deltaCostEur > 0 ? '+' : ''}
                              {fmtEur(rec.deltaCostEur)})
                            </span>
                          )}
                        </div>
                      </div>

                      <div style={{ textAlign: 'right', minWidth: '105px' }}>
                        <div style={{ fontSize: '0.68rem', fontWeight: 800, color: '#64748b', textTransform: 'uppercase' }}>
                          {rec.pvp > 0 ? `PVP ${fmtEur(rec.pvp)}` : 'Sin PVP'}
                        </div>
                        {rec.currentMarginPct !== null ? (
                          <div
                            style={{
                              fontSize: '0.86rem',
                              fontWeight: 900,
                              color: rec.belowTargetMargin ? '#dc2626' : '#15803d',
                            }}
                          >
                            Margen {fmtPct(rec.currentMarginPct)}
                          </div>
                        ) : (
                          <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#94a3b8' }}>
                            Sub-receta
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <footer
          style={{
            padding: '12px 20px',
            borderTop: '1px solid #e2e8f0',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            background: '#ffffff',
          }}
        >
          <span style={{ fontSize: '0.76rem', color: '#64748b', fontWeight: 600 }}>
            {impactedRecipes.length}{' '}
            {impactedRecipes.length === 1 ? 'ficha afectada' : 'fichas afectadas'}
          </span>
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: '9px 18px',
              borderRadius: '11px',
              border: 'none',
              background: '#0f172a',
              color: '#f5e6c8',
              fontWeight: 800,
              fontSize: '0.84rem',
              cursor: 'pointer',
            }}
          >
            Cerrar
          </button>
        </footer>
      </div>
    </div>,
    document.body
  );
}
