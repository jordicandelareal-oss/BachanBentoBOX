import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useStaffSession } from '../hooks/useStaffSession';
import { canAccessPath, getFirstAllowedRoute } from '../lib/staffPermissions';

/**
 * Guardia de rutas basada en el perfil de operario activo.
 * Si el operario intenta abrir una URL de una sección sin permiso,
 * redirige automáticamente a su ruta inicial autorizada.
 */
export default function AdminRoute() {
  const location = useLocation();
  const { activeStaff, permissions } = useStaffSession();

  if (activeStaff && !canAccessPath(location.pathname, permissions)) {
    const fallback = getFirstAllowedRoute(permissions, activeStaff.default_landing_route || '/pos');
    return <Navigate to={fallback} replace />;
  }

  return <Outlet />;
}
