import { computeMenuDailyAverages, getEffectivePackSize } from '../lib/mrpEngine';

/**
 * Calcula sugerencias de compra por insumo a partir del consumo medio diario
 * de platos vendidos en TPV (con fallback automático a previsión MRP si < 3 días activos).
 */
export function computePurchaseSuggestions({
  orders = [],
  menuItems = [],
  recipes = [],
  recipeIngredients = [],
  ingredients = [],
  providers = [],
  mrpStockConfig = {},
  consumptionSource = '14d', // '7d' | '14d' | '30d' | 'forecast'
  coverageDays = 7,
  includeLeadTime = true,
}) {
  const rangeDays =
    consumptionSource === '7d' ? 7 : consumptionSource === '30d' ? 30 : 14;
  const cutoffMs = Date.now() - rangeDays * 24 * 60 * 60 * 1000;

  const validOrders = (orders || []).filter((o) => {
    if (o.status === 'voided' || o.status === 'cancelled') return false;
    const dt = new Date(o.sold_at || o.created_at);
    return !Number.isNaN(dt.getTime()) && dt.getTime() >= cutoffMs;
  });

  const distinctDays = new Set(
    validOrders.map((o) => new Date(o.sold_at || o.created_at).toISOString().slice(0, 10))
  );
  const activeSaleDays = distinctDays.size;

  const useForecast = consumptionSource === 'forecast' || activeSaleDays < 3;
  const sourceMode =
    consumptionSource === 'forecast'
      ? 'forecast'
      : activeSaleDays < 3
      ? 'fallback_forecast'
      : 'tpv';

  const forecastMap = mrpStockConfig?.dishForecastByMenuId || {};
  const dishDailyMap = {};

  if (useForecast) {
    for (const mi of menuItems || []) {
      const qty = Number(forecastMap[mi.id] || 0);
      if (qty > 0) dishDailyMap[mi.id] = qty;
    }
  } else {
    const { rows } = computeMenuDailyAverages({
      orders: validOrders,
      menuItems,
      rangeDays,
    });
    for (const r of rows) {
      if (r.avgDaily > 0) dishDailyMap[r.id] = r.avgDaily;
    }
  }

  // Índices para explosión recursiva
  const recipesById = new Map((recipes || []).map((r) => [r.id, r]));
  const ingredientsById = new Map((ingredients || []).map((i) => [i.id, i]));
  const providersById = new Map((providers || []).map((p) => [p.id, p]));
  const riByRecipeId = new Map();
  for (const ri of recipeIngredients || []) {
    if (!ri?.recipe_id) continue;
    const arr = riByRecipeId.get(ri.recipe_id) || [];
    arr.push(ri);
    riByRecipeId.set(ri.recipe_id, arr);
  }

  const netDailyByIng = new Map();
  const dishesByIng = new Map();

  const addDemand = (ingId, qty, dishName) => {
    if (!ingId || !Number.isFinite(qty) || qty <= 0) return;
    netDailyByIng.set(ingId, (netDailyByIng.get(ingId) || 0) + qty);
    if (dishName) {
      const s = dishesByIng.get(ingId) || new Set();
      s.add(dishName);
      dishesByIng.set(ingId, s);
    }
  };

  const explode = (recipeId, factor, dishName, depth, visited) => {
    const lines = riByRecipeId.get(recipeId) || [];
    for (const ri of lines) {
      const q = Number(ri.quantity || 0);
      if (q <= 0) continue;
      const needed = q * factor;

      if (ri.ingredient_id) {
        addDemand(ri.ingredient_id, needed, dishName);
      } else if (ri.child_recipe_id && depth < 3 && !visited.has(ri.child_recipe_id)) {
        const child = recipesById.get(ri.child_recipe_id);
        if (!child) continue;
        let ratio = 0;
        if (child.yield_scenario === 'weight') {
          const netY = Number(child.net_yield || 0);
          ratio = netY > 0 ? needed / netY : 0;
        } else {
          const portions = Number(child.portions || 1);
          ratio = portions > 0 ? needed / portions : 0;
        }
        if (ratio > 0) {
          const next = new Set(visited);
          next.add(child.id);
          explode(child.id, ratio, dishName, depth + 1, next);
        }
      }
    }
  };

  for (const mi of menuItems || []) {
    const dailyDish = Number(dishDailyMap[mi.id] || 0);
    if (dailyDish <= 0) continue;
    const dishUnits = dailyDish * Math.max(1, Number(mi.quantity_multiplier || 1));

    if (mi.ingredient_id) {
      const ing = ingredientsById.get(mi.ingredient_id);
      if (ing) {
        const direct =
          ing.calculation_type === 'unidad'
            ? dishUnits
            : dishUnits * (getEffectivePackSize(ing) || 1);
        addDemand(mi.ingredient_id, direct, mi.name);
      }
      continue;
    }

    if (mi.recipe_id) {
      const root = recipesById.get(mi.recipe_id);
      if (!root) continue;
      let rootRatio = 1;
      if (root.yield_scenario === 'weight') {
        const netY = Number(root.net_yield || 0);
        const servW = Number(root.serving_weight_g || 0);
        rootRatio = servW > 0 && netY > 0 ? servW / netY : 1;
      } else {
        const portions = Number(root.portions || 1);
        rootRatio = portions > 0 ? 1 / portions : 1;
      }
      explode(root.id, dishUnits * rootRatio, mi.name, 0, new Set([root.id]));
    }
  }

  const covDays = Math.max(1, Number(coverageDays) || 7);

  const suggestions = (ingredients || [])
    .filter((ing) => netDailyByIng.has(ing.id) || (Number(ing.min_stock || 0) > 0 && Number(ing.stock || 0) <= Number(ing.min_stock || 0)))
    .map((ing) => {
      const netDaily = netDailyByIng.get(ing.id) || 0;
      const wastePct = Math.max(0, Math.min(90, Number(ing.waste_percentage || 0)));
      const grossDaily = wastePct > 0 ? netDaily / Math.max(1 - wastePct / 100, 0.05) : netDaily;

      const prov = ing.provider_id ? providersById.get(ing.provider_id) : null;
      const leadTimeDays = includeLeadTime ? Math.max(0, Number(prov?.lead_time_days ?? 0)) : 0;
      const effectiveDays = covDays + leadTimeDays;

      const currentStock = Math.max(0, Number(ing.stock || 0));
      const grossNeed = grossDaily * effectiveDays;
      const netShortage = Math.max(0, grossNeed - currentStock);

      const packSize = getEffectivePackSize(ing);
      const isUnit = ing.calculation_type === 'unidad';
      let packsToOrder = 0;
      if (netShortage > 0) {
        packsToOrder = packSize > 0 ? Math.ceil(netShortage / packSize) : Math.ceil(netShortage);
      }

      const autonomyDays = grossDaily > 0 ? currentStock / grossDaily : Infinity;
      const provName = prov?.name || ing.provider_name || ing.provider || 'Sin proveedor';

      return {
        ingredientId: ing.id,
        ingredient: ing,
        name: ing.name,
        japaneseName: ing.japanese_name || null,
        imageUrl: ing.image_url || null,
        providerId: ing.provider_id || null,
        providerName: provName,
        leadTimeDays,
        effectiveDays,
        isUnit,
        unitShort: isUnit ? 'ud' : 'g',
        packSize,
        purchasePrice: Number(ing.purchase_price || 0),
        currentStock,
        grossDaily,
        grossNeed,
        netShortage,
        packsToOrder,
        autonomyDays,
        usedInDishes: Array.from(dishesByIng.get(ing.id) || []),
      };
    })
    .sort((a, b) => {
      if (a.autonomyDays !== b.autonomyDays) return a.autonomyDays - b.autonomyDays;
      return b.netShortage - a.netShortage;
    });

  return {
    sourceMode,
    activeSaleDays,
    rangeDays,
    suggestions,
  };
}
