import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabaseClient';

const sortByOrderThenName = (a, b) => {
  const diff = (Number(a?.sort_order) || 0) - (Number(b?.sort_order) || 0);
  if (diff !== 0) return diff;
  return (a?.name || '').localeCompare(b?.name || '', 'es', { sensitivity: 'base' });
};

export function useIngredientCategories() {
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const fetchCategories = useCallback(async () => {
    try {
      setLoading(true);
      const { data, error: fetchError } = await supabase
        .from('categories')
        .select('id, name, sort_order')
        .order('sort_order', { ascending: true })
        .order('name', { ascending: true });

      if (fetchError) throw fetchError;
      setCategories([...(data || [])].sort(sortByOrderThenName));
      setError(null);
    } catch (err) {
      console.error('Error fetching ingredient categories:', err);
      setError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchCategories();

    const channel = supabase
      .channel('public:ingredient_categories_realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'categories' }, () => {
        fetchCategories();
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [fetchCategories]);

  const reorderCategories = useCallback(async (newOrderList) => {
    if (!Array.isArray(newOrderList) || newOrderList.length === 0) {
      return { success: false, error: 'Lista vacía' };
    }

    const updatedList = newOrderList.map((cat, index) => ({
      ...cat,
      sort_order: index + 1
    }));

    // 1. Actualización optimista inmediata
    setCategories(updatedList);

    // 2. Persistencia en lote en Supabase
    try {
      const results = await Promise.all(
        updatedList.map((cat) =>
          supabase
            .from('categories')
            .update({ sort_order: cat.sort_order })
            .eq('id', cat.id)
        )
      );

      const firstError = results.find((r) => r.error)?.error;
      if (firstError) throw firstError;

      return { success: true, data: updatedList };
    } catch (err) {
      console.error('Error reordering ingredient categories:', err);
      await fetchCategories();
      return { success: false, error: err.message || 'No se pudo guardar el orden' };
    }
  }, [fetchCategories]);

  return { categories, loading, error, fetchCategories, reorderCategories };
}
