import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabaseClient';
import { OFFLINE_KEYS, idbGet, idbSet } from '../lib/offlineStore';

export function computeLiveSessionMetrics(session, orders = []) {
  if (!session) {
    return {
      cash_sales: 0,
      bizum_sales: 0,
      card_sales: 0,
      total_sales: 0,
      tickets_count: 0,
      cash_in: 0,
      cash_out: 0,
      expected_cash: 0,
    };
  }

  const openedMs = new Date(session.opened_at).getTime();
  const closedMs = session.closed_at ? new Date(session.closed_at).getTime() : Date.now();

  let cashSales = 0;
  let bizumSales = 0;
  let cardSales = 0;
  let ticketsCount = 0;

  for (const o of orders) {
    if (!['completed', 'paid', 'delivered', 'finalizado'].includes(o.status)) continue;
    const t = new Date(o.sold_at || o.created_at).getTime();
    if (Number.isNaN(t) || t < openedMs || t > closedMs) continue;

    // Fase 2: sumar exactamente desde payments_summary (pagos múltiples/mixtos) si existe
    const summary = Array.isArray(o.payments_summary) && o.payments_summary.length > 0
      ? o.payments_summary
      : null;

    if (summary) {
      for (const pay of summary) {
        const pAmt = Number(pay?.amount || 0);
        if (pAmt <= 0) continue;
        const pm = String(pay?.method || '').toLowerCase();
        if (pm === 'cash' || pm === 'efectivo') cashSales += pAmt;
        else if (pm === 'bizum') bizumSales += pAmt;
        else cardSales += pAmt;
      }
    } else {
      const amt = Number(o.total || 0);
      const pm = String(o.payment_method || '').toLowerCase();
      if (pm === 'cash' || pm === 'efectivo') cashSales += amt;
      else if (pm === 'bizum') bizumSales += amt;
      else cardSales += amt;
    }
    ticketsCount += 1;
  }

  const openingFloat = Number(session.opening_float || 0);
  const cashIn = Number(session.cash_in || 0);
  const cashOut = Number(session.cash_out || 0);
  const expectedCash = Math.round((openingFloat + cashSales + cashIn - cashOut) * 100) / 100;
  const totalSales = Math.round((cashSales + bizumSales + cardSales) * 100) / 100;

  return {
    cash_sales: Math.round(cashSales * 100) / 100,
    bizum_sales: Math.round(bizumSales * 100) / 100,
    card_sales: Math.round(cardSales * 100) / 100,
    total_sales: totalSales,
    tickets_count: ticketsCount,
    cash_in: Math.round(cashIn * 100) / 100,
    cash_out: Math.round(cashOut * 100) / 100,
    expected_cash: expectedCash,
  };
}

export function useCashRegister() {
  const [openSession, setOpenSession] = useState(null);
  const [closedSessions, setClosedSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const fetchSessions = useCallback(async () => {
    try {
      // Hidratar inmediatamente desde IndexedDB para supervivencia offline
      const [cachedOpen, cachedClosed] = await Promise.all([
        idbGet(OFFLINE_KEYS.CASH_OPEN_SESSION, null),
        idbGet(OFFLINE_KEYS.CASH_CLOSED_SESSIONS, []),
      ]);
      if (cachedOpen) setOpenSession((prev) => prev || cachedOpen);
      if (Array.isArray(cachedClosed) && cachedClosed.length > 0) {
        setClosedSessions((prev) => (prev.length === 0 ? cachedClosed : prev));
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        return;
      }

      const { data, error } = await supabase
        .from('cash_register_sessions')
        .select('*')
        .order('opened_at', { ascending: false })
        .limit(50);

      if (error) throw error;
      const list = data || [];
      const open = list.find(s => s.status === 'open') || null;
      const closed = list.filter(s => s.status === 'closed');
      setOpenSession(open);
      setClosedSessions(closed);
      idbSet(OFFLINE_KEYS.CASH_OPEN_SESSION, open);
      idbSet(OFFLINE_KEYS.CASH_CLOSED_SESSIONS, closed);
    } catch (err) {
      console.warn('⚠️ [CashRegister] Fallback caché offline:', err?.message || err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSessions();

    const ch = supabase
      .channel('public:cash_register_sessions')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'cash_register_sessions' }, () => {
        fetchSessions();
      })
      .subscribe();

    return () => {
      supabase.removeChannel(ch);
    };
  }, [fetchSessions]);

  const startSession = useCallback(async ({ openingFloat = 0, notes = '', staff = null }) => {
    setSaving(true);
    try {
      const floatVal = Math.max(0, Number(openingFloat) || 0);
      const { data, error } = await supabase
        .from('cash_register_sessions')
        .insert([{
          status: 'open',
          opened_at: new Date().toISOString(),
          opening_float: floatVal,
          expected_cash: floatVal,
          movements: [],
          notes: notes?.trim() || null,
          opened_by_id: staff?.id || null,
          opened_by_name: staff?.name || null,
        }])
        .select()
        .single();

      if (error) throw error;
      setOpenSession(data);
      return { success: true, data };
    } catch (err) {
      return { success: false, error: err.message };
    } finally {
      setSaving(false);
    }
  }, []);

  const registerMovement = useCallback(async (session, { type, amount, concept, staff = null }) => {
    if (!session?.id) return { success: false, error: 'No hay caja abierta' };
    const amt = Math.max(0, Number(amount) || 0);
    if (amt <= 0) return { success: false, error: 'Importe inválido' };

    setSaving(true);
    try {
      const prevMovs = Array.isArray(session.movements) ? session.movements : [];
      const nextMov = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type: type === 'out' ? 'out' : 'in',
        amount: amt,
        concept: concept?.trim() || (type === 'out' ? 'Retirada efectivo' : 'Ingreso efectivo'),
        at: new Date().toISOString(),
        staff_id: staff?.id || null,
        staff_name: staff?.name || null,
      };
      const nextMovs = [...prevMovs, nextMov];
      const nextCashIn = nextMovs.filter(m => m.type === 'in').reduce((s, m) => s + Number(m.amount || 0), 0);
      const nextCashOut = nextMovs.filter(m => m.type === 'out').reduce((s, m) => s + Number(m.amount || 0), 0);

      const { data, error } = await supabase
        .from('cash_register_sessions')
        .update({
          movements: nextMovs,
          cash_in: Math.round(nextCashIn * 100) / 100,
          cash_out: Math.round(nextCashOut * 100) / 100,
          updated_at: new Date().toISOString(),
        })
        .eq('id', session.id)
        .select()
        .single();

      if (error) throw error;
      setOpenSession(data);
      return { success: true, data };
    } catch (err) {
      return { success: false, error: err.message };
    } finally {
      setSaving(false);
    }
  }, []);

  const closeCurrentSession = useCallback(async (session, orders, { countedCash, notes = '', staff = null }) => {
    if (!session?.id) return { success: false, error: 'No hay caja abierta' };
    setSaving(true);
    try {
      const closedAt = new Date().toISOString();
      const metrics = computeLiveSessionMetrics({ ...session, closed_at: closedAt }, orders);
      const counted = Math.max(0, Number(countedCash) || 0);
      const discrepancy = Math.round((counted - metrics.expected_cash) * 100) / 100;

      const { data, error } = await supabase
        .from('cash_register_sessions')
        .update({
          status: 'closed',
          closed_at: closedAt,
          cash_sales: metrics.cash_sales,
          bizum_sales: metrics.bizum_sales,
          card_sales: metrics.card_sales,
          cash_in: metrics.cash_in,
          cash_out: metrics.cash_out,
          expected_cash: metrics.expected_cash,
          counted_cash: counted,
          discrepancy,
          total_sales: metrics.total_sales,
          tickets_count: metrics.tickets_count,
          notes: notes?.trim() || session.notes || null,
          closed_by_id: staff?.id || null,
          closed_by_name: staff?.name || null,
          updated_at: closedAt,
        })
        .eq('id', session.id)
        .select()
        .single();

      if (error) throw error;
      setOpenSession(null);
      setClosedSessions(prev => [data, ...prev]);
      return { success: true, data };
    } catch (err) {
      return { success: false, error: err.message };
    } finally {
      setSaving(false);
    }
  }, []);

  return {
    openSession,
    closedSessions,
    loading,
    saving,
    startSession,
    registerMovement,
    closeCurrentSession,
    refreshSessions: fetchSessions,
  };
}
