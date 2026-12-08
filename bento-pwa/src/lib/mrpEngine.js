/**
 * Motor de Reposición Inteligente de Stock (MRP) para BaChan.
 * Calcula promedios diarios reales de ventas TPV, descompone recursivamente
 * recetas y sub-recetas hasta 3 niveles respetando yield_scenario ('weight' | 'units'),
 * aplica cobertura por prioridad (Proveedor -> Categoría -> Global) y redondea
 * hacia arriba según purchase_format.
 */

const normalizeText = (s) =>
  (s || '')
    .toString()
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

/**
 * Calcula las ventas totales y promedio diario real (uds/día) de cada menu_item activo
 * sobre la ventana de `rangeDays` días.
 */
export function computeMenuDailyAverages({ orders = [], menuItems = [], rangeDays = 30 }) {
  const days = Math.max(1, Math.round(Number(rangeDays) || 30));
  const cutoffMs = Date.now() - days * 24 * 60 * 60 * 1000;

  const byId = new Map();
  const byRecipeBase = new Map();
  const byIngredient = new Map();
  const byName = new Map();

  for (const mi of menuItems) {
    byId.set(mi.id, mi);
    if (mi.recipe_id && Number(mi.quantity_multiplier || 1) === 1 && !byRecipeBase.has(mi.recipe_id)) {
      byRecipeBase.set(mi.recipe_id, mi);
    }
    if (mi.ingredient_id && !byIngredient.has(mi.ingredient_id)) {
      byIngredient.set(mi.ingredient_id, mi);
    }
    const nKey = normalizeText(mi.name);
    if (nKey && !byName.has(nKey)) byName.set(nKey, mi);
  }

  const totalsByMenuId = new Map();
  let ordersInRange = 0;

  for (const order of orders) {
    const dt = new Date(order.sold_at || order.created_at);
    if (Number.isNaN(dt.getTime()) || dt.getTime() < cutoffMs) continue;
    ordersInRange += 1;

    const items = Array.isArray(order.items) ? order.items : [];
    for (const item of items) {
      const qty = Number(item.quantity || 0);
      if (qty <= 0) continue;

      let matched =
        (item.id && byId.get(item.id)) ||
        (item.recipe_id && byRecipeBase.get(item.recipe_id)) ||
        (item.ingredient_id && byIngredient.get(item.ingredient_id)) ||
        byName.get(normalizeText(item.name));

      if (matched) {
        totalsByMenuId.set(matched.id, (totalsByMenuId.get(matched.id) || 0) + qty);
      }
    }
  }

  const rows = menuItems.map(mi => {
    const totalSold = totalsByMenuId.get(mi.id) || 0;
    const avgDaily = Math.round((totalSold / days) * 100) / 100;
    return {
      ...mi,
      totalSold,
      avgDaily,
    };
  });

  return { rows, ordersInRange, days };
}

/**
 * Resuelve los días de cobertura (minDays, maxDays) con prioridad:
 * 1. Proveedor -> 2. Categoría de Insumo -> 3. Global
 */
export function resolveCoverageDays(ingredient, mrpConfig) {
  const defaultMin = Number(mrpConfig?.defaultMinDays ?? 3);
  const defaultMax = Math.max(defaultMin, Number(mrpConfig?.defaultMaxDays ?? 7));

  const provOv = ingredient?.provider_id ? mrpConfig?.providerOverrides?.[ingredient.provider_id] : null;
  const catOv = ingredient?.category_id ? mrpConfig?.categoryOverrides?.[ingredient.category_id] : null;

  let minDays = defaultMin;
  let maxDays = defaultMax;
  let source = 'Global';

  if (catOv && (catOv.minDays !== undefined || catOv.maxDays !== undefined)) {
    if (catOv.minDays !== undefined) minDays = Number(catOv.minDays);
    if (catOv.maxDays !== undefined) maxDays = Number(catOv.maxDays);
    source = 'Categoría';
  }

  if (provOv && (provOv.minDays !== undefined || provOv.maxDays !== undefined)) {
    if (provOv.minDays !== undefined) minDays = Number(provOv.minDays);
    if (provOv.maxDays !== undefined) maxDays = Number(provOv.maxDays);
    source = 'Proveedor';
  }

  if (!Number.isFinite(minDays) || minDays <= 0) minDays = defaultMin;
  if (!Number.isFinite(maxDays) || maxDays < minDays) maxDays = Math.max(minDays, defaultMax);

  return { minDays, maxDays, source };
}

/**
 * Determina el tamaño de envase efectivo en la misma unidad que stock (g/ml o ud).
 */
export function getEffectivePackSize(ingredient) {
  const rawFmt = Number(ingredient?.purchase_format || 0);
  if (!Number.isFinite(rawFmt) || rawFmt <= 0) return 0;

  if (ingredient?.calculation_type === 'unidad') {
    return rawFmt;
  }

  // Insumo por peso: stock está en gramos (g/ml).
  // Formatos >= 20 ya están en gramos (ej. 500, 1000, 5000).
  if (rawFmt >= 20) return rawFmt;

  // Formatos legacy pequeños (ej. 1 o 2 kg): si purchase_price ~ net_cost_per_unit,
  // significa que el formato estaba expresado en kg -> convertir a gramos.
  const price = Number(ingredient?.purchase_price || 0);
  const netCost = Number(ingredient?.net_cost_per_unit || 0);
  if (rawFmt > 1) {
    return rawFmt * 1000;
  }
  if (rawFmt === 1 && price > 0 && netCost > 0 && netCost < price * 10) {
    return 1000;
  }
  // Placeholder 1g sin formato real: no forzar múltiplos de 1000
  return 0;
}

/**
 * Redondea un requerimiento bruto hacia arriba según la configuración de formato de compra.
 */
export function roundTargetQuantity(rawQty, ingredient, roundToPurchaseFormat) {
  if (!Number.isFinite(rawQty) || rawQty <= 0) return 0;

  const isUnit = ingredient?.calculation_type === 'unidad';
  if (roundToPurchaseFormat) {
    const packSize = getEffectivePackSize(ingredient);
    if (packSize > 0) {
      return Math.ceil(rawQty / packSize) * packSize;
    }
  }

  if (isUnit) {
    return Math.ceil(rawQty);
  }
  // Para peso sin redondeo de envase, redondear al entero (o múltiplos de 10g si >= 100g)
  return rawQty >= 100 ? Math.ceil(rawQty / 10) * 10 : Math.ceil(rawQty);
}

/**
 * Explosión recursiva (hasta 3 niveles de child_recipe_id) de las previsiones diarias
 * de todos los menu_items activos hasta el consumo diario de cada insumo base.
 */
export function explodeMrpForecast({
  menuItems = [],
  forecastByMenuId = {},
  recipes = [],
  recipeIngredients = [],
  ingredients = [],
  mrpConfig = {},
}) {
  const recipesById = new Map(recipes.map(r => [r.id, r]));
  const ingredientsById = new Map(ingredients.map(i => [i.id, i]));
  const riByRecipeId = new Map();

  for (const ri of recipeIngredients) {
    if (!ri?.recipe_id) continue;
    const list = riByRecipeId.get(ri.recipe_id) || [];
    list.push(ri);
    riByRecipeId.set(ri.recipe_id, list);
  }

  const dailyDemandByIngId = new Map();
  const sourcesByIngId = new Map();

  const addDemand = (ingId, qty, dishName) => {
    if (!ingId || !Number.isFinite(qty) || qty <= 0) return;
    dailyDemandByIngId.set(ingId, (dailyDemandByIngId.get(ingId) || 0) + qty);
    const set = sourcesByIngId.get(ingId) || new Set();
    if (dishName) set.add(dishName);
    sourcesByIngId.set(ingId, set);
  };

  const explodeRecipe = (recipeId, batchFactor, dishName, depth, visited) => {
    if (!recipeId || !Number.isFinite(batchFactor) || batchFactor <= 0) return;
    const lines = riByRecipeId.get(recipeId) || [];

    for (const ri of lines) {
      const lineQty = Number(ri.quantity || 0);
      if (lineQty <= 0) continue;
      const needed = lineQty * batchFactor;

      if (ri.ingredient_id) {
        addDemand(ri.ingredient_id, needed, dishName);
      } else if (ri.child_recipe_id && depth < 3 && !visited.has(ri.child_recipe_id)) {
        const child = recipesById.get(ri.child_recipe_id);
        if (!child) continue;

        let childBatchRatio = 0;
        if (child.yield_scenario === 'weight') {
          const childNet = Number(child.net_yield || 0);
          childBatchRatio = childNet > 0 ? needed / childNet : 0;
        } else {
          const childPortions = Number(child.portions || 1);
          childBatchRatio = childPortions > 0 ? needed / childPortions : 0;
        }

        if (childBatchRatio > 0) {
          const nextVisited = new Set(visited);
          nextVisited.add(child.id);
          explodeRecipe(child.id, childBatchRatio, dishName, depth + 1, nextVisited);
        }
      }
    }
  };

  // Recorrer cada plato de carta con previsión > 0
  for (const mi of menuItems) {
    const forecast = Number(forecastByMenuId[mi.id] ?? 0);
    if (!Number.isFinite(forecast) || forecast <= 0) continue;

    const dishUnits = forecast * Math.max(1, Number(mi.quantity_multiplier || 1));

    if (mi.ingredient_id) {
      const ing = ingredientsById.get(mi.ingredient_id);
      if (ing) {
        const directQty =
          ing.calculation_type === 'unidad'
            ? dishUnits
            : dishUnits * (getEffectivePackSize(ing) || 1);
        addDemand(mi.ingredient_id, directQty, mi.name);
      }
      continue;
    }

    if (mi.recipe_id) {
      const rootRecipe = recipesById.get(mi.recipe_id);
      if (!rootRecipe) continue;

      let rootBatchRatio = 1;
      if (rootRecipe.yield_scenario === 'weight') {
        const netY = Number(rootRecipe.net_yield || 0);
        const servingW = Number(rootRecipe.serving_weight_g || 0);
        // Proporción serving_weight_g / net_yield (fallback 1 si no tiene serving_weight_g)
        rootBatchRatio = servingW > 0 && netY > 0 ? servingW / netY : 1;
      } else {
        const portions = Number(rootRecipe.portions || 1);
        rootBatchRatio = portions > 0 ? 1 / portions : 1;
      }

      explodeRecipe(
        rootRecipe.id,
        dishUnits * rootBatchRatio,
        mi.name,
        0,
        new Set([rootRecipe.id])
      );
    }
  }

  const roundToFormat = mrpConfig?.roundToPurchaseFormat !== false;

  const proposals = ingredients
    .filter(ing => dailyDemandByIngId.has(ing.id))
    .map(ing => {
      const dailyConsumption = dailyDemandByIngId.get(ing.id) || 0;
      const { minDays, maxDays, source } = resolveCoverageDays(ing, mrpConfig);

      const rawMin = dailyConsumption * minDays;
      const rawMax = dailyConsumption * maxDays;

      const calcMin = roundTargetQuantity(rawMin, ing, roundToFormat);
      const calcMax = Math.max(calcMin, roundTargetQuantity(rawMax, ing, roundToFormat));

      const currentMin = Number(ing.min_stock || 0);
      const currentMax = Number(ing.max_stock || 0);
      const stockMode = ing.stock_mode === 'manual' ? 'manual' : 'auto';
      const unitShort = ing.calculation_type === 'unidad' ? 'ud' : 'g';
      const packSize = getEffectivePackSize(ing);
      const hasChange =
        Math.abs(calcMin - currentMin) > 0.01 || Math.abs(calcMax - currentMax) > 0.01;

      const provObj = Array.isArray(ing.providers) ? ing.providers[0] : ing.providers;
      const catObj = Array.isArray(ing.categories) ? ing.categories[0] : ing.categories;

      return {
        ingredientId: ing.id,
        name: ing.name,
        categoryName: catObj?.name || ing.category_name || 'Sin categoría',
        providerName: provObj?.name || ing.provider_name || ing.provider || 'Sin proveedor',
        stockMode,
        unitShort,
        packSize,
        currentStock: Number(ing.stock || 0),
        currentMin,
        currentMax,
        dailyConsumption,
        minDays,
        maxDays,
        coverageSource: source,
        rawMin,
        rawMax,
        calcMin,
        calcMax,
        hasChange,
        packsMin: packSize > 0 && roundToFormat ? Math.round(calcMin / packSize) : null,
        packsMax: packSize > 0 && roundToFormat ? Math.round(calcMax / packSize) : null,
        usedInDishes: Array.from(sourcesByIngId.get(ing.id) || []),
      };
    })
    .sort((a, b) => {
      if (a.stockMode !== b.stockMode) return a.stockMode === 'auto' ? -1 : 1;
      if (a.hasChange !== b.hasChange) return a.hasChange ? -1 : 1;
      return b.dailyConsumption - a.dailyConsumption;
    });

  return proposals;
}
