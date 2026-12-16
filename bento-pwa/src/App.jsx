import { useEffect, Component, lazy, Suspense } from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { AuthProvider } from './hooks/useAuth'
import { AppSettingsProvider } from './hooks/useAppSettings'
import { LanguageProvider, useLanguage } from './i18n/LanguageContext'
import { StaffSessionProvider } from './hooks/useStaffSession'
import pkg from '../package.json'

import Layout from './components/Layout'
import AdminRoute from './components/AdminRoute'

// Code-splitting por ruta (reduce drásticamente el JS inicial en iPad, móvil QR y PC)
const Home = lazy(() => import('./pages/Home'))
const Warehouse = lazy(() => import('./pages/Warehouse'))
const Contacts = lazy(() => import('./pages/Contacts'))
const Recipes = lazy(() => import('./pages/Recipes'))
const Preparations = lazy(() => import('./pages/Preparations'))
const CatalogSettings = lazy(() => import('./pages/CatalogSettings'))
const POS = lazy(() => import('./pages/POS'))
const BusinessAnalytics = lazy(() => import('./pages/BusinessAnalytics'))
const Flyers = lazy(() => import('./pages/Flyers'))
const OrderingPortal = lazy(() => import('./components/OrderingPortal'))

import './styles/theme.css'
import './styles/animations.css'

function RouteLoadingFallback() {
  const { t } = useLanguage()
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: '55vh',
        gap: '10px',
        color: '#64748b',
        fontWeight: 700,
        fontSize: '0.9rem',
      }}
    >
      <div
        style={{
          width: '22px',
          height: '22px',
          borderRadius: '50%',
          border: '3px solid #e2e8f0',
          borderTopColor: '#0c1c2e',
          animation: 'spin 0.8s linear infinite',
        }}
      />
      <span>{t('common.loadingModule')}</span>
    </div>
  )
}

// ─── Error Boundary ───────────────────────────────────────────────────────────
class ErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { hasError: false, errorMsg: '' }
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, errorMsg: error?.message || 'Error desconocido' }
  }

  componentDidCatch(error, info) {
    console.error('🚨 [ErrorBoundary]', error, info)
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{
          display: 'flex', flexDirection: 'column', alignItems: 'center',
          justifyContent: 'center', height: '100vh', backgroundColor: '#0c1c2e',
          color: '#fff', textAlign: 'center', padding: '20px', gap: '16px'
        }}>
          <span style={{ fontSize: '48px' }}>⚠️</span>
          <h2 style={{ fontFamily: 'Georgia, serif', color: '#f5e6c8', margin: 0 }}>
            Algo ha fallado
          </h2>
          <p style={{ color: '#aaa', maxWidth: '320px', margin: 0, fontSize: '14px' }}>
            {this.state.errorMsg}
          </p>
          <button
            onClick={() => window.location.reload()}
            style={{
              padding: '14px 28px', backgroundColor: '#f5e6c8', color: '#000',
              border: 'none', borderRadius: '12px', fontWeight: 'bold',
              cursor: 'pointer', fontSize: '15px'
            }}
          >
            🔄 Reintentar
          </button>
        </div>
      )
    }
    return this.props.children
  }
}
// ─────────────────────────────────────────────────────────────────────────────

function App() {
  // 🚨 AUTO VERSION SYNC & CACHE FLUSH
  useEffect(() => {
    const CURRENT_VERSION = pkg.version;
    const lastVersion = localStorage.getItem('bachan_app_version');
    
    if (lastVersion !== CURRENT_VERSION) {
      console.log(`🧹 BaChan version update: ${lastVersion} -> ${CURRENT_VERSION}`);
      localStorage.setItem('bachan_app_version', CURRENT_VERSION);
    }
  }, []);

  useEffect(() => {
    const blockContextMenu = (e) => e.preventDefault();
    document.addEventListener('contextmenu', blockContextMenu);
    return () => document.removeEventListener('contextmenu', blockContextMenu);
  }, []);

  return (
    <ErrorBoundary>
      <LanguageProvider>
        <AuthProvider>
          <AppSettingsProvider>
            <StaffSessionProvider>
              <BrowserRouter>
              <Suspense fallback={<RouteLoadingFallback />}>
                <Routes>
                  <Route path="/login" element={<Navigate to="/" replace />} />

                  {/* Rutas públicas de Carta Digital / QR (sin login de dispositivo ni Layout admin) */}
                  <Route path="/carta" element={<OrderingPortal />} />
                  <Route path="/qr/:tableCode" element={<OrderingPortal />} />

                  {/* Dashboard directo — sin SplashScreen, sin portal cliente */}
                  <Route path="/" element={<Layout />}>
                    <Route index element={<Home />} />

                    <Route element={<AdminRoute />}>
                      <Route path="pos"          element={<POS />} />
                      <Route path="almacen"      element={<Warehouse />} />
                      <Route path="warehouse"    element={<Navigate to="/almacen" replace />} />
                      <Route path="contactos"    element={<Contacts />} />
                      <Route path="contacts"     element={<Navigate to="/contactos" replace />} />
                      <Route path="analytics"    element={<BusinessAnalytics />} />
                      <Route path="preparations"   element={<Preparations mode="elaboraciones" />} />
                      <Route path="bento-teishoku" element={<Preparations mode="bento_teishoku" />} />
                      <Route path="recipes"        element={<Recipes />} />
                      {/* Legacy redirects */}
                      <Route path="bento-maker"  element={<Navigate to="/bento-teishoku" replace />} />
                      <Route path="ingredients"  element={<Navigate to="/almacen?tab=catalog" replace />} />
                      <Route path="operations"   element={<Navigate to="/almacen?tab=stock" replace />} />
                      <Route path="providers"    element={<Navigate to="/contactos?tab=providers" replace />} />
                      <Route path="customers"    element={<Navigate to="/contactos?tab=customers" replace />} />
                      <Route path="flyers"       element={<Flyers />} />
                      <Route path="settings"     element={<CatalogSettings />} />
                    </Route>
                  </Route>
                </Routes>
              </Suspense>
            </BrowserRouter>
          </StaffSessionProvider>
        </AppSettingsProvider>
      </AuthProvider>
      </LanguageProvider>
    </ErrorBoundary>
  )
}

export default App
