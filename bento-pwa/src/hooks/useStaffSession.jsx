import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { supabase } from '../lib/supabaseClient';
import { useAppSettings } from './useAppSettings';
import { useLanguage } from '../i18n/LanguageContext';
import {
  FULL_ADMIN_PERMISSIONS,
  normalizePermissions,
  getFirstAllowedRoute,
} from '../lib/staffPermissions';
import {
  OFFLINE_KEYS,
  idbGet,
  idbSet,
  isNetworkError,
  verifyStaffPinOffline,
} from '../lib/offlineStore';

const STAFF_SESSION_KEY = 'bachan_active_staff_v1';

const StaffSessionContext = createContext(null);

function readStoredStaff() {
  try {
    const raw = sessionStorage.getItem(STAFF_SESSION_KEY) || localStorage.getItem(STAFF_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.id || !parsed?.role_id) return null;
    return {
      ...parsed,
      permissions: normalizePermissions(parsed.permissions, parsed.role_id),
    };
  } catch {
    return null;
  }
}

function writeStoredStaff(staff) {
  try {
    if (!staff) {
      sessionStorage.removeItem(STAFF_SESSION_KEY);
      localStorage.removeItem(STAFF_SESSION_KEY);
    } else {
      const json = JSON.stringify(staff);
      sessionStorage.setItem(STAFF_SESSION_KEY, json);
      localStorage.setItem(STAFF_SESSION_KEY, json);
    }
  } catch {
    // ignore storage errors
  }
}

export function StaffSessionProvider({ children }) {
  const { securityConfig } = useAppSettings();
  const { setLang } = useLanguage();
  const autoLockMinutes = Number(securityConfig?.autoLockMinutes ?? 0);

  const [activeStaff, setActiveStaff] = useState(() => readStoredStaff());
  const [directory, setDirectory] = useState([]);
  const [roles, setRoles] = useState([]);
  const [loadingDirectory, setLoadingDirectory] = useState(true);
  const [isSwitcherOpen, setIsSwitcherOpen] = useState(false);

  const lastActivityRef = useRef(Date.now());

  const fetchDirectoryAndRoles = useCallback(async ({ includeInactive = false } = {}) => {
    try {
      // Hidratar inmediatamente desde IndexedDB para soporte offline instantáneo
      const [cachedDir, cachedRoles] = await Promise.all([
        idbGet(OFFLINE_KEYS.STAFF_DIRECTORY, null),
        idbGet(OFFLINE_KEYS.STAFF_ROLES, null),
      ]);
      if (Array.isArray(cachedDir) && cachedDir.length > 0) {
        setDirectory((prev) => (prev.length === 0 ? cachedDir : prev));
      }
      if (Array.isArray(cachedRoles) && cachedRoles.length > 0) {
        setRoles((prev) => (prev.length === 0 ? cachedRoles : prev));
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        return;
      }

      const [dirRes, rolesRes, verifRes] = await Promise.all([
        supabase.rpc('list_staff_directory', { p_include_inactive: includeInactive }),
        supabase.from('staff_roles').select('*').order('sort_order', { ascending: true }),
        supabase.rpc('get_offline_pin_verifiers'),
      ]);

      if (!dirRes.error && Array.isArray(dirRes.data)) {
        setDirectory(dirRes.data);
        idbSet(OFFLINE_KEYS.STAFF_DIRECTORY, dirRes.data);
      }

      if (!verifRes.error && Array.isArray(verifRes.data)) {
        const existingMap = (await idbGet(OFFLINE_KEYS.STAFF_PIN_VERIFIERS, {})) || {};
        const nextMap = { ...existingMap };
        for (const row of verifRes.data) {
          if (row?.id && row?.salt && row?.verifier) {
            nextMap[row.id] = { salt: row.salt, verifier: row.verifier };
          }
        }
        idbSet(OFFLINE_KEYS.STAFF_PIN_VERIFIERS, nextMap);
      }

      if (!rolesRes.error && Array.isArray(rolesRes.data)) {
        setRoles(rolesRes.data);
        idbSet(OFFLINE_KEYS.STAFF_ROLES, rolesRes.data);
        // Sincronizar permisos en vivo del operario activo si su rol cambió en Ajustes
        setActiveStaff((curr) => {
          if (!curr) return null;
          const liveRole = rolesRes.data.find((r) => r.id === curr.role_id);
          const liveMember = Array.isArray(dirRes.data)
            ? dirRes.data.find((m) => m.id === curr.id)
            : null;
          // Si el operario fue desactivado por un admin, bloquear pantalla
          if (liveMember && liveMember.is_active === false) {
            writeStoredStaff(null);
            return null;
          }
          if (!liveRole) return curr;
          const updated = {
            ...curr,
            name: liveMember?.name || curr.name,
            avatar_emoji: liveMember?.avatar_emoji || curr.avatar_emoji,
            avatar_color: liveMember?.avatar_color || curr.avatar_color,
            avatar_url: liveMember !== undefined ? (liveMember?.avatar_url || null) : curr.avatar_url,
            role_id: liveMember?.role_id || curr.role_id,
            role_label: liveRole.label,
            default_landing_route: liveRole.default_landing_route,
            preferred_language: liveMember?.preferred_language || curr.preferred_language || 'es',
            permissions: normalizePermissions(liveRole.permissions, liveRole.id),
          };
          writeStoredStaff(updated);
          return updated;
        });
      }
    } catch (err) {
      console.warn('⚠️ [StaffSession] Fallback offline directorio/roles:', err?.message || err);
    } finally {
      setLoadingDirectory(false);
    }
  }, []);

  useEffect(() => {
    fetchDirectoryAndRoles({ includeInactive: true });

    const channel = supabase
      .channel('public:staff_roles')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'staff_roles' },
        () => {
          fetchDirectoryAndRoles({ includeInactive: true });
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [fetchDirectoryAndRoles]);

  // Auto-bloqueo por inactividad (si autoLockMinutes > 0 y hay operario activo)
  useEffect(() => {
    if (!activeStaff || !autoLockMinutes || autoLockMinutes <= 0) return;

    const resetTimer = () => {
      lastActivityRef.current = Date.now();
    };

    const events = ['pointerdown', 'keydown', 'touchstart', 'scroll'];
    events.forEach((ev) => window.addEventListener(ev, resetTimer, { passive: true }));

    const interval = setInterval(() => {
      const idleMs = Date.now() - lastActivityRef.current;
      if (idleMs >= autoLockMinutes * 60 * 1000) {
        writeStoredStaff(null);
        setActiveStaff(null);
        setIsSwitcherOpen(false);
      }
    }, 15000);

    return () => {
      clearInterval(interval);
      events.forEach((ev) => window.removeEventListener(ev, resetTimer));
    };
  }, [activeStaff, autoLockMinutes]);

  const verifyAndSelectStaff = useCallback(async (staffId, pin) => {
    const tryOfflineFallback = async () => {
      const offRes = await verifyStaffPinOffline(staffId, pin);
      if (!offRes.ok || !offRes.staff) {
        return { ok: false, error: offRes.error || 'PIN incorrecto (modo offline)' };
      }
      const normalizedStaff = {
        ...offRes.staff,
        preferred_language: offRes.staff.preferred_language === 'ja' ? 'ja' : 'es',
        permissions: normalizePermissions(offRes.staff.permissions, offRes.staff.role_id),
      };
      lastActivityRef.current = Date.now();
      writeStoredStaff(normalizedStaff);
      setActiveStaff(normalizedStaff);
      setLang(normalizedStaff.preferred_language);
      setIsSwitcherOpen(false);
      return {
        ok: true,
        offlineVerified: true,
        staff: normalizedStaff,
        landingRoute: getFirstAllowedRoute(
          normalizedStaff.permissions,
          normalizedStaff.default_landing_route
        ),
      };
    };

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return tryOfflineFallback();
    }

    // Fast-path: si ya tenemos el verificador SHA-256 local, desbloquear al instante (< 100ms)
    // y confirmar/refrescar en servidor en segundo plano
    const fastRes = await tryOfflineFallback();
    if (fastRes.ok) {
      void supabase.rpc('verify_staff_pin', {
        p_staff_id: staffId,
        p_pin: String(pin || ''),
      });
      return fastRes;
    }

    try {
      const { data, error } = await supabase.rpc('verify_staff_pin', {
        p_staff_id: staffId,
        p_pin: String(pin || ''),
      });

      if (error) {
        if (isNetworkError(error)) return tryOfflineFallback();
        return { ok: false, error: error.message || 'Error al verificar PIN' };
      }

      if (!data?.ok || !data?.staff) {
        return {
          ok: false,
          error: data?.error || 'PIN incorrecto',
          locked: Boolean(data?.locked),
          retryAfterSeconds: data?.retry_after_seconds || 0,
        };
      }

      // Guardar verificador salteado local para futuros cambios de operario sin red
      if (data.offline_verifier?.id && data.offline_verifier?.salt && data.offline_verifier?.verifier) {
        const prevMap = (await idbGet(OFFLINE_KEYS.STAFF_PIN_VERIFIERS, {})) || {};
        prevMap[data.offline_verifier.id] = {
          salt: data.offline_verifier.salt,
          verifier: data.offline_verifier.verifier,
        };
        idbSet(OFFLINE_KEYS.STAFF_PIN_VERIFIERS, prevMap);
      }

      const normalizedStaff = {
        ...data.staff,
        preferred_language: data.staff.preferred_language === 'ja' ? 'ja' : 'es',
        permissions: normalizePermissions(data.staff.permissions, data.staff.role_id),
      };

      lastActivityRef.current = Date.now();
      writeStoredStaff(normalizedStaff);
      setActiveStaff(normalizedStaff);
      setLang(normalizedStaff.preferred_language);
      setIsSwitcherOpen(false);

      return {
        ok: true,
        staff: normalizedStaff,
        landingRoute: getFirstAllowedRoute(
          normalizedStaff.permissions,
          normalizedStaff.default_landing_route
        ),
      };
    } catch (err) {
      if (isNetworkError(err)) return tryOfflineFallback();
      return { ok: false, error: err?.message || 'Error de conexión al validar PIN' };
    }
  }, [setLang]);

  const lockScreen = useCallback(() => {
    writeStoredStaff(null);
    setActiveStaff(null);
    setIsSwitcherOpen(false);
  }, []);

  const openSwitcher = useCallback(() => {
    fetchDirectoryAndRoles({ includeInactive: true });
    setIsSwitcherOpen(true);
  }, [fetchDirectoryAndRoles]);

  const closeSwitcher = useCallback(() => {
    setIsSwitcherOpen(false);
  }, []);

  const permissions = useMemo(() => {
    if (!activeStaff) return FULL_ADMIN_PERMISSIONS;
    return normalizePermissions(activeStaff.permissions, activeStaff.role_id);
  }, [activeStaff]);

  const activeDirectory = useMemo(
    () => directory.filter((m) => m.is_active !== false),
    [directory]
  );

  const value = useMemo(
    () => ({
      activeStaff,
      permissions,
      directory: activeDirectory,
      allStaffMembers: directory,
      roles,
      loadingDirectory,
      isSwitcherOpen,
      verifyAndSelectStaff,
      lockScreen,
      openSwitcher,
      closeSwitcher,
      refreshStaff: () => fetchDirectoryAndRoles({ includeInactive: true }),
    }),
    [
      activeStaff,
      permissions,
      activeDirectory,
      directory,
      roles,
      loadingDirectory,
      isSwitcherOpen,
      verifyAndSelectStaff,
      lockScreen,
      openSwitcher,
      closeSwitcher,
      fetchDirectoryAndRoles,
    ]
  );

  return (
    <StaffSessionContext.Provider value={value}>
      {children}
    </StaffSessionContext.Provider>
  );
}

export function useStaffSession() {
  const ctx = useContext(StaffSessionContext);
  if (ctx) return ctx;

  return {
    activeStaff: null,
    permissions: FULL_ADMIN_PERMISSIONS,
    directory: [],
    allStaffMembers: [],
    roles: [],
    loadingDirectory: false,
    isSwitcherOpen: false,
    verifyAndSelectStaff: async () => ({ ok: false, error: 'Provider no montado' }),
    lockScreen: () => {},
    openSwitcher: () => {},
    closeSwitcher: () => {},
    refreshStaff: async () => {},
  };
}
