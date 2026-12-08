import { useState, useEffect, useCallback } from 'react'
import { supabase } from '../lib/supabaseClient'

export function useRecipes(type = null) {
  const [recipes, setRecipes] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  const typeDep = JSON.stringify(type);

  const fetchRecipes = useCallback(async () => {
    try {
      setLoading(true)
      
      const parsedType = JSON.parse(typeDep);

      const isMaster = localStorage.getItem('bachan_admin_token') === 'BachAn_Master_2026_Secure';
      if (!isMaster) {
        setLoading(false);
        return;
      }
      
      let recipesQuery = supabase
        .from('recipes')
        .select(`
          id, name, recipe_type, cost_per_portion, portions, net_yield, yield_scenario, 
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
        unit_name: recipe.unit?.name || 'ud',
        cost_per_portion: parseFloat(recipe.cost_per_portion || 0)
      }))

      setRecipes(merged)
      setError(null)
    } catch (err) {
      setError(err.message)
      console.error('Error fetching recipes:', err)
    } finally {
      setLoading(false)
    }
  }, [typeDep]);

  useEffect(() => {
    const isMaster = localStorage.getItem('bachan_admin_token') === 'BachAn_Master_2026_Secure';
    
    fetchRecipes()
    
    // Solo activar realtime si es administrador
    if (!isMaster) return;

    // Watch recipes
    const recipesChannel = supabase
      .channel('public:recipes')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'recipes' }, () => fetchRecipes())
      .subscribe()

    // Watch ingredients (price changes)
    const ingredientsChannel = supabase
      .channel('public:ingredients_costs')
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'ingredients' }, () => fetchRecipes())
      .subscribe()

    // Watch recipe items additions/removals
    const riChannel = supabase
      .channel('public:recipe_ingredients_costs')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'recipe_ingredients' }, () => fetchRecipes())
      .subscribe()

    return () => {
      supabase.removeChannel(recipesChannel)
      supabase.removeChannel(ingredientsChannel)
      supabase.removeChannel(riChannel)
    }
  }, [fetchRecipes])

  // Toggle public visibility
  // menuCategoryId: optional, persisted to recipes.menu_category_id when publishing
  async function togglePublish(recipeId, currentStatus, salePrice = null, menuCategoryId = undefined) {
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
          // Check if a base item (multiplier 1) already exists for this recipe
          const { data: existing } = await supabase
            .from('menu_items')
            .select('id')
            .eq('recipe_id', recipeId)
            .eq('quantity_multiplier', 1)
            .maybeSingle();

          const menuItem = {
            name: recipe.name,
            description: recipe.description || '',
            price: Number(recipe.sale_price || 0),
            cost: Number(recipe.cost_per_portion || 0),
            image_url: recipe.image_url || '',
            recipe_id: recipeId,
            menu_category_id: recipe.menu_category_id || null,
            quantity_multiplier: 1,
            allergens: Array.isArray(recipe.allergens) ? recipe.allergens : [],
            active: true
          };

          if (existing) {
            await supabase.from('menu_items').update(menuItem).eq('id', existing.id);
          } else {
            await supabase.from('menu_items').insert([menuItem]);
          }
        }
      } else {
        // Unpublish: remove ALL variants from menu_items
        const { error: deleteErr } = await supabase.from('menu_items').delete().eq('recipe_id', recipeId);
        if (deleteErr) throw deleteErr;
      }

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

  return { recipes, loading, error, deleteRecipe, fetchRecipes, togglePublish }
}
