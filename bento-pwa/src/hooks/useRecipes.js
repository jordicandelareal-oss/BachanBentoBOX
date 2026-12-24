import { useState, useEffect, useCallback } from 'react'
import { supabase } from '../lib/supabaseClient'
import { OFFLINE_KEYS, idbSet } from '../lib/offlineStore'
import { useAuth } from './useAuth'
import { computeRecipeSaleCost, computePlatosPerBatch } from '../lib/cookingMeta'

export function useRecipes(type = null) {
  const { user } = useAuth()
  const [recipes, setRecipes] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  const typeDep = JSON.stringify(type);

  const fetchRecipes = useCallback(async () => {
    try {
      setLoading(true)
      
      const parsedType = JSON.parse(typeDep);

      const isMaster = Boolean(user) || localStorage.getItem('bachan_admin_token') === 'BachAn_Master_2026_Secure';
      if (!isMaster) {
        setLoading(false);
        return;
      }
      
      let recipesQuery = supabase
        .from('recipes')
        .select(`
          id, name, recipe_type, recipe_status, cost_per_portion, portions, net_yield, yield_scenario, serving_weight_g,
          "Unid_Id", preparation_category_Id, menu_category_id, is_published, 
          image_url, reference_image_url, platos_estimados, sale_price,
          notes, prep_time_minutes, utensils, cooking_type,
          allergens, inherited_allergens, allergens_added, allergens_removed,
          unit:units!Unid_Id(name)
        `)
        .order('name')
        
      if (parsedType) {
        if (Array.isArray(parsedType)) {
          recipesQuery = recipesQuery.in('recipe_type', parsedType)
        } else {
          recipesQuery = recipesQuery.eq('recipe_type', parsedType)
        }
      }

      const { data: recipesData, error: recipesError } = await recipesQuery
      if (recipesError) throw recipesError

      const merged = (recipesData || []).map(recipe => ({
        ...recipe,
        recipe_status: recipe.recipe_status || 'borrador',
        unit_name: recipe.unit?.name || 'ud',
        cost_per_portion: parseFloat(recipe.cost_per_portion || 0)
      }))

      setRecipes(merged)
      if (parsedType === 'elaboracion') {
        idbSet(OFFLINE_KEYS.RECIPES || 'recipes', merged).catch(() => {})
      }
      setError(null)
    } catch (err) {
      setError(err.message)
      console.error('Error fetching recipes:', err)
    } finally {
      setLoading(false)
    }
  }, [typeDep, user]);

  useEffect(() => {
    const isMaster = Boolean(user) || localStorage.getItem('bachan_admin_token') === 'BachAn_Master_2026_Secure';
    
    fetchRecipes()
    
    // Solo activar realtime si es administrador
    if (!isMaster) return;

    const recipesChannel = supabase
      .channel(`recipes-sync-${typeof type === 'string' ? type : 'all'}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'recipes' }, () => fetchRecipes())
      .subscribe()

    return () => {
      supabase.removeChannel(recipesChannel)
    }
  }, [fetchRecipes])

  // Toggle public visibility
  // menuCategoryId: optional, persisted to recipes.menu_category_id when publishing
  // servingWeightG: optional, persisted to recipes.serving_weight_g for weight-based elaboraciones
  async function togglePublish(recipeId, currentStatus, salePrice = null, menuCategoryId = undefined, servingWeightG = undefined) {
    try {
      const newStatus = !currentStatus;
      
      // 1. Build update payload for recipes table
      const updateData = { is_published: newStatus };
      if (salePrice !== null) {
        updateData.sale_price = Number(salePrice);
      }
      if (menuCategoryId !== undefined) {
        updateData.menu_category_id = menuCategoryId || null;
      }
      if (servingWeightG !== undefined) {
        const parsedSW = servingWeightG === '' || servingWeightG === null ? null : Number(servingWeightG);
        updateData.serving_weight_g = Number.isFinite(parsedSW) && parsedSW > 0 ? parsedSW : null;
      }
      
      const { error: recipeError } = await supabase
        .from('recipes')
        .update(updateData)
        .eq('id', recipeId);
      
      if (recipeError) throw recipeError;

      // 2. Sync with menu_items
      if (newStatus) {
        // Fetch fresh copy to ensure all fields are current (after our update)
        const { data: recipe, error: fetchErr } = await supabase
          .from('recipes')
          .select('*')
          .eq('id', recipeId)
          .single();

        if (fetchErr) throw fetchErr;

        if (recipe) {
          // Autocalcular platos_estimados si es elaboración por peso con gramaje de ración definido
          if (recipe.yield_scenario === 'weight' && Number(recipe.serving_weight_g) > 0 && Number(recipe.net_yield) > 0) {
            const autoPlatos = computePlatosPerBatch(recipe.net_yield, recipe.serving_weight_g);
            if (Number(recipe.platos_estimados || 0) !== autoPlatos) {
              await supabase.from('recipes').update({ platos_estimados: autoPlatos }).eq('id', recipeId);
            }
          }

          const saleCost = Number(computeRecipeSaleCost(recipe).toFixed(4));

          // Check if a base item (multiplier 1) already exists for this recipe
          const { data: existing } = await supabase
            .from('menu_items')
            .select('id')
            .eq('recipe_id', recipeId)
            .eq('quantity_multiplier', 1)
            .maybeSingle();

          const menuItem = {
            name: recipe.name,
            name_ja: recipe.name_ja || null,
            description: recipe.description || '',
            description_ja: recipe.description_ja || null,
            price: Number(recipe.sale_price || 0),
            cost: saleCost,
            image_url: recipe.image_url || '',
            recipe_id: recipeId,
            menu_category_id: recipe.menu_category_id || null,
            quantity_multiplier: 1,
            allergens: Array.isArray(recipe.allergens) ? recipe.allergens : [],
            active: true
          };

          if (existing) {
            const { error: updMenuErr } = await supabase.from('menu_items').update(menuItem).eq('id', existing.id);
            if (updMenuErr) {
              await supabase.from('recipes').update({ is_published: false }).eq('id', recipeId);
              throw updMenuErr;
            }
          } else {
            let defaultTaxCat = 'food_standard';
            if (recipe.menu_category_id) {
              const { data: catRow } = await supabase
                .from('menu_categories')
                .select('default_tax_category')
                .eq('id', recipe.menu_category_id)
                .maybeSingle();
              if (catRow?.default_tax_category) defaultTaxCat = catRow.default_tax_category;
            }
            const { error: insMenuErr } = await supabase.from('menu_items').insert([{
              ...menuItem,
              tax_category: defaultTaxCat,
              tax_rate_pct: defaultTaxCat === 'general_21' ? 21 : 10,
            }]);
            if (insMenuErr) {
              await supabase.from('recipes').update({ is_published: false }).eq('id', recipeId);
              throw insMenuErr;
            }
          }
        }
      } else {
        // Unpublish: remove ALL variants from menu_items
        const { error: deleteErr } = await supabase.from('menu_items').delete().eq('recipe_id', recipeId);
        if (deleteErr) throw deleteErr;
      }

      // Invalidar caché local IndexedDB del TPV para que /pos refleje el cambio al instante
      await idbSet(OFFLINE_KEYS.MENU_ITEMS, null);

      return { success: true };
    } catch (err) {
      console.error("❌ [Supabase Toggle Error]", err);
      return { success: false, error: err.message };
    }
  }

  // Delete a recipe
  async function deleteRecipe(id) {
    try {
      const { error: supError } = await supabase
        .from('recipes')
        .delete()
        .eq('id', id)
        
      if (supError) throw supError
      return { success: true }
    } catch (err) {
      console.error("❌ [Supabase Delete Error]", err);
      return { success: false, error: err.message }
    }
  }

  // Duplicate a recipe + all recipe_ingredients atomically via RPC (always hidden in TPV)
  async function duplicateRecipe(sourceRecipeId, newName) {
    try {
      const { data, error: rpcError } = await supabase.rpc('duplicate_recipe', {
        p_source_recipe_id: sourceRecipeId,
        p_new_name: newName,
      });

      if (rpcError) throw rpcError;
      if (!data?.ok || !data?.recipe) {
        throw new Error('La base de datos no devolvió la ficha duplicada.');
      }

      const cloned = {
        ...data.recipe,
        unit_name: data.recipe.unit_name || 'ud',
        cost_per_portion: parseFloat(data.recipe.cost_per_portion || 0),
      };

      await fetchRecipes();
      return {
        success: true,
        recipe: cloned,
        ingredientsCount: Number(data.ingredients_count || 0),
      };
    } catch (err) {
      console.error('❌ [Supabase Duplicate Error]', err);
      return { success: false, error: err?.message || 'Error al duplicar la ficha.' };
    }
  }

  return { recipes, loading, error, deleteRecipe, duplicateRecipe, fetchRecipes, togglePublish }
}
