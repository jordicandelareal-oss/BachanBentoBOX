import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabaseClient';

/**
 * Gestión general de subcategorías TPV (public.menu_subcategories) con
 * sincronización bidireccional opcional hacia public.subcategories (Insumos)
 * cuando la categoría padre tiene linked_category_id.
 */
export function useMenuSubcategories() {
  const [subcategories, setSubcategories] = useState([]);
  const [loading, setLoading] = useState(false);

  const fetchSubcategories = useCallback(async () => {
    try {
      setLoading(true);
      const { data, error } = await supabase
        .from('menu_subcategories')
        .select('*')
        .order('sort_order', { ascending: true })
        .order('name', { ascending: true });

      if (!error && Array.isArray(data)) {
        setSubcategories(data);
      }
    } catch (err) {
      console.warn('Error fetching menu_subcategories:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSubcategories();
  }, [fetchSubcategories]);

  async function addSubcategory(menuCategory, name) {
    const trimmed = String(name || '').trim();
    if (!trimmed || !menuCategory?.id) {
      return { success: false, error: 'Nombre y categoría requeridos' };
    }

    const siblings = subcategories.filter(
      (s) => String(s.menu_category_id) === String(menuCategory.id)
    );
    const nextOrder =
      siblings.length > 0
        ? Math.max(...siblings.map((s) => Number(s.sort_order) || 0)) + 1
        : 1;

    let linkedSubId = null;
    if (menuCategory.linked_category_id) {
      const { data: existingSub } = await supabase
        .from('subcategories')
        .select('id')
        .eq('category_id', menuCategory.linked_category_id)
        .ilike('name', trimmed)
        .maybeSingle();
      if (existingSub?.id) {
        linkedSubId = existingSub.id;
      } else {
        const { data: insertedSub } = await supabase
          .from('subcategories')
          .insert([{ category_id: menuCategory.linked_category_id, name: trimmed, sort_order: nextOrder }])
          .select('id')
          .single();
        linkedSubId = insertedSub?.id || null;
      }
    }

    const { data, error } = await supabase
      .from('menu_subcategories')
      .insert([{
        menu_category_id: menuCategory.id,
        linked_subcategory_id: linkedSubId,
        name: trimmed,
        sort_order: nextOrder,
        is_active: true,
      }])
      .select()
      .single();

    if (error) return { success: false, error: error.message };
    setSubcategories((prev) =>
      [...prev, data].sort((a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0))
    );
    return { success: true, data };
  }

  async function updateSubcategory(id, updates) {
    const target = subcategories.find((s) => s.id === id);
    if (!target) return { success: false, error: 'Subcategoría no encontrada' };

    setSubcategories((prev) =>
      prev.map((s) => (s.id === id ? { ...s, ...updates } : s))
    );

    const { error } = await supabase
      .from('menu_subcategories')
      .update(updates)
      .eq('id', id);

    if (error) {
      await fetchSubcategories();
      return { success: false, error: error.message };
    }

    // Sincronizar nombre y orden hacia public.subcategories si está vinculada
    if (target.linked_subcategory_id && (updates.name !== undefined || updates.sort_order !== undefined)) {
      const subPatch = {};
      if (updates.name !== undefined) subPatch.name = updates.name;
      if (updates.sort_order !== undefined) subPatch.sort_order = updates.sort_order;
      await supabase
        .from('subcategories')
        .update(subPatch)
        .eq('id', target.linked_subcategory_id);
    }

    return { success: true };
  }

  async function deleteSubcategory(id) {
    setSubcategories((prev) => prev.filter((s) => s.id !== id));
    const { error } = await supabase.from('menu_subcategories').delete().eq('id', id);
    if (error) {
      await fetchSubcategories();
      return { success: false, error: error.message };
    }
    return { success: true };
  }

  async function reorderSubcategories(menuCategoryId, orderedIds) {
    const orderMap = new Map(orderedIds.map((id, idx) => [id, idx + 1]));
    setSubcategories((prev) =>
      prev
        .map((s) =>
          orderMap.has(s.id) ? { ...s, sort_order: orderMap.get(s.id) } : s
        )
        .sort((a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0))
    );

    for (let i = 0; i < orderedIds.length; i++) {
      const sid = orderedIds[i];
      const nextOrder = i + 1;
      await supabase
        .from('menu_subcategories')
        .update({ sort_order: nextOrder })
        .eq('id', sid);
      const target = subcategories.find((s) => s.id === sid);
      if (target?.linked_subcategory_id) {
        await supabase
          .from('subcategories')
          .update({ sort_order: nextOrder })
          .eq('id', target.linked_subcategory_id);
      }
    }
    return { success: true };
  }

  return {
    subcategories,
    loading,
    fetchSubcategories,
    addSubcategory,
    updateSubcategory,
    deleteSubcategory,
    reorderSubcategories,
  };
}
