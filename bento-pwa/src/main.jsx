import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import App from './App.jsx'

// ─── Service Worker: Actualización Silenciosa con Guarda Anti-Bucle ──────────
// En Safari iOS en modo PWA standalone confirm() está bloqueado.
// Protegemos updateSW(true) con una guarda temporal en sessionStorage para
// garantizar que NUNCA pueda entrar en un bucle de recargas en cascada.
const SW_RELOAD_GUARD_KEY = 'bachan_sw_last_reload_ts'
const SW_RELOAD_COOLDOWN_MS = 30_000

const canTriggerSwReload = () => {
  try {
    const last = Number(sessionStorage.getItem(SW_RELOAD_GUARD_KEY) || 0)
    const now = Date.now()
    if (last && now - last < SW_RELOAD_COOLDOWN_MS) {
      return false
    }
    sessionStorage.setItem(SW_RELOAD_GUARD_KEY, String(now))
    return true
  } catch {
    return false
  }
}

const updateSW = registerSW({
  onNeedRefresh() {
    if (!canTriggerSwReload()) {
      console.warn('🛡️ [SW] Recarga reciente detectada; se omite reload para evitar bucle.')
      return
    }
    console.log('🔄 [SW] Nueva versión detectada → aplicando actualización...')
    updateSW(true)
  },
  onOfflineReady() {
    console.log('✅ [SW] BaChan lista para usar offline')
  },
  onRegisteredSW(_swUrl, registration) {
    if (registration) {
      // Comprobar actualizaciones cada 5 minutos (crítico post-deploy)
      setInterval(() => {
        registration.update().catch(() => {})
      }, 5 * 60 * 1000)
    }
  },
  onRegisterError(error) {
    console.error('❌ [SW] Error de registro:', error)
  }
})
// ─────────────────────────────────────────────────────────────────────────────

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
