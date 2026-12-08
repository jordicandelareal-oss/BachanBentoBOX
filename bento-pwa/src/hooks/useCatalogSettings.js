import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabaseClient';

const sortByOrder = (nameField) => (a, b) => {
  const diff = (Number(a?.sort_order) || 0) - (Number(b?.sort_order) || 0);
  if (diff !== 0) return diff;
  return (a?.[nameField] || '').localeCompare(b?.[nameField] || '', 'es', { sensitivity: 'base' });
};

export function useCatalogSettings() {
  const [categories, setCategories] = useState([]);
  const [subcategories, setSubcategories] = useState([]);
  const [prepCategories, setPrepCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const fetchData = useCallback(async () => {
    try {
      const [cats, subs, preps] = await Promise.all([
        supabase.from('categories').select('*').order('sort_order', { ascending: true }).order('name', { ascending: true }),
        supabase.from('subcategories').select('*').order('sort_order', { ascending: true }).order('name', { ascending: true }),
        supabase.from('preparation_categories').select('*').order('sort_order', { ascending: true }).order('Name', { ascending: true })
      ]);

      if (cats.error) throw cats.error;
      if (subs.error) throw subs.error;
      if (preps.error) throw preps.error;

      setCategories([...(cats.data || [])].sort(sortByOrder('name')));
      setSubcategories([...(subs.data || [])].sort(sortByOrder('name')));
      setPrepCategories([...(preps.data || [])].sort(sortByOrder('Name')));
    } catch (err) {
      console.error('Error fetching catalog data:', err);
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();

    const catChannel = supabase.channel('cat-changes')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'categories' }, () => fetchData())
      .subscribe();

    const subChannel = supabase.channel('sub-changes')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'subcategories' }, () => fetchData())
      .subscribe();

    const prepChannel = supabase.channel('prep-changes')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'preparation_categories' }, () => fetchData())
      .subscribe();

    return () => {
      supabase.removeChannel(catChannel);
      supabase.removeChannel(subChannel);
      supabase.removeChannel(prepChannel);
    };
  }, [fetchData]);

  const addItem = async (table, item) => {
    let nextOrder = 1;
    if (table === 'categories') {
      nextOrder = categories.length > 0 ? Math.max(...categories.map(c => Number(c.sort_order) || 0)) + 1 : 1;
    } else if (table === 'preparation_categories') {
      nextOrder = prepCategories.length > 0 ? Math.max(...prepCategories.map(c => Number(c.sort_order) || 0)) + 1 : 1;
    } else if (table === 'subcategories') {
      const siblings = subcategories.filter(s => s.category_id === item.category_id);
      nextOrder = siblings.length > 0 ? Math.max(...siblings.map(s => Number(s.sort_order) || 0)) + 1 : 1;
    }

    const payload = { sort_order: nextOrder, ...item };
    const { error } = await supabase.from(table).insert([payload]);
    if (error) console.error(`Error adding to ${table}:`, error);
    return { success: !error, error };
  };

  const updateItem = async (table, id, fields) => {
    const { error } = await supabase.from(table).update(fields).eq('id', id);
    if (error) console.error(`Error updating ${table}:`, error);
    return { success: !error, error };
  };

  const deleteItem = async (table, id) => {
    const { error } = await supabase.from(table).delete().eq('id', id);
    if (error) console.error(`Error deleting from ${table}:`, error);
    return { success: !error, error };
  };

  const reorderItems = async (table, newOrderList) => {
    if (!Array.isArray(newOrderList) || newOrderList.length === 0) {
      return { success: false };
    }

    const updatedList = newOrderList.map((item, idx) => ({
      ...item,
      sort_order: idx + 1
    }));

    // 1. Actualización optimista inmediata
    if (table === 'categories') {
      setCategories(updatedList);
    } else if (table === 'preparation_categories') {
      setPrepCategories(updatedList);
    } else if (table === 'subcategories') {
      const updatedMap = new Map(updatedList.map(item => [item.id, item]));
      setSubcategories(prev =>
        prev.map(s => updatedMap.get(s.id) || s).sort(sortByOrder('name'))
      );
    }

    // 2. Persistencia en lote en Supabase
    try {
      const results = await Promise.all(
        updatedList.map((item) =>
          supabase.from(table).update({ sort_order: item.sort_order }).eq('id', item.id)
        )
      );
      const firstError = results.find(r => r.error)?.error;
      if (firstError) throw firstError;
      return { success: true, data: updatedList };
    } catch (err) {
      console.error(`Error reordering ${table}:`, err);
      await fetchData();
      return { success: false, error: err.message };
    }
  };

  return { 
    categories, 
    subcategories, 
    prepCategories, 
    loading, 
    error, 
    addItem, 
    updateItem, 
    deleteItem,
    reorderItems,
    refresh: fetchData 
  };
}
