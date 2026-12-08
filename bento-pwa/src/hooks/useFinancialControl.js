import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabaseClient';
import { DEFAULT_FINANCIAL_SETTINGS } from '../lib/financialModel';

export function useFinancialControl() {
  const [settings, setSettings] = useState(DEFAULT_FINANCIAL_SETTINGS);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const fetchFinancialData = useCallback(async () => {
    try {
      const [fsRes, histRes] = await Promise.all([
        supabase
          .from('financial_settings')
          .select('*')
          .eq('id', 1)
          .maybeSingle(),
        supabase
          .from('financial_model_history')
          .select('*')
          .order('changed_at', { ascending: false })
          .limit(40),
      ]);

      if (!fsRes.error && fsRes.data) {
        setSettings({ ...DEFAULT_FINANCIAL_SETTINGS, ...fsRes.data });
      }
      if (!histRes.error && Array.isArray(histRes.data)) {
        setHistory(histRes.data);
      }
    } catch (err) {
      console.error('❌ [FinancialControl] Error cargando configuración financiera:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchFinancialData();

    const fsChan = supabase
      .channel('public:financial_settings')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'financial_settings' }, () => {
        fetchFinancialData();
      })
      .subscribe();

    const histChan = supabase
      .channel('public:financial_model_history')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'financial_model_history' }, () => {
        fetchFinancialData();
      })
      .subscribe();

    return () => {
      supabase.removeChannel(fsChan);
      supabase.removeChannel(histChan);
    };
  }, [fetchFinancialData]);

  const saveFinancialSettings = useCallback(async (nextFields, note = '') => {
    setSaving(true);
    try {
      const payload = {
        active_model: nextFields.active_model || 'M1',
        active_scenario: nextFields.active_scenario || 'neutral',
        monthly_fixed_costs: Number(nextFields.monthly_fixed_costs) || 0,
        fixed_costs_breakdown: Array.isArray(nextFields.fixed_costs_breakdown)
          ? nextFields.fixed_costs_breakdown
          : DEFAULT_FINANCIAL_SETTINGS.fixed_costs_breakdown,
        owner_target_net_salary: Number(nextFields.owner_target_net_salary) || 0,
        irpf_provision_pct: Number(nextFields.irpf_provision_pct ?? 20),
        operational_days_month: Math.max(1, Math.round(Number(nextFields.operational_days_month) || 22)),
        target_avg_ticket: Number(nextFields.target_avg_ticket) || 22.88,
        target_food_cost_pct: Number(nextFields.target_food_cost_pct ?? 28.65),
        extra_packaging_pct: Number(nextFields.extra_packaging_pct || 0),
        card_fee_pct: Number(nextFields.card_fee_pct ?? 1),
        delivery_commission_pct: Number(nextFields.delivery_commission_pct ?? 30),
        target_delivery_mix_pct: Number(nextFields.target_delivery_mix_pct || 0),
        last_change_note: note?.trim() || null,
        updated_at: new Date().toISOString(),
      };

      const { data, error } = await supabase
        .from('financial_settings')
        .update(payload)
        .eq('id', 1)
        .select()
        .single();

      if (error) throw error;
      if (data) setSettings({ ...DEFAULT_FINANCIAL_SETTINGS, ...data });
      await fetchFinancialData();
      return { success: true, data };
    } catch (err) {
      return { success: false, error: err.message };
    } finally {
      setSaving(false);
    }
  }, [fetchFinancialData]);

  return {
    settings,
    history,
    loading,
    saving,
    saveFinancialSettings,
    refreshFinancial: fetchFinancialData,
  };
}
