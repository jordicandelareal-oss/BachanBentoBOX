/**
 * Utilidades puras de analítica avanzada de inventario para BaChan:
 * - Ubicaciones predefinidas de almacén
 * - Detección de insumos incompletos y variación/subida de precios
 * - Impacto recursivo de una subida de insumo en Elaboraciones y Bentos/Teishokus
 * - Clasificación ABC (Pareto 80/15/5) con modo híbrido inteligente (ventas TPV o pre-apertura)
 * - Sugerencia de pedido a proveedores por rotación real de ventas
 */
import {
  computeMenuDailyAverages,
  explodeMrpForecast,
  getEffectivePackSize,
} from '../lib/mrpEngine';
import { computeRecipeSaleCost } from '../lib/cookingMeta';

export const STORAGE_LOCATIONS = [
  'Cámara Frío',
  'Congelador',
  'Secos',
  'Despensa Asiática',
  'Barra',
];

/**
 * Convierte una cantidad en unidad de stock/receta (g/ml o ud) a la unidad de coste net_cost_per_unit (€/kg o €/ud).
 */
export function toCostUnitFactor(qty, ingredient) {
  const n = Number(qty || 0);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return ingredient?.calculation_type === 'unidad' ? n : n / 1000;
}

/**
 * Evalúa si un insumo está incompleto para saneamiento de catálogo:
 * sin proveedor asignado, sin formato de compra (> 0) o con precio de compra 0 €.
 */
export function getIncompleteInfo(ingredient) {
  const reasons = [];
  const hasProvider = Boolean(
    ingredient?.provider_id ||
      (ingredient?.provider_name && ingredient.provider_name !== 'null') ||
      (ingredient?.provider && ingredient.provider !== 'null')
  );
  if (!hasProvider) reasons.push('Sin proveedor');
  if (!(Number(ingredient?.purchase_format || 0) > 0)) reasons.push('Sin formato');
  if (!(Number(ingredient?.purchase_price || 0) > 0)) reasons.push('Precio 0 €');
  return {
    isIncomplete: reasons.length > 0,
    reasons,
  };
}

/**
 * Calcula la variación porcentual reciente de precio respecto a previous_net_cost_per_unit
 * (o previous_purchase_price como respaldo).
 */
export function computePriceVariation(ingredient) {
  const currNet = Number(ingredient?.net_cost_per_unit || 0);
  const prevNet = Number(ingredient?.previous_net_cost_per_unit || 0);
  const currPurchase = Number(ingredient?.purchase_price || 0);
  const prevPurchase = Number(ingredient?.previous_purchase_price || 0);

  let current = 0;
  let previous = 0;
  let basis = 'net';

  if (prevNet > 0 && currNet > 0) {
    current = currNet;
    previous = prevNet;
    basis = 'net';
  } else if (prevPurchase > 0 && currPurchase > 0) {
    current = currPurchase;
    previous = prevPurchase;
    basis = 'purchase';
  } else {
    return {
      hasHistory: false,
      pct: null,
      current: currNet || currPurchase,
      previous: null,
      delta: 0,
      basis: null,
      changedAt: ingredient?.price_changed_at || null,
    };
  }

  const delta = current - previous;
  const pct = Math.round((delta / previous) * 1000) / 10; // 1 decimal
  return {
    hasHistory: true,
    pct,
    current,
    previous,
    delta,
    basis,
    changedAt: ingredient?.price_changed_at || null,
  };
}

export function isPriceSurge(ingredient, thresholdPct = 5) {
  const v = computePriceVariation(ingredient);
  return v.hasHistory && v.pct !== null && v.pct > Number(thresholdPct ?? 5);
}

/**
 * Recorre recursivamente recipe_ingredients para encontrar todas las Elaboraciones
 * y Bentos/Teishokus afectados por un insumo (directamente o vía sub-receta),
 * calculando coste anterior vs. actual y margen % resultante.
 */
export function computeIngredientRecipeImpact({
  ingredient,
  recipes = [],
  recipeIngredients = [],
  menuItems = [],
  targetMarginPct = 70,
}) {
  if (!ingredient?.id) return [];

  const recipesById = new Map(recipes.map((r) => [r.id, r]));
  const riByRecipeId = new Map();
  for (const ri of recipeIngredients) {
    if (!ri?.recipe_id) continue;
    const arr = riByRecipeId.get(ri.recipe_id) || [];
    arr.push(ri);
    riByRecipeId.set(ri.recipe_id, arr);
  }

  const menuPriceByRecipeId = new Map();
  for (const mi of menuItems) {
    if (mi?.recipe_id && Number(mi.quantity_multiplier || 1) === 1 && Number(mi.price || 0) > 0) {
      menuPriceByRecipeId.set(mi.recipe_id, Number(mi.price));
    }
  }

  const currNet = Number(ingredient.net_cost_per_unit ?? ingredient.cost_per_unit ?? 0);
  const prevNetRaw = Number(ingredient.previous_net_cost_per_unit || 0);
  const prevPurchase = Number(ingredient.previous_purchase_price || 0);
  const currPurchase = Number(ingredient.purchase_price || 0);
  // Si no hay previous_net_cost_per_unit, escalar por ratio de purchase_price
  const prevNet =
    prevNetRaw > 0
      ? prevNetRaw
      : prevPurchase > 0 && currPurchase > 0 && currNet > 0
        ? currNet * (prevPurchase / currPurchase)
        : currNet;

  const deltaPerCostUnit = currNet - prevNet; // €/kg o €/ud

  // Calcula cuánto insumo (en unidad de receta: g o ud) consume 1 lote completo de `recipeId`
  const memoBatchUsage = new Map();
  const getBatchUsage = (recipeId, visited = new Set()) => {
    if (memoBatchUsage.has(recipeId)) return memoBatchUsage.get(recipeId);
    if (visited.has(recipeId)) return { qty: 0, direct: false, via: new Set() };

    const nextVisited = new Set(visited);
    nextVisited.add(recipeId);

    const lines = riByRecipeId.get(recipeId) || [];
    let totalQty = 0;
    let direct = false;
    const via = new Set();

    for (const ri of lines) {
      const lineQty = Number(ri.quantity || 0);
      if (lineQty <= 0) continue;

      if (ri.ingredient_id === ingredient.id) {
        totalQty += lineQty;
        direct = true;
      } else if (ri.child_recipe_id && !nextVisited.has(ri.child_recipe_id)) {
        const child = recipesById.get(ri.child_recipe_id);
        if (!child) continue;
        const childUsage = getBatchUsage(child.id, nextVisited);
        if (childUsage.qty > 0) {
          let ratio = 0;
          if (child.yield_scenario === 'weight') {
            const childNet = Number(child.net_yield || 0);
            ratio = childNet > 0 ? lineQty / childNet : 0;
          } else {
            const childPortions = Number(child.portions || 1);
            ratio = childPortions > 0 ? lineQty / childPortions : 0;
          }
          if (ratio > 0) {
            totalQty += childUsage.qty * ratio;
            via.add(child.name);
            childUsage.via.forEach((v) => via.add(v));
          }
        }
      }
    }

    const res = { qty: totalQty, direct, via };
    memoBatchUsage.set(recipeId, res);
    return res;
  };

  const results = [];
  for (const rec of recipes) {
    const usage = getBatchUsage(rec.id);
    if (usage.qty <= 0) continue;

    const isWeight = rec.yield_scenario === 'weight';
    const isBento = rec.recipe_type === 'bento';
    const servingW = Number(rec.serving_weight_g || 0);
    const netYield = Number(rec.net_yield || 0);
    const portions = Math.max(1, Number(rec.portions || 1));

    // Unidad de presentación: para venta/bento o peso con ración -> coste por ración; si es sub-receta peso pura -> coste por kg
    const useSaleUnit = isBento || rec.is_published || (isWeight && servingW > 0);
    let unitBatchFactor = 1;
    let unitLabel = 'ración';

    if (useSaleUnit) {
      if (isWeight) {
        unitBatchFactor = servingW > 0 && netYield > 0 ? servingW / netYield : 1;
        unitLabel = servingW > 0 ? `ración (${Math.round(servingW)}g)` : 'ración';
      } else {
        unitBatchFactor = 1 / portions;
        unitLabel = 'ración';
      }
    } else if (isWeight) {
      // Coste por kg (1000g)
      unitBatchFactor = netYield > 0 ? 1000 / netYield : 1;
      unitLabel = 'kg';
    } else {
      unitBatchFactor = 1 / portions;
      unitLabel = rec.unit_name || 'ud';
    }

    const currentCost = useSaleUnit
      ? computeRecipeSaleCost(rec)
      : Number(rec.cost_per_portion || 0);

    const qtyPerUnit = usage.qty * unitBatchFactor;
    const costUnitsPerRecipeUnit = toCostUnitFactor(qtyPerUnit, ingredient);
    const deltaCostEur = costUnitsPerRecipeUnit * deltaPerCostUnit;
    const previousCost = Math.max(0, currentCost - deltaCostEur);

    const pvp = Number(rec.sale_price || 0) || menuPriceByRecipeId.get(rec.id) || 0;
    const currentMarginPct = pvp > 0 ? ((pvp - currentCost) / pvp) * 100 : null;
    const previousMarginPct = pvp > 0 ? ((pvp - previousCost) / pvp) * 100 : null;

    results.push({
      recipeId: rec.id,
      name: rec.name,
      recipeType: rec.recipe_type || 'elaboracion',
      isPublished: Boolean(rec.is_published),
      isDirect: usage.direct,
      viaSubrecipes: Array.from(usage.via),
      unitLabel,
      qtyPerUnit,
      previousCost,
      currentCost,
      deltaCostEur,
      pvp,
      previousMarginPct,
      currentMarginPct,
      belowTargetMargin: currentMarginPct !== null && currentMarginPct < Number(targetMarginPct ?? 70),
    });
  }

  // Ordenar: primero los que caen bajo margen objetivo, luego por mayor impacto en €
  results.sort((a, b) => {
    if (a.belowTargetMargin !== b.belowTargetMargin) return a.belowTargetMargin ? -1 : 1;
    if (a.isPublished !== b.isPublished) return a.isPublished ? -1 : 1;
    return Math.abs(b.deltaCostEur) - Math.abs(a.deltaCostEur);
  });

  return results;
}

/**
 * Clasificación ABC (Pareto 80 / 15 / 5) con criterio híbrido inteligente:
 * - Si hay ventas reales suficientes en `orders` (últimos `rangeDays`), usa el consumo teórico vendido * net_cost_per_unit.
 * - Si aún no hay historial suficiente (pre-apertura), combina valoración de stock actual + peso económico en escandallos.
 */
export function classifyAbcPareto({
  ingredients = [],
  orders = [],
  menuItems = [],
  recipes = [],
  recipeIngredients = [],
  rangeDays = 30,
}) {
  const validOrders = (orders || []).filter((o) => o?.status !== 'cancelled');
  const { rows: avgRows, ordersInRange } = computeMenuDailyAverages({
    orders: validOrders,
    menuItems,
    rangeDays,
  });

  const forecastByMenuId = {};
  for (const r of avgRows) {
    if (r.avgDaily > 0) forecastByMenuId[r.id] = r.avgDaily;
  }

  const exploded = explodeMrpForecast({
    menuItems,
    forecastByMenuId,
    recipes,
    recipeIngredients,
    ingredients,
    mrpConfig: { defaultMinDays: 1, defaultMaxDays: 1, roundToPurchaseFormat: false },
  });

  const salesImpactById = new Map();
  let totalSalesImpact = 0;
  let activeSalesIngredients = 0;

  for (const prop of exploded) {
    const ing = ingredients.find((i) => i.id === prop.ingredientId);
    if (!ing) continue;
    const netCost = Number(ing.net_cost_per_unit ?? ing.cost_per_unit ?? 0);
    const totalQty = prop.dailyConsumption * rangeDays;
    const impactEur = toCostUnitFactor(totalQty, ing) * netCost;
    if (impactEur > 0) {
      salesImpactById.set(ing.id, impactEur);
      totalSalesImpact += impactEur;
      activeSalesIngredients += 1;
    }
  }

  const useSalesMode = ordersInRange >= 3 && activeSalesIngredients >= 3 && totalSalesImpact > 0;
  const mode = useSalesMode ? 'sales' : 'hybrid_preopen';

  // Fallback pre-apertura: peso económico en escandallos + valoración de stock actual
  const recipeWeightByIngId = new Map();
  if (!useSalesMode) {
    const recipesById = new Map(recipes.map((r) => [r.id, r]));
    const ingById = new Map(ingredients.map((i) => [i.id, i]));
    for (const ri of recipeIngredients) {
      if (!ri?.ingredient_id) continue;
      const ing = ingById.get(ri.ingredient_id);
      if (!ing) continue;
      const rec = recipesById.get(ri.recipe_id);
      const netCost = Number(ing.net_cost_per_unit ?? ing.cost_per_unit ?? 0);
      const lineEur = toCostUnitFactor(ri.quantity, ing) * netCost;
      const weightMult = rec?.is_published ? 3 : 1;
      recipeWeightByIngId.set(
        ri.ingredient_id,
        (recipeWeightByIngId.get(ri.ingredient_id) || 0) + lineEur * weightMult
      );
    }
  }

  const scored = ingredients.map((ing) => {
    const netCost = Number(ing.net_cost_per_unit ?? ing.cost_per_unit ?? 0);
    let score = 0;
    if (useSalesMode) {
      score = salesImpactById.get(ing.id) || 0;
    } else {
      const stockVal = toCostUnitFactor(Math.max(0, Number(ing.stock || 0)), ing) * netCost;
      const recipeVal = recipeWeightByIngId.get(ing.id) || 0;
      // Si un insumo no tiene ni stock ni receta pero tiene precio, darle peso mínimo residual para mantenerlo en C
      score = stockVal + recipeVal;
    }
    return { id: ing.id, score };
  });

  scored.sort((a, b) => b.score - a.score);
  const grandTotal = scored.reduce((s, x) => s + x.score, 0);

  const byId = {};
  const counts = { A: 0, B: 0, C: 0 };
  let cumulative = 0;

  for (const item of scored) {
    const sharePct = grandTotal > 0 ? (item.score / grandTotal) * 100 : 0;
    const prevCumulativePct = grandTotal > 0 ? (cumulative / grandTotal) * 100 : 100;
    cumulative += item.score;
    const cumulativePct = grandTotal > 0 ? (cumulative / grandTotal) * 100 : 100;

    let grade = 'C';
    if (item.score > 0 && grandTotal > 0) {
      if (prevCumulativePct < 80) grade = 'A';
      else if (prevCumulativePct < 95) grade = 'B';
      else grade = 'C';
    }

    counts[grade] += 1;
    byId[item.id] = {
      grade,
      score: Math.round(item.score * 100) / 100,
      sharePct: Math.round(sharePct * 10) / 10,
      cumulativePct: Math.round(cumulativePct * 10) / 10,
    };
  }

  return {
    mode,
    ordersInRange,
    totalImpactEur: Math.round(grandTotal * 100) / 100,
    byId,
    counts,
  };
}

/**
 * Calcula sugerencias de pedido a proveedores según la rotación real de ventas TPV
 * (últimos `lookbackDays` días) para cubrir `coverageDays` días:
 *   Necesidad = Consumo diario medio * Días de cobertura - Stock actual
 * redondeado hacia arriba al formato de compra (purchase_format).
 */
export function computeSalesRotationOrderSuggestions({
  ingredients = [],
  orders = [],
  menuItems = [],
  recipes = [],
  recipeIngredients = [],
  providerId = 'ALL',
  lookbackDays = 14,
  coverageDays = 5,
}) {
  const validOrders = (orders || []).filter((o) => o?.status !== 'cancelled');
  const { rows: avgRows, ordersInRange } = computeMenuDailyAverages({
    orders: validOrders,
    menuItems,
    rangeDays: lookbackDays,
  });

  const forecastByMenuId = {};
  for (const r of avgRows) {
    if (r.avgDaily > 0) forecastByMenuId[r.id] = r.avgDaily;
  }

  const exploded = explodeMrpForecast({
    menuItems,
    forecastByMenuId,
    recipes,
    recipeIngredients,
    ingredients,
    mrpConfig: {
      defaultMinDays: coverageDays,
      defaultMaxDays: coverageDays,
      roundToPurchaseFormat: true,
    },
  });

  const ingById = new Map(ingredients.map((i) => [i.id, i]));
  const suggestions = [];

  for (const prop of exploded) {
    const ing = ingById.get(prop.ingredientId);
    if (!ing) continue;
    if (providerId && providerId !== 'ALL') {
      const ingProv = ing.provider_id || '__unassigned__';
      if (ingProv !== providerId) continue;
    }

    const dailyConsumption = Number(prop.dailyConsumption || 0);
    if (dailyConsumption <= 0) continue;

    const projectedNeed = dailyConsumption * coverageDays;
    const currentStock = Math.max(0, Number(ing.stock || 0));
    const rawDeficit = Math.max(0, projectedNeed - currentStock);
    if (rawDeficit <= 0) continue;

    const isUnit = ing.calculation_type === 'unidad';
    const packSize = getEffectivePackSize(ing);
    const purchasePrice = Number(ing.purchase_price || 0);
    const costPerUnit = Number(ing.cost_per_unit || 0);

    let suggestedOrderQty = 1;
    let orderUnitLabel = isUnit ? 'ud' : 'kg';
    let unitPrice = 0;
    let step = 1;
    let mode = 'direct';
    let effectivePack = 1;

    if (packSize > 0) {
      mode = 'pack';
      effectivePack = packSize;
      suggestedOrderQty = Math.max(1, Math.ceil(rawDeficit / packSize));
      orderUnitLabel = packSize === 1 && isUnit ? 'ud' : 'env.';
      unitPrice =
        purchasePrice > 0
          ? purchasePrice
          : isUnit
            ? costPerUnit * packSize
            : (costPerUnit * packSize) / 1000;
      step = 1;
    } else if (isUnit) {
      suggestedOrderQty = Math.max(1, Math.ceil(rawDeficit));
      orderUnitLabel = 'ud';
      unitPrice = purchasePrice > 0 ? purchasePrice : costPerUnit;
      step = 1;
      effectivePack = 1;
    } else {
      suggestedOrderQty = Math.max(0.5, Math.ceil((rawDeficit / 1000) * 2) / 2);
      orderUnitLabel = 'kg';
      unitPrice = costPerUnit > 0 ? costPerUnit : purchasePrice;
      step = 0.5;
      effectivePack = 1000;
    }

    suggestions.push({
      ingredient: ing,
      ingredientId: ing.id,
      dailyConsumption,
      projectedNeed,
      currentStock,
      rawDeficit,
      mode,
      isUnit,
      packSize: effectivePack,
      suggestedOrderQty,
      orderUnitLabel,
      unitPrice: Number.isFinite(unitPrice) ? unitPrice : 0,
      step,
      usedInDishes: prop.usedInDishes || [],
    });
  }

  suggestions.sort((a, b) => b.rawDeficit - a.rawDeficit);

  return {
    ordersInRange,
    lookbackDays,
    coverageDays,
    suggestions,
  };
}
