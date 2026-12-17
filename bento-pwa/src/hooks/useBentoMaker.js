import { useState, useMemo, useCallback, useRef } from 'react'
import { supabase } from '../lib/supabaseClient'
import { normalizeCookingTypes, computeRecipeSaleCost, computePlatosPerBatch } from '../lib/cookingMeta'

export const normalizeUnit = (unit) => {
  if (!unit) return 'g';
  const u = unit.toLowerCase().trim();
  if (['g', 'gr', 'gramo', 'gramos', 'grs', 'peso/volumen (kg/l)', 'peso (kg/l)'].includes(u)) return 'g';
  if (['kg', 'kilo', 'kilos'].includes(u)) return 'g';
  if (['l', 'litro', 'litros'].includes(u)) return 'ml';
  if (['ml', 'mls', 'ml.'].includes(u)) return 'ml';
  if (['ud', 'unid', 'unidad', 'unidades', 'rac', 'racion', 'uni', 'pz', 'pieza', 'piezas', 'unidades (ud)'].includes(u)) return 'ud';
  return u;
}

const BENTO_CATEGORY_ID = '0c43bac9-471b-4834-952c-81a822965df3';

export default function useBentoMaker(initialRecipe = null, recipeType = 'bento') {
  const [bentoName, setBentoName] = useState(initialRecipe?.name || '')
  const [nameJa, setNameJa] = useState(initialRecipe?.name_ja || '')
  const [descriptionJa, setDescriptionJa] = useState(initialRecipe?.description_ja || '')
  const [salePrice, setSalePrice] = useState(initialRecipe?.sale_price || 0)
  const [portions, setPortions] = useState(initialRecipe?.portions || 1)
  const [unitId, setUnitId] = useState(initialRecipe?.Unid_Id || '')
  // Casing fix: using lowercase 'id' for the state as well for consistency
  const [prepCategoryId, setPrepCategoryId] = useState(initialRecipe?.preparation_category_Id || initialRecipe?.preparation_category_id || '')
  const [menuCategoryId, setMenuCategoryId] = useState(initialRecipe?.menu_category_id || '')
  const [yieldScenario, setYieldScenario] = useState(initialRecipe?.yield_scenario || 'units')
  const [adjustmentPercent, setAdjustmentPercent] = useState(initialRecipe?.adjustment_percent || 0)
  const [netYield, setNetYield] = useState(initialRecipe?.net_yield || null)
  const [servingWeightG, setServingWeightG] = useState(
    initialRecipe?.serving_weight_g !== null &&
    initialRecipe?.serving_weight_g !== undefined &&
    Number(initialRecipe.serving_weight_g) > 0
      ? String(initialRecipe.serving_weight_g)
      : ''
  )
  const [platosEstimados, setPlatosEstimados] = useState(initialRecipe?.platos_estimados || 0)
  const [imageUrl, setImageUrl] = useState(initialRecipe?.image_url || '')
  const [notes, setNotes] = useState(initialRecipe?.notes || '')
  const [prepTimeMinutes, setPrepTimeMinutes] = useState(
    initialRecipe?.prep_time_minutes !== null && initialRecipe?.prep_time_minutes !== undefined
      ? String(initialRecipe.prep_time_minutes)
      : ''
  )
  const [utensils, setUtensils] = useState(
    Array.isArray(initialRecipe?.utensils) ? initialRecipe.utensils : []
  )
  const [cookingType, setCookingType] = useState(() => normalizeCookingTypes(initialRecipe?.cooking_type))
  const [allergensAdded, setAllergensAdded] = useState(
    Array.isArray(initialRecipe?.allergens_added) ? initialRecipe.allergens_added : []
  )
  const [allergensRemoved, setAllergensRemoved] = useState(
    Array.isArray(initialRecipe?.allergens_removed) ? initialRecipe.allergens_removed : []
  )
  
  // Items can be ingredients or sub-recipes
  // { id, type: 'ingredient'|'recipe', name, costPerUnit, quantity, unit }
  const [items, setItems] = useState(initialRecipe?.items || [])
  const [initialCost, setInitialCost] = useState(initialRecipe?.cost_per_portion || 0)
  // Evita que loadRecipeItems sobreescriba cambios locales (p. ej. foto recién subida)
  // si los ingredientes tardan en cargarse para la misma receta ya hidratada al montar.
  const hydratedRecipeIdRef = useRef(initialRecipe?.id || null)

  // Calculate totals
  const totals = useMemo(() => {
    const totalCost = items.reduce((sum, item) => {
      const qty = Number(item.quantity) || 0;
      const cost = Number(item.costPerUnit) || 0;
      
      // MASTER RULE: If unit is weight (g/ml) → divide by 1000. Works for BOTH ingredients AND weight-based sub-recipes.
      const normalized = normalizeUnit(item.unit);
      const isWeight = normalized === 'g' || normalized === 'ml';

      if (isWeight) {
        // Weight item (ingredient OR sub-recipe): (qty / 1000) * Price_Per_KG
        return sum + ((cost / 1000) * qty);
      }
      
      // Unit-based (ingredient or sub-recipe): qty * Price_Per_Unit
      return sum + (cost * qty);
    }, 0)
    
    // Calculate Gross Weight (only for items with weight units 'g' or 'ml')
    const totalGrossWeight = items.reduce((sum, item) => {
      const norm = normalizeUnit(item.unit);
      if (norm === 'g' || norm === 'ml') return sum + (Number(item.quantity) || 0);
      return sum;
    }, 0)

    let costPerPortion = 0
    let finalNetYield = portions

    if (yieldScenario === 'weight') {
      // Scenario A: Weight
      // WeightNeto = WeightBruto * (1 + adj/100)
      finalNetYield = totalGrossWeight * (1 + (adjustmentPercent / 100))
      // Cost per Kg/L: (Total Cost / Grams) * 1000
      costPerPortion = finalNetYield > 0 ? (totalCost / finalNetYield) * 1000 : 0 
    } else {
      // Scenario B: Units
      // Cost per Unit: Total Cost / Portions
      costPerPortion = (Number(portions) > 0) ? (totalCost / Number(portions)) : totalCost
    }

    const parsedServingWeight = yieldScenario === 'weight' ? (Number(servingWeightG) || 0) : 0;
    const saleCostPerPortion = computeRecipeSaleCost({
      yield_scenario: yieldScenario,
      cost_per_portion: costPerPortion,
      serving_weight_g: parsedServingWeight > 0 ? parsedServingWeight : null,
      net_yield: finalNetYield,
    });
    const autoPlatosEstimados =
      yieldScenario === 'weight' && parsedServingWeight > 0 && finalNetYield > 0
        ? computePlatosPerBatch(finalNetYield, parsedServingWeight)
        : null;
    const numericSalePrice = Number(salePrice) || 0;
    const margin = numericSalePrice > 0 ? ((numericSalePrice - totalCost) / numericSalePrice) * 100 : 0;
    const saleMargin = numericSalePrice > 0 ? ((numericSalePrice - saleCostPerPortion) / numericSalePrice) * 100 : 0;

    return { 
      totalCost, 
      costPerPortion, 
      saleCostPerPortion,
      autoPlatosEstimados,
      margin, 
      saleMargin,
      totalGrossWeight,
      finalNetYield
    }
  }, [items, salePrice, portions, yieldScenario, adjustmentPercent, servingWeightG])

  const addItem = (item) => {
    setItems(prev => [...prev, { ...item, _key: Math.random().toString(36).substring(7) }])
  }

  const updateItemQuantity = (key, qty) => {
    setItems(prev => prev.map(i => i._key === key ? { ...i, quantity: qty } : i))
  }

  const removeItem = (key) => {
    setItems(prev => prev.filter(i => i._key !== key))
  }

  const saveBento = async (extraData = {}) => {
    if (!bentoName) throw new Error("Debes darle un nombre")
    
    const parsedPrepMins =
      prepTimeMinutes !== '' && prepTimeMinutes !== null && prepTimeMinutes !== undefined
        ? Math.max(0, Math.round(Number(prepTimeMinutes)))
        : null;

    const parsedServingWeight =
      yieldScenario === 'weight' && servingWeightG !== '' && servingWeightG !== null && servingWeightG !== undefined
        ? Number(servingWeightG)
        : null;
    const validServingWeight =
      Number.isFinite(parsedServingWeight) && parsedServingWeight > 0 ? parsedServingWeight : null;
    const computedPlatos =
      yieldScenario === 'weight' && validServingWeight && totals.finalNetYield > 0
        ? computePlatosPerBatch(totals.finalNetYield, validServingWeight)
        : platosEstimados;

    // 1. Prepare data and preserve Bento&Teishoku family category (Bentos / E-Bentos / Teishoku)
    // FIX: Preservar sale_price también en elaboraciones (evita borrar el PVP de platos ya publicados en TPV)
    const dataToSave = { 
      id: initialRecipe?.id || undefined, // Clave única para evitar fallos de desincronización (v2.2.8)
      name: bentoName, 
      name_ja: nameJa?.trim() ? nameJa.trim() : null,
      description_ja: descriptionJa?.trim() ? descriptionJa.trim() : null,
      recipe_type: recipeType,
      sale_price: Number(salePrice || 0),
      // FIX DEFINITIVO (I MAYÚSCULA): Sincronización obligatoria con la DB (Línea 109)
      "preparation_category_Id": recipeType === 'bento' ? (prepCategoryId || BENTO_CATEGORY_ID) : (prepCategoryId || null),
      menu_category_id: menuCategoryId || null,
      portions: portions,
      "Unid_Id": unitId || null,
      yield_scenario: yieldScenario,
      adjustment_percent: adjustmentPercent,
      net_yield: yieldScenario === 'weight' ? totals.finalNetYield : null,
      serving_weight_g: validServingWeight,
      cost_per_portion: totals.costPerPortion,
      platos_estimados: computedPlatos,
      image_url: imageUrl || null,
      notes: notes?.trim() ? notes.trim() : null,
      prep_time_minutes: Number.isFinite(parsedPrepMins) && parsedPrepMins > 0 ? parsedPrepMins : null,
      utensils: Array.isArray(utensils) ? utensils.map(u => String(u).trim()).filter(Boolean) : [],
      cooking_type: normalizeCookingTypes(cookingType),
      allergens_added: Array.isArray(allergensAdded) ? allergensAdded : [],
      allergens_removed: Array.isArray(allergensRemoved) ? allergensRemoved : []
    };

    // Merge extraData while explicitly protecting the case-sensitive category ID
    const finalData = { ...dataToSave, ...extraData };
    
    // Safety check: ensure no lowercase version is present
    delete finalData.preparation_category_id;

    console.log('DATOS A GUARDAR (CASE SENSITIVE):', finalData);

    let recipeData;
    let recipeErr;

    // ✅ FIX: validación estricta para evitar INSERT accidental en recetas existentes
    // Antes: if (finalData.id) → falla si id es '', null, 0, undefined
    // Ahora: comprobación explícita de string no vacío → garantiza UPDATE correcto
    const isExistingRecipe = typeof finalData.id === 'string' && finalData.id.trim().length > 0;

    if (isExistingRecipe) {
      const { data, error } = await supabase
        .from('recipes')
        .update(finalData)
        .eq('id', finalData.id)
        .select()
        .single();
      recipeData = data;
      recipeErr = error;
    } else {
      delete finalData.id;
      const { data, error } = await supabase
        .from('recipes')
        .insert(finalData)
        .select()
        .single();
      recipeData = data;
      recipeErr = error;
    }


    if (recipeErr) throw recipeErr

    const recipeId = recipeData.id

    // 2. Prepare items for recipe_ingredients
    const riData = items.map(item => ({
      recipe_id: recipeId,
      ingredient_id: item.type === 'ingredient' ? item.id : null,
      child_recipe_id: item.type === 'recipe' ? item.id : null,
      quantity: Number(item.quantity) || 0
    }))

    // 3. Clear old items and insert new ones
    await supabase.from('recipe_ingredients').delete().eq('recipe_id', recipeId)
    const { error: riErr } = await supabase.from('recipe_ingredients').insert(riData)

    if (riErr) throw riErr

    // Update initial cost after save for UI consistency
    setInitialCost(totals.costPerPortion)

    // 4. Sync with menu_items if it is already published
    if (recipeData.is_published) {
      const unitSaleCost = Number(totals.saleCostPerPortion.toFixed(4));
      // Find all existing menu_items for this recipe (base + packs)
      const { data: existingMenuItems } = await supabase
        .from('menu_items')
        .select('id, quantity_multiplier')
        .eq('recipe_id', recipeId);

      if (existingMenuItems && existingMenuItems.length > 0) {
        // Update ALL variants (base + packs) with fresh data
        for (const existing of existingMenuItems) {
          const mult = existing.quantity_multiplier || 1;
          await supabase.from('menu_items').update({
            name: mult > 1 ? `${recipeData.name} (${mult} uds)` : recipeData.name,
            description: recipeData.description || '',
            price: Number(recipeData.sale_price || 0) * mult,
            cost: Number((unitSaleCost * mult).toFixed(4)),
            image_url: recipeData.image_url || '',
            menu_category_id: recipeData.menu_category_id || null,
            active: true
          }).eq('id', existing.id);
        }
      } else {
        // No existing items, create base item (inherit default_tax_category if set on category)
        let defaultTaxCat = 'food_standard';
        if (recipeData.menu_category_id) {
          const { data: catRow } = await supabase
            .from('menu_categories')
            .select('default_tax_category')
            .eq('id', recipeData.menu_category_id)
            .maybeSingle();
          if (catRow?.default_tax_category) defaultTaxCat = catRow.default_tax_category;
        }
        const menuItem = {
          name: recipeData.name,
          description: recipeData.description || '',
          price: Number(recipeData.sale_price || 0),
          cost: unitSaleCost,
          image_url: recipeData.image_url || '',
          recipe_id: recipeId,
          menu_category_id: recipeData.menu_category_id || null,
          quantity_multiplier: 1,
          tax_category: defaultTaxCat,
          tax_rate_pct: defaultTaxCat === 'general_21' ? 21 : 10,
          active: true
        };
        await supabase.from('menu_items').insert([menuItem]);
      }
    }

    return recipeData
  }

  const loadRecipeItems = useCallback(async (recipeId) => {
    const { data, error } = await supabase
      .from('recipe_ingredients')
      .select(`
        quantity,
        ingredient:ingredients(
          id, name, purchase_price, net_cost_per_unit, cost_per_unit, unit_id, purchase_format,
          waste_percentage, allergens,
          units:unit_id(name)
        ),
        child_recipe:recipes!recipe_ingredients_child_recipe_id_fkey(
          id, name, portions, "Unid_Id", unit:units!Unid_Id(name),
          yield_scenario, cost_per_portion, allergens
        )
      `)
      .eq('recipe_id', recipeId)

    if (error) throw error

    const loadedItems = data.map(ri => {
      const isIngredient = !!ri.ingredient
      const item = isIngredient ? ri.ingredient : ri.child_recipe
      
      let unitName = 'ud'
      let baseCost = 0
      let normalizedUnit = 'ud'

      if (isIngredient) {
        unitName = item.units?.name || 'g'
        normalizedUnit = normalizeUnit(unitName)
        // SOURCE OF TRUTH: Prioritize net_cost_per_unit (Calculated in DB)
        baseCost = parseFloat(item.net_cost_per_unit || item.cost_per_unit || 0);
      } else {
        // Sub-recipe: Respect the recipe's own yield_scenario
        // If weight-based: cost_per_portion is stored as €/kg → treat like weight ingredient (triggers /1000)
        // If unit-based: cost_per_portion is €/ud → direct multiplication
        if (item.yield_scenario === 'weight') {
          normalizedUnit = 'g';
        } else {
          normalizedUnit = 'ud';
        }
        baseCost = parseFloat(item.cost_per_portion || 0)
      }

      return {
        _key: Math.random().toString(36).substring(7),
        type: isIngredient ? 'ingredient' : 'recipe',
        id: item.id,
        name: item.name,
        costPerUnit: baseCost,
        unit: normalizedUnit,
        quantity: ri.quantity,
        allergens: Array.isArray(item.allergens) ? item.allergens : []
      }
    })
    setItems(loadedItems)
    
    // Solo hidratar campos escalares si cambió el ID de receta respecto a la inicialización
    if (initialRecipe && hydratedRecipeIdRef.current !== recipeId) {
      hydratedRecipeIdRef.current = recipeId;
      setNameJa(initialRecipe.name_ja || '');
      setDescriptionJa(initialRecipe.description_ja || '');
      setSalePrice(initialRecipe.sale_price || 0);
      setYieldScenario(initialRecipe.yield_scenario || 'units');
      setAdjustmentPercent(initialRecipe.adjustment_percent || 0);
      setNetYield(initialRecipe.net_yield || null);
      setServingWeightG(
        initialRecipe.serving_weight_g !== null &&
        initialRecipe.serving_weight_g !== undefined &&
        Number(initialRecipe.serving_weight_g) > 0
          ? String(initialRecipe.serving_weight_g)
          : ''
      );
      setPlatosEstimados(initialRecipe.platos_estimados || 0);
      setImageUrl(initialRecipe.image_url || '');
      setMenuCategoryId(initialRecipe.menu_category_id || '');
      setNotes(initialRecipe.notes || '');
      setPrepTimeMinutes(
        initialRecipe.prep_time_minutes !== null && initialRecipe.prep_time_minutes !== undefined
          ? String(initialRecipe.prep_time_minutes)
          : ''
      );
      setUtensils(Array.isArray(initialRecipe.utensils) ? initialRecipe.utensils : []);
      setCookingType(normalizeCookingTypes(initialRecipe.cooking_type));
      setAllergensAdded(Array.isArray(initialRecipe.allergens_added) ? initialRecipe.allergens_added : []);
      setAllergensRemoved(Array.isArray(initialRecipe.allergens_removed) ? initialRecipe.allergens_removed : []);
      setInitialCost(initialRecipe.cost_per_portion || 0);
    }
  }, [initialRecipe, setYieldScenario, setAdjustmentPercent, setNetYield, setPlatosEstimados, setImageUrl, setInitialCost, setMenuCategoryId]);


  return {
    bentoName, setBentoName,
    nameJa, setNameJa,
    descriptionJa, setDescriptionJa,
    salePrice, setSalePrice,
    portions, setPortions,
    unitId, setUnitId,
    prepCategoryId, setPrepCategoryId,
    menuCategoryId, setMenuCategoryId,
    items, addItem, updateItemQuantity, removeItem,
    totals,
    initialCost,
    yieldScenario, setYieldScenario,
    adjustmentPercent, setAdjustmentPercent,
    netYield, setNetYield,
    servingWeightG, setServingWeightG,
    platosEstimados, setPlatosEstimados,
    imageUrl, setImageUrl,
    notes, setNotes,
    prepTimeMinutes, setPrepTimeMinutes,
    utensils, setUtensils,
    cookingType, setCookingType,
    allergensAdded, setAllergensAdded,
    allergensRemoved, setAllergensRemoved,
    saveBento,
    loadRecipeItems,
    setItems
  }
}

