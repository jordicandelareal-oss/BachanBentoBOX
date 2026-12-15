import { useEffect, useState, useCallback } from 'react';
import { supabase } from '../lib/supabaseClient';

// Safari en iOS no soporta la API de Notification — nunca usar directamente.
const hasNotificationAPI = typeof Notification !== 'undefined';

export function useOrderNotifications(isMaster) {
  const [incomingOrders, setIncomingOrders] = useState([]);

  const dismissIncomingOrder = useCallback((orderId) => {
    setIncomingOrders((prev) => prev.filter((o) => o.id !== orderId));
  }, []);

  const clearIncomingOrders = useCallback(() => {
    setIncomingOrders([]);
  }, []);

  useEffect(() => {
    if (!isMaster) return;

    const playGong = () => {
      try {
        const AudioContext = window.AudioContext || window.webkitAudioContext;
        if (!AudioContext) return;
        const ctx = new AudioContext();
        if (ctx.state === 'suspended') {
          ctx.resume().catch(() => {});
        }

        const osc = ctx.createOscillator();
        const gain = ctx.createGain();

        osc.connect(gain);
        gain.connect(ctx.destination);

        // Campana / Gong suave de cocina
        osc.type = 'sine';
        osc.frequency.setValueAtTime(523.25, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(196, ctx.currentTime + 1.2);

        gain.gain.setValueAtTime(0, ctx.currentTime);
        gain.gain.linearRampToValueAtTime(0.45, ctx.currentTime + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 1.4);

        osc.start(ctx.currentTime);
        osc.stop(ctx.currentTime + 1.4);
      } catch (e) {
        console.warn('No se pudo reproducir el aviso sonoro:', e);
      }
    };

    const channel = supabase
      .channel('public:orders:notifications')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'orders', filter: 'status=eq.pending' }, (payload) => {
        const row = payload?.new;
        if (!row) return;
        const tableStr = String(row.table_id || '');
        const isExternalGuestOrder =
          row.status === 'pending' &&
          (tableStr.includes('Web') || tableStr.includes('QR') || String(row.order_ref || '').startsWith('QR-') || String(row.order_ref || '').startsWith('WEB-'));

        if (!isExternalGuestOrder) return;

        playGong();

        // Banner no bloqueante dentro de la app (reemplaza el antiguo window.alert)
        setIncomingOrders((prev) => {
          if (prev.some((item) => item.id === row.id)) return prev;
          return [
            {
              id: row.id,
              customerName: row.customer_name || 'Cliente QR',
              tableLabel: row.table_id || 'Carta QR',
              total: Number(row.total || 0),
              itemsCount: Array.isArray(row.items)
                ? row.items.reduce((acc, it) => acc + Number(it.quantity || 1), 0)
                : 0,
              notes: row.notes || '',
              receivedAt: new Date().toISOString(),
            },
            ...prev,
          ].slice(0, 4);
        });

        // Notificación nativa opcional si el usuario ya concedió permisos
        if (hasNotificationAPI && Notification.permission === 'granted') {
          try {
            new Notification('¡Nuevo Pedido QR / Web!', {
              body: `${row.table_id || 'Carta'} · ${row.customer_name || 'Cliente'} (${Number(row.total || 0).toFixed(2)} €)`,
              icon: '/logo-bachan-teishoku.png',
            });
          } catch {
            // ignorar en navegadores que restrinjan Notification en contexto actual
          }
        }
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [isMaster]);

  return {
    incomingOrders,
    dismissIncomingOrder,
    clearIncomingOrders,
  };
}
