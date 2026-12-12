/**
 * Permisos granulares por perfil de usuario (5 roles base).
 * Fuente única para resolver permisos de navegación, pestañas, visibilidad de
 * costes/precios y acciones operativas en TPV/Caja/Ajustes.
 */

export const SECTION_LABELS = {
  home: 'Inicio',
  pos: 'TPV',
  'bento-teishoku': 'Bento&Teishoku',
  preparations: 'Elaboraciones',
  warehouse: 'Almacén',
  contacts: 'Contactos',
  flyers: 'Flyers',
  analytics: 'Analítica',
  settings: 'Ajustes',
};

export const ACTION_PERMISSION_META = [
  { key: 'can_view_costs', label: 'Ver precios, costes (€) y márgenes (%)', desc: 'Muestra precios de compra, coste neto, PVP recomendado, food cost y márgenes.' },
  { key: 'can_edit_catalog', label: 'Editar catálogo de insumos y precios', desc: 'Permite crear/editar insumos y modificar precios/formatos de compra.' },
  { key: 'can_edit_recipes', label: 'Editar elaboraciones y Bento&Teishoku', desc: 'Permite crear, modificar y eliminar recetas, escandallos y bentos.' },
  { key: 'can_create_supplier_orders', label: 'Generar pedidos a proveedores', desc: 'Muestra la herramienta Pedido a Proveedores en Almacén.' },
  { key: 'can_apply_discounts', label: 'Aplicar descuentos libres en TPV', desc: 'Permite descuentos manuales en caja (los descuentos de ficha de cliente siempre se aplican).' },
  { key: 'can_void_orders', label: 'Editar y anular tickets cobrados', desc: 'Permite modificar o anular ventas desde el Historial de Ventas.' },
  { key: 'can_manage_cash_register', label: 'Gestionar Caja (Apertura, Movimientos y Cierre Z)', desc: 'Permite abrir caja, registrar entradas/salidas de efectivo y realizar cierres Z.' },
  { key: 'can_use_nana', label: 'Usar Nana IA (Chat, Visión, Scan y Albaranes)', desc: 'Acceso al asistente inteligente Nana IA, escáner de etiquetas y lectura de albaranes.' },
  { key: 'can_manage_users_settings', label: 'Gestionar Usuarios, Perfiles y Ajustes', desc: 'Acceso al Centro de Control y administración de operarios/PINs.' },
];

export const FULL_ADMIN_PERMISSIONS = {
  sections: {
    home: true,
    pos: true,
    'bento-teishoku': true,
    preparations: true,
    warehouse: true,
    contacts: true,
    flyers: true,
    analytics: true,
    settings: true,
  },
  warehouse_tabs: { catalog: true, stock: true },
  contacts_tabs: { providers: true, customers: true },
  analytics_tabs: { sales: true, mrp: true, financial: true },
  can_view_costs: true,
  can_edit_catalog: true,
  can_edit_recipes: true,
  can_create_supplier_orders: true,
  can_apply_discounts: true,
  can_void_orders: true,
  can_manage_cash_register: true,
  can_use_nana: true,
  can_manage_users_settings: true,
};

export const RESTRICTED_FALLBACK_PERMISSIONS = {
  sections: {
    home: false,
    pos: true,
    'bento-teishoku': false,
    preparations: false,
    warehouse: false,
    contacts: true,
    flyers: false,
    analytics: false,
    settings: false,
  },
  warehouse_tabs: { catalog: false, stock: false },
  contacts_tabs: { providers: false, customers: true },
  analytics_tabs: { sales: false, mrp: false, financial: false },
  can_view_costs: false,
  can_edit_catalog: false,
  can_edit_recipes: false,
  can_create_supplier_orders: false,
  can_apply_discounts: false,
  can_void_orders: false,
  can_manage_cash_register: false,
  can_use_nana: false,
  can_manage_users_settings: false,
};

export function normalizePermissions(raw, roleId = null) {
  if (roleId === 'admin') {
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
      sections: { ...FULL_ADMIN_PERMISSIONS.sections, ...(src.sections || {}), settings: true },
      warehouse_tabs: { ...FULL_ADMIN_PERMISSIONS.warehouse_tabs, ...(src.warehouse_tabs || {}) },
      contacts_tabs: { ...FULL_ADMIN_PERMISSIONS.contacts_tabs, ...(src.contacts_tabs || {}) },
      analytics_tabs: { ...FULL_ADMIN_PERMISSIONS.analytics_tabs, ...(src.analytics_tabs || {}) },
      can_view_costs: src.can_view_costs !== undefined ? Boolean(src.can_view_costs) : true,
      can_edit_catalog: src.can_edit_catalog !== undefined ? Boolean(src.can_edit_catalog) : true,
      can_edit_recipes: src.can_edit_recipes !== undefined ? Boolean(src.can_edit_recipes) : true,
      can_create_supplier_orders: src.can_create_supplier_orders !== undefined ? Boolean(src.can_create_supplier_orders) : true,
      can_apply_discounts: src.can_apply_discounts !== undefined ? Boolean(src.can_apply_discounts) : true,
      can_void_orders: src.can_void_orders !== undefined ? Boolean(src.can_void_orders) : true,
      can_manage_cash_register: src.can_manage_cash_register !== undefined ? Boolean(src.can_manage_cash_register) : true,
      can_use_nana: src.can_use_nana !== undefined ? Boolean(src.can_use_nana) : true,
      can_manage_users_settings: true,
    };
  }

  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    sections: {
      home: Boolean(src.sections?.home),
      pos: Boolean(src.sections?.pos),
      'bento-teishoku': Boolean(src.sections?.['bento-teishoku']),
      preparations: Boolean(src.sections?.preparations),
      warehouse: Boolean(src.sections?.warehouse),
      contacts: Boolean(src.sections?.contacts),
      flyers: Boolean(src.sections?.flyers),
      analytics: Boolean(src.sections?.analytics),
      settings: Boolean(src.sections?.settings),
    },
    warehouse_tabs: {
      catalog: Boolean(src.warehouse_tabs?.catalog),
      stock: Boolean(src.warehouse_tabs?.stock),
    },
    contacts_tabs: {
      providers: Boolean(src.contacts_tabs?.providers),
      customers: Boolean(src.contacts_tabs?.customers),
    },
    analytics_tabs: {
      sales: Boolean(src.analytics_tabs?.sales),
      mrp: Boolean(src.analytics_tabs?.mrp),
      financial: Boolean(src.analytics_tabs?.financial),
    },
    can_view_costs: Boolean(src.can_view_costs),
    can_edit_catalog: Boolean(src.can_edit_catalog),
    can_edit_recipes: Boolean(src.can_edit_recipes),
    can_create_supplier_orders: Boolean(src.can_create_supplier_orders),
    can_apply_discounts: Boolean(src.can_apply_discounts),
    can_void_orders: Boolean(src.can_void_orders),
    can_manage_cash_register: Boolean(src.can_manage_cash_register),
    can_use_nana: src.can_use_nana !== undefined ? Boolean(src.can_use_nana) : roleId === 'head_chef',
    can_manage_users_settings: Boolean(src.can_manage_users_settings),
  };
}

export function pathToSectionId(pathname) {
  const p = String(pathname || '/').toLowerCase();
  if (p === '/' || p === '') return 'home';
  if (p.startsWith('/pos')) return 'pos';
  if (p.startsWith('/bento-teishoku') || p.startsWith('/bento-maker')) return 'bento-teishoku';
  if (p.startsWith('/preparations') || p.startsWith('/recipes')) return 'preparations';
  if (p.startsWith('/almacen') || p.startsWith('/warehouse') || p.startsWith('/ingredients') || p.startsWith('/operations')) return 'warehouse';
  if (p.startsWith('/contactos') || p.startsWith('/contacts') || p.startsWith('/providers') || p.startsWith('/customers')) return 'contacts';
  if (p.startsWith('/flyers')) return 'flyers';
  if (p.startsWith('/analytics')) return 'analytics';
  if (p.startsWith('/settings')) return 'settings';
  return 'home';
}

export function canAccessPath(pathname, permissions) {
  if (!permissions) return false;
  const secId = pathToSectionId(pathname);
  return Boolean(permissions.sections?.[secId]);
}

export function getFirstAllowedRoute(permissions, preferredRoute = '/') {
  if (preferredRoute && canAccessPath(preferredRoute, permissions)) {
    return preferredRoute;
  }
  const order = [
    { id: 'pos', path: '/pos' },
    { id: 'home', path: '/' },
    { id: 'preparations', path: '/preparations' },
    { id: 'bento-teishoku', path: '/bento-teishoku' },
    { id: 'warehouse', path: '/almacen' },
    { id: 'contacts', path: '/contactos' },
    { id: 'analytics', path: '/analytics' },
    { id: 'flyers', path: '/flyers' },
    { id: 'settings', path: '/settings' },
  ];
  for (const item of order) {
    if (permissions?.sections?.[item.id]) return item.path;
  }
  return '/pos';
}

export function canUseNana(staff) {
  if (!staff) return false;
  if (staff.role_id === 'admin') return staff.permissions?.can_use_nana !== false;
  return Boolean(staff.permissions?.can_use_nana);
}
