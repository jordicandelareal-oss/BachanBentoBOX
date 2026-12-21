import { useState, useEffect, useMemo } from 'react'
import './Layout.css'
import { NavLink, Outlet, useNavigate, useLocation } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import { useAppSettings } from '../hooks/useAppSettings'
import { useStaffSession } from '../hooks/useStaffSession'
import { useLanguage } from '../i18n/LanguageContext'
import { useOrderNotifications } from '../hooks/useOrderNotifications'
import { supabase } from '../lib/supabaseClient'
import { processCommand, executeNanaAction } from '../lib/geminiClient'
import { canUseNana } from '../lib/staffPermissions'
import { CookingPot, Carrot, Sparkles, Settings, BarChart3, LayoutGrid, ShoppingBag, Truck, Users, Palette, UtensilsCrossed, ClipboardList, Package, Lock, KeyRound, Mail, Loader2, ArrowLeftRight, ArrowLeft, Bell, X, Clock } from 'lucide-react'
import pkg from '../../package.json'
import NanaOverlay from './Nana/NanaOverlay'
import AIActionSheet from './Nana/AIActionSheet'
import StaffLockScreen from './Staff/StaffLockScreen'
import TimeClockModal from './Staff/TimeClockModal'
import LanguageToggle from './Common/LanguageToggle'
import '../styles/theme.css'

const NAV_ICON_COMPONENTS = {
  LayoutGrid,
  ShoppingBag,
  Users,
  Palette,
  UtensilsCrossed,
  CookingPot,
  Package,
  Carrot,
  Truck,
  ClipboardList,
  BarChart3,
  Settings,
}

export default function Layout() {
  const { user, signIn, signOut } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const { desktopNavItems, mobileNavItems, businessConfig, securityConfig } = useAppSettings()
  const { t, lang } = useLanguage()
  const {
    activeStaff,
    permissions,
    isSwitcherOpen,
    openSwitcher,
    closeSwitcher,
  } = useStaffSession()
  
  const [isVersionModalOpen, setIsVersionModalOpen] = useState(false)
  const [isTimeClockOpen, setIsTimeClockOpen] = useState(false)
  const [mobileModulesOpen, setMobileModulesOpen] = useState(false)
  const isPosRoute = location.pathname.startsWith('/pos')

  useEffect(() => {
    setMobileModulesOpen(false)
  }, [location.pathname])
  
  // Nana State
  const [isActionSheetOpen, setIsActionSheetOpen] = useState(false)
  const [isNanaVisible, setIsNanaVisible] = useState(false)
  const [initialVisionMode, setInitialVisionMode] = useState(false)
  const [nanaState, setNanaState] = useState('IDLE')
  const [aiResponse, setAiResponse] = useState('')
  const [pendingActions, setPendingActions] = useState([])
  const [confirmingActionId, setConfirmingActionId] = useState(null)
  const nanaAllowed = canUseNana(activeStaff)

  const allowLegacyMasterKey = securityConfig?.allowLegacyMasterKey !== false
  const hasMasterToken = localStorage.getItem('bachan_admin_token') === 'BachAn_Master_2026_Secure'
  const isDeviceAuthorized = Boolean(user) || (allowLegacyMasterKey && hasMasterToken)
  const isMaster = isDeviceAuthorized

  // Capa 1: Autorización del dispositivo (Supabase Auth email+pass + llave transición opcional)
  const [authTab, setAuthTab] = useState('supabase') // 'supabase' | 'legacy'
  const [loginEmail, setLoginEmail] = useState('')
  const [loginPassword, setLoginPassword] = useState('')
  const [authLoading, setAuthLoading] = useState(false)
  const [authError, setAuthError] = useState('')
  const [accessKey, setAccessKey] = useState('')
  const [headerAvatarError, setHeaderAvatarError] = useState(false)
  const [clickCount, setClickCount] = useState(0)

  // Auto-validate via URL solo si la llave de transición está habilitada
  useEffect(() => {
    if (!allowLegacyMasterKey) return
    const params = new URLSearchParams(window.location.search)
    if (params.get('access') === 'master' || params.get('key') === 'BENTO2026') {
      localStorage.setItem('bachan_admin_token', 'BachAn_Master_2026_Secure')
      window.location.href = '/'
    }
  }, [allowLegacyMasterKey])

  useEffect(() => {
    setHeaderAvatarError(false)
  }, [activeStaff?.avatar_url])

  // Si el operario activo no tiene permiso en Home ('/'), llevarlo a su ruta inicial
  useEffect(() => {
    if (isDeviceAuthorized && activeStaff && location.pathname === '/' && !permissions.sections?.home) {
      navigate(activeStaff.default_landing_route || '/pos', { replace: true })
    }
  }, [isDeviceAuthorized, activeStaff, location.pathname, permissions.sections?.home, navigate])

  const filteredDesktopNav = useMemo(() => {
    if (!activeStaff) return desktopNavItems
    return desktopNavItems.filter((item) => Boolean(permissions.sections?.[item.id]))
  }, [desktopNavItems, activeStaff, permissions])

  const filteredMobileNav = useMemo(() => {
    if (!activeStaff) return mobileNavItems
    return mobileNavItems.filter((item) => Boolean(permissions.sections?.[item.id]))
  }, [mobileNavItems, activeStaff, permissions])

  const handleSupabaseLogin = async (e) => {
    e.preventDefault()
    setAuthError('')
    setAuthLoading(true)
    try {
      const { error } = await signIn(loginEmail.trim(), loginPassword)
      if (error) {
        setAuthError(error.message || 'Credenciales incorrectas')
      } else {
        // Guardar también marca local para compatibilidad de hooks existentes
        localStorage.setItem('bachan_admin_token', 'BachAn_Master_2026_Secure')
      }
    } catch (err) {
      setAuthError(err?.message || 'Error iniciando sesión')
    } finally {
      setAuthLoading(false)
    }
  }

  const handleGateSubmit = (e) => {
    e.preventDefault()
    if (!allowLegacyMasterKey) {
      setAuthError('La llave de transición está desactivada. Inicia sesión con Supabase Auth.')
      return
    }
    if (accessKey.toUpperCase() === 'BENTO2026') {
      localStorage.setItem('bachan_admin_token', 'BachAn_Master_2026_Secure')
      window.location.reload()
    } else {
      setAuthError('Llave de transición incorrecta')
      setAccessKey('')
    }
  }

  const handleLogoClick = () => {
    const next = clickCount + 1
    if (next >= 5) {
      if (allowLegacyMasterKey) {
        const key = prompt('Introduce la Llave de Transición:')
        if (key?.toUpperCase() === 'BENTO2026') {
          localStorage.setItem('bachan_admin_token', 'BachAn_Master_2026_Secure')
          window.location.reload()
        }
      }
      setClickCount(0)
    } else {
      setClickCount(next)
    }
  }

  // Activar Notificaciones No Bloqueantes (Gong + Banner flotante)
  const { incomingOrders, dismissIncomingOrder } = useOrderNotifications(isMaster)

  // CAPA 1: Dispositivo no autorizado -> Supabase Auth + llave de transición (si activa)
  if (!isDeviceAuthorized) {
    return (
      <div style={{
        minHeight: '100vh', width: '100vw', display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center', backgroundColor: '#0c1c2e',
        color: 'white', padding: '24px', textAlign: 'center', boxSizing: 'border-box', position: 'relative'
      }}>
        <div style={{ position: 'absolute', top: '18px', right: '18px' }}>
          
        </div>
        <div style={{ marginBottom: '12px', animation: 'float 3s ease-in-out infinite' }}>
          <img src="/logo-bachan-teishoku.png" alt="BaChan Teishoku & Izakaya" style={{ width: '148px', filter: 'drop-shadow(0 0 24px rgba(245,230,200,0.32))' }} />
        </div>
        <div style={{ marginBottom: '12px' }}>
          <img
            src="/bachan-wordmark-white.png"
            alt="BaChan Teishoku Izakaya"
            draggable="false"
            style={{
              width: 'clamp(220px, 58vw, 360px)',
              maxWidth: '88vw',
              height: 'auto',
              display: 'block',
              margin: '0 auto',
              filter: 'drop-shadow(0 4px 14px rgba(0, 0, 0, 0.45))',
            }}
          />
        </div>
        <p style={{ color: '#94a3b8', fontSize: '13px', margin: '0 0 22px' }}>
          {t('auth.deviceTitle')}
        </p>

        {allowLegacyMasterKey && (
          <div style={{
            display: 'inline-flex', background: 'rgba(255,255,255,0.08)', padding: '4px',
            borderRadius: '14px', gap: '4px', marginBottom: '20px'
          }}>
            <button
              type="button"
              onClick={() => { setAuthTab('supabase'); setAuthError('') }}
              style={{
                padding: '8px 14px', borderRadius: '10px', border: 'none', cursor: 'pointer',
                fontWeight: 800, fontSize: '12px', display: 'inline-flex', alignItems: 'center', gap: '6px',
                background: authTab === 'supabase' ? '#f5e6c8' : 'transparent',
                color: authTab === 'supabase' ? '#0c1c2e' : '#cbd5e1',
              }}
            >
              <Mail size={14} /> {t('auth.supabaseTab')}
            </button>
            <button
              type="button"
              onClick={() => { setAuthTab('legacy'); setAuthError('') }}
              style={{
                padding: '8px 14px', borderRadius: '10px', border: 'none', cursor: 'pointer',
                fontWeight: 800, fontSize: '12px', display: 'inline-flex', alignItems: 'center', gap: '6px',
                background: authTab === 'legacy' ? '#f5e6c8' : 'transparent',
                color: authTab === 'legacy' ? '#0c1c2e' : '#cbd5e1',
              }}
            >
              <KeyRound size={14} /> {t('auth.legacyTab')}
            </button>
          </div>
        )}

        {authTab === 'supabase' || !allowLegacyMasterKey ? (
          <form onSubmit={handleSupabaseLogin} style={{ width: '100%', maxWidth: '340px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <input
              type="email"
              required
              placeholder={t('auth.emailPlaceholder')}
              value={loginEmail}
              onChange={(e) => setLoginEmail(e.target.value)}
              style={{
                padding: '14px 16px', borderRadius: '14px', border: '1px solid rgba(255,255,255,0.14)',
                backgroundColor: 'rgba(255,255,255,0.06)', color: 'white', fontSize: '15px', outline: 'none'
              }}
            />
            <input
              type="password"
              required
              placeholder={t('auth.passwordPlaceholder')}
              value={loginPassword}
              onChange={(e) => setLoginPassword(e.target.value)}
              style={{
                padding: '14px 16px', borderRadius: '14px', border: '1px solid rgba(255,255,255,0.14)',
                backgroundColor: 'rgba(255,255,255,0.06)', color: 'white', fontSize: '15px', outline: 'none'
              }}
            />
            {authError && (
              <div style={{ color: '#fca5a5', fontSize: '13px', fontWeight: 700 }}>{authError}</div>
            )}
            <button
              type="submit"
              disabled={authLoading}
              className="btn-primary"
              style={{ backgroundColor: '#f5e6c8', color: '#0c1c2e', padding: '15px', borderRadius: '14px', fontWeight: 900, justifyContent: 'center' }}
            >
              {authLoading ? <Loader2 size={18} className="animate-spin" /> : <Lock size={17} />}
              <span>{authLoading ? t('auth.authorizing') : t('auth.authorizeDevice')}</span>
            </button>
          </form>
        ) : (
          <form onSubmit={handleGateSubmit} style={{ width: '100%', maxWidth: '320px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <input
              type="password"
              placeholder={t('auth.legacyPlaceholder')}
              value={accessKey}
              onChange={(e) => setAccessKey(e.target.value)}
              style={{
                padding: '16px', borderRadius: '16px', border: '1px solid rgba(255,255,255,0.14)',
                backgroundColor: 'rgba(255,255,255,0.06)', color: 'white', textAlign: 'center',
                fontSize: '18px', fontWeight: 'bold', outline: 'none'
              }}
            />
            {authError && (
              <div style={{ color: '#fca5a5', fontSize: '13px', fontWeight: 700 }}>{authError}</div>
            )}
            <button type="submit" className="btn-primary" style={{ backgroundColor: '#f5e6c8', color: '#000', padding: '16px', borderRadius: '16px', fontWeight: '900', justifyContent: 'center' }}>
              {t('auth.validateAccess')}
            </button>
          </form>
        )}

        <p style={{ marginTop: '32px', fontSize: '10px', color: 'rgba(255,255,255,0.28)', textTransform: 'uppercase', letterSpacing: '2px' }}>
          {t('auth.privateSystem')} • v{pkg.version}
        </p>
      </div>
    )
  }

  // CAPA 2: Dispositivo autorizado pero sin operario activo -> Selector Avatar + PIN
  if (!activeStaff) {
    return <StaffLockScreen isModal={false} />
  }

  const handleSendMessage = async (text, imageBase64 = null) => {
    if (!nanaAllowed || !activeStaff?.id) return
    setNanaState('THINKING')
    setAiResponse('')
    setPendingActions([])

    try {
      const result = await processCommand({
        message: text,
        staffId: activeStaff.id,
        lang,
        imageBase64,
      })
      setAiResponse(result.message)
      setPendingActions(result.pendingActions || [])
      setNanaState(result.error ? 'ERROR' : 'IDLE')
    } catch (error) {
      console.error('Nana error:', error)
      setNanaState('ERROR')
    }
  }

  const handleConfirmNanaAction = async (action) => {
    if (!nanaAllowed || !activeStaff?.id) return
    if (action.type === 'supplier_order_draft') {
      setIsNanaVisible(false)
      navigate('/almacen?tab=stock')
      return
    }
    setConfirmingActionId(action.id)
    try {
      await executeNanaAction({ staffId: activeStaff.id, action })
      setPendingActions((prev) => prev.filter((a) => a.id !== action.id))
      setAiResponse((prev) => `${prev ? prev + '\n\n' : ''}✅ ${t('nana.actionSaved')}`)
    } catch (err) {
      setAiResponse((prev) => `${prev ? prev + '\n\n' : ''}⚠️ ${err.message}`)
    } finally {
      setConfirmingActionId(null)
    }
  }

  const handleDismissNanaAction = (actionId) => {
    setPendingActions((prev) => prev.filter((a) => a.id !== actionId))
  }

  const openNana = (visionMode) => {
    if (!nanaAllowed) return
    if (typeof visionMode === 'boolean') {
      setInitialVisionMode(visionMode)
      setIsNanaVisible(true)
      return
    }
    setIsActionSheetOpen(true)
  }

  const handleAIActionSelect = (mode) => {
    setInitialVisionMode(mode === 'vision')
    setIsNanaVisible(true)
  }

  return (
    <div className="app-wrapper">
      {/* VERSION MODAL */}
      {isVersionModalOpen && (
        <div style={{
          position: 'fixed',
          inset: 0,
          backgroundColor: 'rgba(0,0,0,0.5)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 10000,
          backdropFilter: 'blur(4px)'
        }}>
          <div style={{
            background: 'white',
            padding: '30px',
            borderRadius: '20px',
            boxShadow: '0 20px 25px -5px rgba(0,0,0,0.1)',
            textAlign: 'center',
            maxWidth: '90%',
            width: '320px'
          }}>
            <h3 style={{ margin: '0 0 10px 0', color: '#1a1a1a' }}>{t('common.versionInfo')}</h3>
            <p style={{ margin: '0 0 20px 0', color: '#666' }}>{t('common.version')}: v{pkg.version}</p>
            <button 
              onClick={() => setIsVersionModalOpen(false)}
              style={{
                background: '#0c1c2e',
                color: 'white',
                border: 'none',
                padding: '10px 20px',
                borderRadius: '10px',
                cursor: 'pointer',
                fontWeight: 'bold'
              }}
            >
              {t('common.close')}
            </button>
          </div>
        </div>
      )}

      <header className={`nav-header ${isPosRoute && !mobileModulesOpen ? 'is-pos-mobile-collapsed' : ''}`}>
        <div className="container nav-content-wrapper">
          <div className="nav-top-row">
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
              {isMaster && isPosRoute && (
                <button
                  type="button"
                  className="mobile-pos-back-btn"
                  onClick={() => navigate('/')}
                  aria-label="Volver al inicio"
                  title="Volver al inicio"
                >
                  <ArrowLeft size={18} />
                  <span>Inicio</span>
                </button>
              )}
              <NavLink
                to="/"
                onClick={handleLogoClick}
                className={`nav-brand ${isPosRoute ? 'is-pos-mobile-hidden' : ''}`}
                aria-label="BaChan — Ir al inicio"
              >
                <img
                  src="/bachan-header-logo.png"
                  alt="BaChan"
                  className="nav-brand-logo"
                />
              </NavLink>
              {isMaster && isPosRoute && (
                <button
                  type="button"
                  className={`mobile-modules-toggle ${mobileModulesOpen ? 'is-open' : ''}`}
                  onClick={() => setMobileModulesOpen((prev) => !prev)}
                  aria-expanded={mobileModulesOpen}
                >
                  <LayoutGrid size={14} />
                  <span>{lang === 'ja' ? 'メニュー' : 'Módulos'}</span>
                </button>
              )}
            </div>
            {isMaster && (
              <div className="desktop-nav">
                {filteredDesktopNav.map(item => (
                  <NavLink
                    key={item.id}
                    to={item.path}
                    end={item.path === '/'}
                    className={({ isActive }) => isActive ? 'nav-link active' : 'nav-link'}
                  >
                    {t(`nav.${item.id}`, item.label)}
                  </NavLink>
                ))}
              </div>
            )}
            {activeStaff && (
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                
                <button
                  type="button"
                  className="header-clockin-btn"
                  onClick={() => setIsTimeClockOpen(true)}
                  title={t('auth.clockInTitle')}
                  aria-label={t('auth.clockInBtn')}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                    padding: '6px 10px',
                    borderRadius: '999px',
                    border: '1px solid rgba(245, 230, 200, 0.35)',
                    background: 'rgba(245, 230, 200, 0.12)',
                    color: '#f5e6c8',
                    fontSize: '0.74rem',
                    fontWeight: 800,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  <Clock size={14} />
                  <span className="header-clockin-label">{t('auth.clockInBtn')}</span>
                </button>
                <button
                  type="button"
                  className="staff-header-pill"
                  onClick={openSwitcher}
                  title={t('auth.switchStaffTitle')}
                >
                  <span
                    className="staff-header-avatar"
                    style={{ background: activeStaff.avatar_color || '#0c1c2e' }}
                  >
                    {activeStaff.avatar_url && !headerAvatarError ? (
                      <img
                        src={activeStaff.avatar_url}
                        alt={activeStaff.name}
                        onError={() => setHeaderAvatarError(true)}
                      />
                    ) : (
                      activeStaff.avatar_emoji || activeStaff.name?.slice(0, 2).toUpperCase() || '👤'
                    )}
                  </span>
                  <span className="staff-header-meta">
                    <span className="staff-header-name">{activeStaff.name}</span>
                  </span>
                  <ArrowLeftRight size={13} style={{ color: '#94a3b8', marginLeft: '2px' }} />
                </button>
              </div>
            )}
          </div>
          
          {isMaster && (
            <nav className="mobile-icon-nav" style={{ justifyContent: 'space-around', gap: '2px' }}>
              {filteredMobileNav.map(item => {
                const IconComp = NAV_ICON_COMPONENTS[item.iconName] || LayoutGrid
                return (
                  <NavLink
                    key={item.id}
                    to={item.path}
                    end={item.path === '/'}
                    className={({ isActive }) => isActive ? 'mobile-nav-item active' : 'mobile-nav-item'}
                  >
                    <IconComp size={20} />
                    <span>{t(`nav.mobile.${item.id}`, item.mobileLabel || item.label)}</span>
                  </NavLink>
                )
              })}
            </nav>
          )}
        </div>
      </header>
      
      <main className={`main-content ${isPosRoute && !mobileModulesOpen ? 'is-pos-mobile-collapsed' : ''}`}>
        <div className="container">
          <Outlet context={{ openNana }} />
        </div>
      </main>
      
      {nanaAllowed && (
        <>
          <AIActionSheet
            isOpen={isActionSheetOpen}
            onClose={() => setIsActionSheetOpen(false)}
            onSelectOption={handleAIActionSelect}
          />

          <NanaOverlay
            isVisible={isNanaVisible}
            onClose={() => setIsNanaVisible(false)}
            nanaState={nanaState}
            aiResponse={aiResponse}
            pendingActions={pendingActions}
            onConfirmAction={handleConfirmNanaAction}
            onDismissAction={handleDismissNanaAction}
            confirmingActionId={confirmingActionId}
            onSendMessage={handleSendMessage}
            initialVisionMode={initialVisionMode}
          />
        </>
      )}

      {isSwitcherOpen && (
        <StaffLockScreen isModal onClose={closeSwitcher} />
      )}

      <TimeClockModal
        isOpen={isTimeClockOpen}
        onClose={() => setIsTimeClockOpen(false)}
      />

      {/* BANNER NO BLOQUEANTE DE PEDIDOS QR / WEB */}
      {incomingOrders.length > 0 && (
        <div
          role="status"
          aria-live="polite"
          style={{
            position: 'fixed',
            top: '76px',
            right: '16px',
            zIndex: 9998,
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
            maxWidth: '360px',
            width: 'calc(100vw - 32px)',
          }}
        >
          {incomingOrders.map((order) => (
            <div
              key={order.id}
              style={{
                background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)',
                color: '#f8fafc',
                borderRadius: '16px',
                border: '1px solid rgba(245, 230, 200, 0.38)',
                boxShadow: '0 18px 40px -12px rgba(0, 0, 0, 0.55)',
                padding: '14px 16px',
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '10px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span
                    style={{
                      width: '34px',
                      height: '34px',
                      borderRadius: '10px',
                      background: 'rgba(245, 158, 11, 0.2)',
                      color: '#fbbf24',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    <Bell size={18} />
                  </span>
                  <div>
                    <div style={{ fontSize: '12px', fontWeight: 900, color: '#fde68a', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                      {t('auth.newQrOrder')} · {order.tableLabel}
                    </div>
                    <div style={{ fontSize: '14px', fontWeight: 800, color: '#ffffff' }}>
                      {order.customerName} · {order.itemsCount} {t('common.units')} · {order.total.toFixed(2)} €
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => dismissIncomingOrder(order.id)}
                  aria-label="Cerrar aviso"
                  style={{
                    background: 'rgba(255,255,255,0.08)',
                    border: 'none',
                    color: '#cbd5e1',
                    width: '28px',
                    height: '28px',
                    borderRadius: '8px',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                    flexShrink: 0,
                  }}
                >
                  <X size={15} />
                </button>
              </div>
              {order.notes && (
                <div style={{ fontSize: '12px', color: '#cbd5e1', background: 'rgba(255,255,255,0.06)', padding: '6px 10px', borderRadius: '8px' }}>
                  📝 {order.notes}
                </div>
              )}
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  onClick={() => {
                    dismissIncomingOrder(order.id)
                    navigate('/pos')
                  }}
                  style={{
                    flex: 1,
                    background: '#f5e6c8',
                    color: '#0f172a',
                    border: 'none',
                    borderRadius: '10px',
                    padding: '8px 12px',
                    fontWeight: 900,
                    fontSize: '12px',
                    cursor: 'pointer',
                  }}
                >
                  {t('auth.openInPos')}
                </button>
                <button
                  type="button"
                  onClick={() => dismissIncomingOrder(order.id)}
                  style={{
                    background: 'rgba(255,255,255,0.08)',
                    color: '#e2e8f0',
                    border: '1px solid rgba(255,255,255,0.14)',
                    borderRadius: '10px',
                    padding: '8px 12px',
                    fontWeight: 700,
                    fontSize: '12px',
                    cursor: 'pointer',
                  }}
                >
                  {t('common.understood')}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
