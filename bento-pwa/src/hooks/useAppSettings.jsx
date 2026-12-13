import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import { supabase } from '../lib/supabaseClient';
import { idbGet, idbSet } from '../lib/offlineStore';
import {
  APP_SETTINGS_CACHE_KEY,
  DEFAULT_APP_SETTINGS,
  normalizeAllAppSettings,
  normalizeNavigationConfig,
  normalizeCostingConfig,
  normalizeBusinessConfig,
  normalizeOperationsUxConfig,
  normalizeMrpStockConfig,
  normalizeSecurityConfig,
  normalizeExternalCatalogsConfig,
  normalizeTpvHiddenCategories,
  getOrderedNavItems,
  getOrderedHomeItems,
} from '../lib/appSettingsDefaults';

const AppSettingsContext = createContext(null);

const NORMALIZERS = {
  navigation_config: normalizeNavigationConfig,
  costing_config: normalizeCostingConfig,
  business_config: normalizeBusinessConfig,
  operations_ux_config: normalizeOperationsUxConfig,
  mrp_stock_config: normalizeMrpStockConfig,
  security_config: normalizeSecurityConfig,
  external_catalogs_config: normalizeExternalCatalogsConfig,
  tpv_hidden_categories: normalizeTpvHiddenCategories,
};

function readCachedSettings() {
  try {
    const raw = localStorage.getItem(APP_SETTINGS_CACHE_KEY);
    if (!raw) return normalizeAllAppSettings(DEFAULT_APP_SETTINGS);
    const parsed = JSON.parse(raw);
    return normalizeAllAppSettings(parsed);
  } catch {
    return normalizeAllAppSettings(DEFAULT_APP_SETTINGS);
  }
}

function writeCachedSettings(map) {
  try {
    localStorage.setItem(APP_SETTINGS_CACHE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
  if (map?.tpv_hidden_categories) {
    idbSet('tpv_hidden_categories', map.tpv_hidden_categories);
  }
}

export function AppSettingsProvider({ children }) {
  const [settingsMap, setSettingsMap] = useState(() => readCachedSettings());
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState(null);

  const fetchSettings = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from('app_settings')
        .select('key, value');

      if (error) throw error;

      if (Array.isArray(data) && data.length > 0) {
        const rawMap = {};
        for (const row of data) {
          if (row?.key) rawMap[row.key] = row.value;
        }
        const normalized = normalizeAllAppSettings(rawMap);
        setSettingsMap(normalized);
        writeCachedSettings(normalized);
      }
    } catch (err) {
      console.warn('⚠️ [AppSettings] Fallback a caché local:', err?.message || err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Hidratar respaldo IndexedDB para categorías ocultas del TPV en modo offline
    idbGet('tpv_hidden_categories', null).then((idbHidden) => {
      if (idbHidden && Array.isArray(idbHidden.hiddenIds)) {
        setSettingsMap((prev) => {
          if ((prev.tpv_hidden_categories?.hiddenIds || []).length > 0) return prev;
          return {
            ...prev,
            tpv_hidden_categories: normalizeTpvHiddenCategories(idbHidden),
          };
        });
      }
    });

    fetchSettings();

    const channel = supabase
      .channel('public:app_settings')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'app_settings' },
        () => {
          fetchSettings();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [fetchSettings]);

  const updateSetting = useCallback(async (key, nextValue) => {
    const normalizer = NORMALIZERS[key];
    const cleanValue = normalizer ? normalizer(nextValue) : nextValue;

    setSavingKey(key);
    // Actualización optimista + caché local inmediata (0 parpadeo)
    setSettingsMap(prev => {
      const next = { ...prev, [key]: cleanValue };
      writeCachedSettings(next);
      return next;
    });

    try {
      const { error } = await supabase
        .from('app_settings')
        .upsert(
          { key, value: cleanValue, updated_at: new Date().toISOString() },
          { onConflict: 'key' }
        );

      if (error) throw error;
      return { success: true, value: cleanValue };
    } catch (err) {
      console.error(`❌ [AppSettings] Error guardando ${key}:`, err);
      await fetchSettings();
      return { success: false, error: err.message };
    } finally {
      setSavingKey(null);
    }
  }, [fetchSettings]);

  const resetSetting = useCallback(async (key) => {
    const fallback = DEFAULT_APP_SETTINGS[key];
    if (!fallback) return { success: false, error: 'Clave desconocida' };
    return updateSetting(key, fallback);
  }, [updateSetting]);

  const orderedNavItems = useMemo(
    () => getOrderedNavItems(settingsMap.navigation_config),
    [settingsMap.navigation_config]
  );

  const desktopNavItems = useMemo(
    () => orderedNavItems.filter(item => item.visibleDesktop),
    [orderedNavItems]
  );

  const mobileNavItems = useMemo(
    () => orderedNavItems.filter(item => item.visibleMobile),
    [orderedNavItems]
  );

  const homeMenuItems = useMemo(
    () => getOrderedHomeItems(settingsMap.navigation_config),
    [settingsMap.navigation_config]
  );

  const value = useMemo(() => ({
    settingsMap,
    navigationConfig: settingsMap.navigation_config,
    costingConfig: settingsMap.costing_config,
    businessConfig: settingsMap.business_config,
    operationsUxConfig: settingsMap.operations_ux_config,
    mrpStockConfig: settingsMap.mrp_stock_config,
    securityConfig: settingsMap.security_config,
    externalCatalogsConfig: settingsMap.external_catalogs_config,
    tpvHiddenCategoryIds: settingsMap.tpv_hidden_categories?.hiddenIds || [],
    orderedNavItems,
    desktopNavItems,
    mobileNavItems,
    homeMenuItems,
    loading,
    savingKey,
    updateSetting,
    resetSetting,
    refreshSettings: fetchSettings,
  }), [
    settingsMap,
    orderedNavItems,
    desktopNavItems,
    mobileNavItems,
    homeMenuItems,
    loading,
    savingKey,
    updateSetting,
    resetSetting,
    fetchSettings,
  ]);

  return (
    <AppSettingsContext.Provider value={value}>
      {children}
    </AppSettingsContext.Provider>
  );
}

export function useAppSettings() {
  const ctx = useContext(AppSettingsContext);
  if (ctx) return ctx;

  // Fallback seguro por si algún componente se monta fuera del provider
  const fallback = normalizeAllAppSettings(DEFAULT_APP_SETTINGS);
  return {
    settingsMap: fallback,
    navigationConfig: fallback.navigation_config,
    costingConfig: fallback.costing_config,
    businessConfig: fallback.business_config,
    operationsUxConfig: fallback.operations_ux_config,
    mrpStockConfig: fallback.mrp_stock_config,
    securityConfig: fallback.security_config,
    externalCatalogsConfig: fallback.external_catalogs_config,
    tpvHiddenCategoryIds: fallback.tpv_hidden_categories?.hiddenIds || [],
    orderedNavItems: getOrderedNavItems(fallback.navigation_config),
    desktopNavItems: getOrderedNavItems(fallback.navigation_config).filter(i => i.visibleDesktop),
    mobileNavItems: getOrderedNavItems(fallback.navigation_config).filter(i => i.visibleMobile),
    homeMenuItems: getOrderedHomeItems(fallback.navigation_config),
    loading: false,
    savingKey: null,
    updateSetting: async () => ({ success: false, error: 'Provider no montado' }),
    resetSetting: async () => ({ success: false, error: 'Provider no montado' }),
    refreshSettings: async () => {},
  };
}
