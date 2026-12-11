import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  getCustomers,
  createCustomer,
  updateCustomer,
  deleteCustomer,
  checkBirthdayStatus,
  syncCustomersFromOrders,
} from '../lib/customerService';
import { supabase } from '../lib/supabaseClient';

const EMPTY_STATS = {
  ordersCount: 0,
  totalSpent: 0,
  averageTicket: 0,
  lastOrderDate: null,
  topDishes: [],
  calculatedFavorite: null,
  favoriteDish: null,
  orders: [],
};

export function useCustomers() {
  const [customers, setCustomers] = useState([]);
  const [statsByCustomerId, setStatsByCustomerId] = useState({});
  const [totalOrdersRevenue, setTotalOrdersRevenue] = useState(0);
  const [totalOrdersCount, setTotalOrdersCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      // Agregación server-side en PostgreSQL (sin descargar SELECT * FROM orders ni tope de 1.000 filas)
      const [custRes, statsRes] = await Promise.all([
        getCustomers(),
        supabase.rpc('get_customers_with_stats'),
      ]);

      if (custRes.data) {
        setCustomers(custRes.data);
      }

      if (!statsRes.error && statsRes.data?.ok) {
        setStatsByCustomerId(statsRes.data.statsByCustomerId || {});
        setTotalOrdersRevenue(Number(statsRes.data.totalOrdersRevenue || 0));
        setTotalOrdersCount(Number(statsRes.data.totalOrdersCount || 0));
      }
    } catch (err) {
      console.error('Error in useCustomers loadData:', err);
      setError(err.message || 'Error cargando datos de clientes');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const addCustomer = async (data) => {
    const res = await createCustomer(data);
    if (res.success) {
      await loadData();
    }
    return res;
  };

  const editCustomer = async (id, data) => {
    const res = await updateCustomer(id, data);
    if (res.success) {
      await loadData();
    }
    return res;
  };

  const removeCustomer = async (id) => {
    const res = await deleteCustomer(id);
    if (res.success) {
      await loadData();
    }
    return res;
  };

  // Enriched customers with server-aggregated consumption stats & birthday status
  const enrichedCustomers = useMemo(() => {
    return customers.map((cust) => {
      const serverStats = statsByCustomerId[cust.id];
      const stats = serverStats
        ? {
            ...EMPTY_STATS,
            ...serverStats,
            ordersCount: Number(serverStats.ordersCount || 0),
            totalSpent: Number(serverStats.totalSpent || 0),
            averageTicket: Number(serverStats.averageTicket || 0),
            topDishes: Array.isArray(serverStats.topDishes) ? serverStats.topDishes : [],
            orders: [],
          }
        : EMPTY_STATS;
      const birthdayStatus = checkBirthdayStatus(cust.birthday);
      return {
        ...cust,
        stats,
        birthdayStatus,
      };
    });
  }, [customers, statsByCustomerId]);

  // General summary statistics
  const summary = useMemo(() => {
    const totalCustomers = enrichedCustomers.length;
    const vipCount = enrichedCustomers.filter(
      (c) => c.loyalty_tier === 'vip' || c.loyalty_tier === 'gold'
    ).length;
    const birthdaysSoon = enrichedCustomers.filter(
      (c) => c.birthdayStatus.isToday || c.birthdayStatus.isUpcoming
    ).length;
    const birthdaysToday = enrichedCustomers.filter((c) => c.birthdayStatus.isToday).length;
    const totalRevenueFromCustomers = enrichedCustomers.reduce(
      (acc, c) => acc + (c.stats?.totalSpent || 0),
      0
    );

    return {
      totalCustomers,
      vipCount,
      birthdaysSoon,
      birthdaysToday,
      totalOrdersRevenue,
      totalOrdersCount,
      totalRevenueFromCustomers,
    };
  }, [enrichedCustomers, totalOrdersRevenue, totalOrdersCount]);

  // Carga bajo demanda de los últimos 500 tickets solo cuando el usuario pulsa "Sincronizar"
  const syncFromOrders = async () => {
    const { data: recentOrders } = await supabase
      .from('orders')
      .select('id, customer_id, customer_name, customer_phone, total, items, created_at, sold_at')
      .in('status', ['completed', 'paid', 'delivered', 'finalizado'])
      .order('created_at', { ascending: false })
      .limit(500);
    const res = await syncCustomersFromOrders(recentOrders || []);
    await loadData();
    return res;
  };

  return {
    customers: enrichedCustomers,
    rawCustomers: customers,
    orders: { length: totalOrdersCount },
    loading,
    error,
    summary,
    refresh: loadData,
    syncFromOrders,
    addCustomer,
    editCustomer,
    removeCustomer,
  };
}
