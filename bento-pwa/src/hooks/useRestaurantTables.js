import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabaseClient';
import { OFFLINE_KEYS, idbGet, idbSet } from '../lib/offlineStore';

export const TABLE_ZONES = [
  { id: 'interior', label: 'Interior' },
  { id: 'terrace', label: 'Terraza' },
  { id: 'bar', label: 'Barra' },
];

export const DEFAULT_FALLBACK_TABLES = [
  { id: 'local-m1', code: 'M1', label: 'Mesa 1', zone: 'interior', seats: 4, sort_order: 10, is_active: true },
  { id: 'local-m2', code: 'M2', label: 'Mesa 2', zone: 'interior', seats: 4, sort_order: 20, is_active: true },
  { id: 'local-m3', code: 'M3', label: 'Mesa 3', zone: 'interior', seats: 4, sort_order: 30, is_active: true },
  { id: 'local-m4', code: 'M4', label: 'Mesa 4', zone: 'interior', seats: 2, sort_order: 40, is_active: true },
  { id: 'local-m5', code: 'M5', label: 'Mesa 5', zone: 'interior', seats: 2, sort_order: 50, is_active: true },
  { id: 'local-m6', code: 'M6', label: 'Mesa 6', zone: 'interior', seats: 2, sort_order: 60, is_active: true },
  { id: 'local-m7', code: 'M7', label: 'Mesa 7', zone: 'interior', seats: 2, sort_order: 70, is_active: true },
  { id: 'local-t1', code: 'T1', label: 'Terraza 1', zone: 'terrace', seats: 4, sort_order: 110, is_active: true },
  { id: 'local-t2', code: 'T2', label: 'Terraza 2', zone: 'terrace', seats: 4, sort_order: 120, is_active: true },
  { id: 'local-t3', code: 'T3', label: 'Terraza 3', zone: 'terrace', seats: 4, sort_order: 130, is_active: true },
  { id: 'local-b1', code: 'B1', label: 'Barra 1', zone: 'bar', seats: 2, sort_order: 210, is_active: true },
  { id: 'local-b2', code: 'B2', label: 'Barra 2', zone: 'bar', seats: 2, sort_order: 220, is_active: true },
  { id: 'local-b3', code: 'B3', label: 'Barra 3', zone: 'bar', seats: 2, sort_order: 230, is_active: true },
];

export function useRestaurantTables({ includeInactive = false } = {}) {
  const [tables, setTables] = useState([]);
  const [loading, setLoading] = useState(true);

  const fetchTables = useCallback(async () => {
    try {
      const cached = await idbGet(OFFLINE_KEYS.RESTAURANT_TABLES, null);
      if (Array.isArray(cached) && cached.length > 0) {
        setTables((prev) => (prev.length === 0 ? cached : prev));
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        if (!cached || cached.length === 0) {
          setTables(DEFAULT_FALLBACK_TABLES);
        }
        return;
      }

      const { data, error } = await supabase
        .from('restaurant_tables')
        .select('*')
        .order('sort_order', { ascending: true })
        .order('label', { ascending: true });

      if (error) throw error;
      const list = Array.isArray(data) && data.length > 0 ? data : DEFAULT_FALLBACK_TABLES;
      setTables(list);
      idbSet(OFFLINE_KEYS.RESTAURANT_TABLES, list);
    } catch (err) {
      console.warn('⚠️ [Tables] Fallback offline:', err?.message || err);
      setTables((prev) => (prev.length > 0 ? prev : DEFAULT_FALLBACK_TABLES));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchTables();

    const ch = supabase
      .channel('public:restaurant_tables')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'restaurant_tables' }, () => {
        fetchTables();
      })
      .subscribe();

    return () => {
      supabase.removeChannel(ch);
    };
  }, [fetchTables]);

  const visibleTables = includeInactive ? tables : tables.filter((t) => t.is_active !== false);

  const addTable = useCallback(async ({ code, label, zone = 'interior', seats = 2 }) => {
    const cleanCode = String(code || '').trim().toUpperCase();
    const cleanLabel = String(label || '').trim();
    if (!cleanCode || !cleanLabel) return { success: false, error: 'Código y nombre son obligatorios' };

    const maxSort = tables
      .filter((t) => t.zone === zone)
      .reduce((m, t) => Math.max(m, Number(t.sort_order) || 0), zone === 'interior' ? 0 : zone === 'terrace' ? 100 : 200);

    const { data, error } = await supabase
      .from('restaurant_tables')
      .insert([{
        code: cleanCode,
        label: cleanLabel,
        zone,
        seats: Math.max(1, Number(seats) || 2),
        sort_order: maxSort + 10,
        is_active: true,
      }])
      .select()
      .single();

    if (error) return { success: false, error: error.message };
    await fetchTables();
    return { success: true, data };
  }, [tables, fetchTables]);

  const updateTable = useCallback(async (id, updates) => {
    const { data, error } = await supabase
      .from('restaurant_tables')
      .update({ ...updates, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select()
      .single();

    if (error) return { success: false, error: error.message };
    await fetchTables();
    return { success: true, data };
  }, [fetchTables]);

  const deleteTable = useCallback(async (id) => {
    const { error } = await supabase.from('restaurant_tables').delete().eq('id', id);
    if (error) return { success: false, error: error.message };
    await fetchTables();
    return { success: true };
  }, [fetchTables]);

  return {
    tables: visibleTables,
    allTables: tables,
    loading,
    refreshTables: fetchTables,
    addTable,
    updateTable,
    deleteTable,
  };
}
