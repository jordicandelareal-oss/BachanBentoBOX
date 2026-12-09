import { useEffect, Component } from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { AuthProvider } from './hooks/useAuth'
import { AppSettingsProvider } from './hooks/useAppSettings'
import { StaffSessionProvider } from './hooks/useStaffSession'
import pkg from '../package.json'

import Layout          from './components/Layout'
import Home            from './pages/Home'
import Warehouse       from './pages/Warehouse'
import Contacts        from './pages/Contacts'
import Recipes         from './pages/Recipes'
import Preparations    from './pages/Preparations'
import CatalogSettings from './pages/CatalogSettings'
import POS             from './pages/POS'
import BusinessAnalytics from './pages/BusinessAnalytics'
import AdminRoute      from './components/AdminRoute'
import Flyers          from './pages/Flyers'
import OrderingPortal  from './components/OrderingPortal'

import './styles/theme.css'
import './styles/animations.css'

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

  return (
    <ErrorBoundary>
      <AuthProvider>
        <AppSettingsProvider>
          <StaffSessionProvider>
            <BrowserRouter>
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
            </BrowserRouter>
          </StaffSessionProvider>
        </AppSettingsProvider>
      </AuthProvider>
    </ErrorBoundary>
  )
}

export default App
