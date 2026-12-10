import { useState, useEffect, useCallback, useMemo } from 'react';
import { supabase } from '../lib/supabaseClient';
import { OFFLINE_KEYS, idbGet, idbSet } from '../lib/offlineStore';

const localDayStr = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function useReservations() {
  const [reservations, setReservations] = useState([]);
  const [loading, setLoading] = useState(true);

  const fetchReservations = useCallback(async (silent = false) => {
    try {
      if (!silent) setLoading(true);
      const cached = await idbGet(OFFLINE_KEYS.RESERVATIONS_CACHE, null);
      if (Array.isArray(cached) && cached.length > 0 && !silent) {
        setReservations(cached);
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) return;

      // Cargar desde inicio de hoy en adelante (+ últimos 2 días) para rendimiento óptimo
      const start = new Date();
      start.setDate(start.getDate() - 1);
      start.setHours(0, 0, 0, 0);

      const { data, error } = await supabase
        .from('reservations')
        .select('*')
        .gte('reserved_at', start.toISOString())
        .order('reserved_at', { ascending: true });

      if (error) throw error;
      const list = data || [];
      setReservations(list);
      await idbSet(OFFLINE_KEYS.RESERVATIONS_CACHE, list);
    } catch (err) {
      console.warn('⚠️ [useReservations] Fallback a caché local:', err?.message || err);
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchReservations(false);

    const channel = supabase
      .channel('public:reservations:live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'reservations' }, () => {
        fetchReservations(true);
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [fetchReservations]);

  // Mapa table_ref_id -> reserva confirmada más próxima dentro de [-15 min, +90 min]
  const upcomingSoonByTableId = useMemo(() => {
    const now = Date.now();
    const minWindow = now - 15 * 60 * 1000;
    const maxWindow = now + 90 * 60 * 1000;
    const map = new Map();

    for (const r of reservations) {
      if (r.status !== 'confirmed' || !r.table_ref_id) continue;
      const ts = new Date(r.reserved_at).getTime();
      if (Number.isNaN(ts)) continue;
      if (ts >= minWindow && ts <= maxWindow) {
        const existing = map.get(r.table_ref_id);
        if (!existing || ts < new Date(existing.reserved_at).getTime()) {
          map.set(r.table_ref_id, r);
        }
      }
    }
    return map;
  }, [reservations]);

  const todayConfirmedCount = useMemo(() => {
    const today = localDayStr(new Date());
    return reservations.filter((r) => {
      if (r.status !== 'confirmed') return false;
      return localDayStr(new Date(r.reserved_at)) === today;
    }).length;
  }, [reservations]);

  const createReservation = async (payload) => {
    const { data, error } = await supabase
      .from('reservations')
      .insert([payload])
      .select()
      .single();
    if (error) return { success: false, error: error.message };
    await fetchReservations(true);
    return { success: true, data };
  };

  const updateReservationStatus = async (id, status, extra = {}) => {
    const { data, error } = await supabase
      .from('reservations')
      .update({ status, ...extra })
      .eq('id', id)
      .select()
      .single();
    if (error) return { success: false, error: error.message };
    await fetchReservations(true);
    return { success: true, data };
  };

  return {
    reservations,
    loading,
    upcomingSoonByTableId,
    todayConfirmedCount,
    fetchReservations,
    createReservation,
    updateReservationStatus,
  };
}
