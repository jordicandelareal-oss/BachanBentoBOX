import { useState, useEffect, useCallback } from 'react'
import { supabase } from '../lib/supabaseClient'

export function useProviders() {
  const [providers, setProviders] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  const fetchProviders = useCallback(async () => {
    try {
      setLoading(true)
      const [provRes, kpiRes] = await Promise.all([
        supabase
          .from('providers')
          .select(`
            *,
            ingredients:ingredients(count)
          `)
          .order('name'),
        supabase
          .from('v_provider_kpis_summary')
          .select('*')
      ])

      if (provRes.error) throw provRes.error

      const kpiByProviderId = Object.fromEntries(
        (kpiRes.data || []).map(k => [k.provider_id, k])
      )

      const mapped = (provRes.data || []).map(p => {
        const kpi = kpiByProviderId[p.id] || {}
        return {
          ...p,
          ingredients_count: p.ingredients?.[0]?.count ?? kpi.ingredients_count ?? 0,
          low_stock_count: Number(kpi.low_stock_count || 0),
          restock_30d_cost: Number(kpi.restock_30d_cost || 0),
          avg_price_variation_pct: Number(kpi.avg_price_variation_pct || 0),
          price_changes_count: Number(kpi.price_changes_count || 0),
        }
      })

      setProviders(mapped)
      setError(null)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchProviders()
  }, [fetchProviders])

  const addProvider = useCallback(async (fields) => {
    try {
      const { data, error } = await supabase
        .from('providers')
        .insert([fields])
        .select()
        .single()

      if (error) throw error
      setProviders(prev =>
        [...prev, {
          ...data,
          ingredients_count: 0,
          low_stock_count: 0,
          restock_30d_cost: 0,
          avg_price_variation_pct: 0,
          price_changes_count: 0,
        }].sort((a, b) => a.name.localeCompare(b.name))
      )
      return { success: true, data }
    } catch (err) {
      return { success: false, error: err.message }
    }
  }, [])

  const fetchProviderDetails = useCallback(async (providerId, { windowDays = 30, savingsMinPct = 1 } = {}) => {
    try {
      const [
        provRes,
        ingRes,
        kpiRes,
        histRes,
        restockRes,
        allIngRes,
        allProvRes
      ] = await Promise.all([
        supabase
          .from('providers')
          .select('*')
          .eq('id', providerId)
          .single(),
        supabase
          .from('ingredients')
          .select(`
            id, name, purchase_price, purchase_format, net_cost_per_unit, cost_per_unit,
            waste_percentage, calculation_type, stock, min_stock, max_stock, provider_id,
            categories:category_id(name)
          `)
          .eq('provider_id', providerId)
          .order('name'),
        supabase
          .from('v_provider_kpis_summary')
          .select('*')
          .eq('provider_id', providerId)
          .maybeSingle(),
        supabase
          .from('ingredient_price_history')
          .select(`
            id, ingredient_id, provider_id, old_purchase_price, new_purchase_price,
            old_net_cost, new_net_cost, variation_percent, changed_at,
            ingredient:ingredients(name, calculation_type)
          `)
          .eq('provider_id', providerId)
          .order('changed_at', { ascending: false })
          .limit(25),
        supabase
          .from('stock_restock_logs')
          .select(`
            id, ingredient_id, provider_id, quantity_added, unit_cost, total_cost, created_at,
            ingredient:ingredients(name, calculation_type)
          `)
          .eq('provider_id', providerId)
          .order('created_at', { ascending: false })
          .limit(200),
        supabase
          .from('ingredients')
          .select('id, name, provider_id, provider, purchase_price, purchase_format, net_cost_per_unit, cost_per_unit, calculation_type')
          .order('name'),
        supabase
          .from('providers')
          .select('id, name')
      ])

      if (provRes.error) throw provRes.error
      if (ingRes.error) throw ingRes.error

      const provider = provRes.data
      const linkedList = ingRes.data || []
      const kpiSummary = kpiRes.data || null
      const priceHistory = histRes.data || []
      const restockLogs = restockRes.data || []
      const allIngredients = allIngRes.data || []
      const allProviders = allProvRes.data || []

      const linkedIds = linkedList.map(i => i.id)
      const providerNameMap = Object.fromEntries(allProviders.map(pr => [pr.id, pr.name]))

      // Detectar oportunidades de ahorro: historial de otros proveedores o insumos equivalentes más baratos
      let otherProviderHistory = []
      if (linkedIds.length > 0) {
        const { data: altHist } = await supabase
          .from('ingredient_price_history')
          .select('ingredient_id, provider_id, new_net_cost, changed_at')
          .in('ingredient_id', linkedIds)
          .neq('provider_id', providerId)
          .order('changed_at', { ascending: false })
          .limit(100)
        otherProviderHistory = altHist || []
      }

      const savingsMap = new Map()
      const normName = (s) => (s || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')

      const savingsFactor = 1 - Math.max(Number(savingsMinPct) || 0, 0) / 100
      for (const ing of linkedList) {
        const currentNet = Number(ing.net_cost_per_unit || ing.cost_per_unit || 0)
        if (currentNet <= 0) continue

        for (const h of otherProviderHistory) {
          if (h.ingredient_id !== ing.id || !h.provider_id) continue
          const altNet = Number(h.new_net_cost || 0)
          if (altNet > 0 && altNet < currentNet * savingsFactor) {
            const existing = savingsMap.get(ing.id)
            if (!existing || altNet < existing.alt_net_cost) {
              savingsMap.set(ing.id, {
                ingredient_id: ing.id,
                ingredient_name: ing.name,
                current_net_cost: currentNet,
                alt_provider_name: providerNameMap[h.provider_id] || 'Otro proveedor',
                alt_net_cost: altNet,
                savings_pct: ((currentNet - altNet) / currentNet) * 100,
                unit_label: ing.calculation_type === 'unidad' ? '€/ud' : '€/kg',
                source: 'Historial',
              })
            }
          }
        }

        const targetKey = normName(ing.name)
        for (const other of allIngredients) {
          if (other.id === ing.id || !other.provider_id || other.provider_id === providerId) continue
          if (normName(other.name) !== targetKey) continue
          const altNet = Number(other.net_cost_per_unit || other.cost_per_unit || 0)
          if (altNet > 0 && altNet < currentNet * savingsFactor) {
            const existing = savingsMap.get(ing.id)
            if (!existing || altNet < existing.alt_net_cost) {
              savingsMap.set(ing.id, {
                ingredient_id: ing.id,
                ingredient_name: ing.name,
                current_net_cost: currentNet,
                alt_provider_name: providerNameMap[other.provider_id] || other.provider || 'Otro proveedor',
                alt_net_cost: altNet,
                savings_pct: ((currentNet - altNet) / currentNet) * 100,
                unit_label: ing.calculation_type === 'unidad' ? '€/ud' : '€/kg',
                source: 'Catálogo',
              })
            }
          }
        }
      }

      const lowStockIngredients = linkedList
        .filter(i => Number(i.min_stock || 0) > 0 && Number(i.stock || 0) <= Number(i.min_stock || 0))
        .map(i => {
          const stock = Number(i.stock || 0)
          const minStock = Number(i.min_stock || 0)
          const maxStock = Number(i.max_stock || 0)
          const suggestedQty = Math.max(maxStock - stock, minStock - stock, 0)
          return {
            ...i,
            suggested_restock: suggestedQty,
            unit_short: i.calculation_type === 'unidad' ? 'ud' : 'g',
          }
        })

      const availableToLink = allIngredients.filter(i => i.provider_id !== providerId)

      const cleanWindowDays = Math.max(1, Math.round(Number(windowDays) || 30))
      const windowCutoffMs = Date.now() - cleanWindowDays * 24 * 60 * 60 * 1000
      const windowRestockCost = cleanWindowDays === 30
        ? Number(kpiSummary?.restock_30d_cost || 0)
        : restockLogs
            .filter(l => l.created_at && new Date(l.created_at).getTime() >= windowCutoffMs)
            .reduce((sum, l) => sum + Number(l.total_cost || 0), 0)

      const kpis = {
        window_days: cleanWindowDays,
        restock_30d_cost: windowRestockCost,
        restock_month_cost: Number(kpiSummary?.restock_month_cost || 0),
        restock_total_cost: Number(kpiSummary?.restock_total_cost || 0),
        low_stock_count: lowStockIngredients.length,
        avg_price_variation_pct: Number(kpiSummary?.avg_price_variation_pct || 0),
        price_changes_count: Number(kpiSummary?.price_changes_count || 0),
      }

      return {
        success: true,
        provider,
        ingredients: linkedList,
        kpis,
        lowStockIngredients,
        priceHistory,
        restockLogs,
        savingsOpportunities: Array.from(savingsMap.values()).sort((a, b) => b.savings_pct - a.savings_pct),
        availableToLink,
      }
    } catch (err) {
      return { success: false, error: err.message }
    }
  }, [])

  const updateProvider = useCallback(async (providerId, fields) => {
    try {
      const { data, error } = await supabase
        .from('providers')
        .update(fields)
        .eq('id', providerId)
        .select()
        .single()

      if (error) throw error
      setProviders(prev => prev.map(p => p.id === providerId ? { ...p, ...data } : p))
      return { success: true, data }
    } catch (err) {
      return { success: false, error: err.message }
    }
  }, [])

  const updateIngredientPricing = useCallback(async (ingredientId, { purchase_price, purchase_format }) => {
    try {
      const payload = {
        purchase_price: Number(purchase_price) || 0,
        last_updated: new Date().toISOString(),
      }
      if (purchase_format !== undefined && purchase_format !== '' && Number(purchase_format) > 0) {
        payload.purchase_format = Number(purchase_format)
      }

      const { data, error } = await supabase
        .from('ingredients')
        .update(payload)
        .eq('id', ingredientId)
        .select(`
          id, name, purchase_price, purchase_format, net_cost_per_unit, cost_per_unit,
          waste_percentage, calculation_type, stock, min_stock, max_stock, provider_id,
          categories:category_id(name)
        `)
        .single()

      if (error) throw error
      return { success: true, data }
    } catch (err) {
      return { success: false, error: err.message }
    }
  }, [])

  const linkIngredientToProvider = useCallback(async (ingredientId, providerId, providerName) => {
    try {
      const { data, error } = await supabase
        .from('ingredients')
        .update({ provider_id: providerId, provider: providerName })
        .eq('id', ingredientId)
        .select('id')
        .single()

      if (error) throw error
      return { success: true, data }
    } catch (err) {
      return { success: false, error: err.message }
    }
  }, [])

  const unlinkIngredientFromProvider = useCallback(async (ingredientId) => {
    try {
      const { data, error } = await supabase
        .from('ingredients')
        .update({ provider_id: null, provider: null })
        .eq('id', ingredientId)
        .select('id')
        .single()

      if (error) throw error
      return { success: true, data }
    } catch (err) {
      return { success: false, error: err.message }
    }
  }, [])

  const deleteProvider = useCallback(async (providerId) => {
    try {
      const { error } = await supabase
        .from('providers')
        .delete()
        .eq('id', providerId)

      if (error) throw error
      setProviders(prev => prev.filter(p => p.id !== providerId))
      return { success: true }
    } catch (err) {
      return { success: false, error: err.message }
    }
  }, [])

  return {
    providers,
    loading,
    error,
    fetchProviders,
    addProvider,
    updateProvider,
    fetchProviderDetails,
    updateIngredientPricing,
    linkIngredientToProvider,
    unlinkIngredientFromProvider,
    deleteProvider,
  }
}
