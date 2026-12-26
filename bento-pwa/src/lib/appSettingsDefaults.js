/**
 * Fuente única de verdad para el catálogo de navegación y los valores por defecto
 * del Centro de Control de BaChan (public.app_settings).
 */

export const APP_SETTINGS_CACHE_KEY = 'bachan_app_settings_cache_v1';

export const NAV_ITEMS_CATALOG = [
  {
    id: 'home',
    path: '/',
    label: 'Inicio',
    mobileLabel: 'Inicio',
    homeTitle: 'Inicio',
    homeDesc: 'Panel principal',
    iconName: 'LayoutGrid',
    showInHome: false,
    lockedVisible: false,
    defaultVisibleDesktop: true,
    defaultVisibleMobile: true,
  },
  {
    id: 'pos',
    path: '/pos',
    label: 'TPV',
    mobileLabel: 'TPV',
    homeTitle: 'TPV / Caja',
    homeDesc: 'Cobro rápido y gestión de pedidos',
    iconName: 'ShoppingBag',
    showInHome: true,
    lockedVisible: false,
    defaultVisibleDesktop: true,
    defaultVisibleMobile: true,
  },
  {
    id: 'bento-teishoku',
    path: '/bento-teishoku',
    label: 'Bento&Teishoku',
    mobileLabel: 'Bento',
    homeTitle: 'Bento&Teishoku',
    homeDesc: 'Ensamblaje de bentos, teishoku y carta TPV',
    iconName: 'UtensilsCrossed',
    showInHome: true,
    lockedVisible: false,
    defaultVisibleDesktop: true,
    defaultVisibleMobile: true,
  },
  {
    id: 'preparations',
    path: '/preparations',
    label: 'Elaboraciones',
    mobileLabel: 'Elabs',
    homeTitle: 'Elaboraciones',
    homeDesc: 'Mise en place, recetas base y escandallos',
    iconName: 'CookingPot',
    showInHome: true,
    lockedVisible: false,
    defaultVisibleDesktop: true,
    defaultVisibleMobile: true,
  },
  {
    id: 'warehouse',
    path: '/almacen',
    label: 'Almacén',
    mobileLabel: 'Almacén',
    homeTitle: 'Almacén',
    homeDesc: 'Catálogo de insumos, control de stock y pedidos a proveedores',
    iconName: 'Package',
    showInHome: true,
    lockedVisible: false,
    defaultVisibleDesktop: true,
    defaultVisibleMobile: true,
  },
  {
    id: 'contacts',
    path: '/contactos',
    label: 'Contactos',
    mobileLabel: 'Contactos',
    homeTitle: 'Contactos',
    homeDesc: 'Proveedores, tarifas, KPIs y fichas de clientes',
    iconName: 'Users',
    showInHome: true,
    lockedVisible: false,
    defaultVisibleDesktop: true,
    defaultVisibleMobile: true,
  },
  {
    id: 'flyers',
    path: '/flyers',
    label: 'Flyers',
    mobileLabel: 'Flyers',
    homeTitle: 'Flyers & Menús',
    homeDesc: 'Publicidad visual y menú semanal WhatsApp',
    iconName: 'Palette',
    showInHome: true,
    lockedVisible: false,
    defaultVisibleDesktop: true,
    defaultVisibleMobile: true,
  },
  {
    id: 'analytics',
    path: '/analytics',
    label: 'Analítica',
    mobileLabel: 'Datos',
    homeTitle: 'Analítica',
    homeDesc: 'Dashboard, MRP, Control Financiero e Historial',
    iconName: 'BarChart3',
    showInHome: true,
    lockedVisible: false,
    defaultVisibleDesktop: false,
    defaultVisibleMobile: false,
  },
  {
    id: 'settings',
    path: '/settings',
    label: 'Ajustes',
    mobileLabel: 'Ajustes',
    homeTitle: 'Ajustes',
    homeDesc: 'Centro de control y configuración global',
    iconName: 'Settings',
    showInHome: true,
    lockedVisible: true,
    defaultVisibleDesktop: true,
    defaultVisibleMobile: true,
  },
];

export const NAV_CATALOG_MAP = Object.fromEntries(
  NAV_ITEMS_CATALOG.map(item => [item.id, item])
);

export const DEFAULT_NAVIGATION_CONFIG = {
  syncHomeOrder: true,
  items: NAV_ITEMS_CATALOG.map(item => ({
    id: item.id,
    visibleDesktop: item.defaultVisibleDesktop,
    visibleMobile: item.defaultVisibleMobile,
  })),
};

export const DEFAULT_COSTING_CONFIG = {
  laborCostPerHour: 6.0,
  targetMarginPct: 70,
  defaultPrepTimeMin: 15,
  timePresets: [5, 10, 15, 20, 25, 30, 45, 60],
  servingWeightPresets: [100, 150, 200],
  highCostWarningEur: 1000,
};

export const DEFAULT_FLOORPLAN_LABELS = [
  { id: 'lbl_terrace', text: 'TERRAZA EXTERIOR', x: 14, y: 4.5, visible: true, arrowDirection: 'none', variant: 'zone' },
  { id: 'lbl_entrance', text: 'Entrada Principal', x: 24, y: 18.2, visible: true, arrowDirection: 'down', variant: 'badge' },
  { id: 'lbl_sala', text: 'SALA INTERIOR', x: 31, y: 21.5, visible: true, arrowDirection: 'none', variant: 'zone' },
  { id: 'lbl_bar', text: 'BARRA', x: 73, y: 23.5, visible: true, arrowDirection: 'none', variant: 'zone' },
  { id: 'lbl_bar_staff', text: 'Zona Camarero', x: 87, y: 47, visible: true, arrowDirection: 'none', variant: 'subtle' },
  { id: 'lbl_kitchen', text: 'COCINA', x: 74, y: 55.5, visible: true, arrowDirection: 'none', variant: 'zone' },
  { id: 'lbl_pass', text: 'Ventana / Pase', x: 73, y: 76, visible: true, arrowDirection: 'left', variant: 'highlight' },
  { id: 'lbl_wc_women', text: 'Baño Señoras', x: 17, y: 91, visible: true, arrowDirection: 'none', variant: 'room' },
  { id: 'lbl_storage', text: 'Almacén Privado', x: 49, y: 91, visible: true, arrowDirection: 'none', variant: 'room' },
  { id: 'lbl_wc_men', text: 'Baño Hombres', x: 82, y: 91, visible: true, arrowDirection: 'none', variant: 'room' },
];

export const DEFAULT_FLOORPLAN_LAYOUT = {
  canvasWidth: 680,
  canvasHeight: 900,
  terraceHeightPct: 16,
  salaWidthPct: 63,
  barHeightPct: 33, // within the total canvas (between terrace end and kitchen start)
  backHeightPct: 14,
  wcWomenWidthPct: 30,
  storageWidthPct: 34,
  labels: DEFAULT_FLOORPLAN_LABELS,
};

export function normalizeFloorplanLayout(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const rawLabels = Array.isArray(src.labels) && src.labels.length > 0
    ? src.labels
    : DEFAULT_FLOORPLAN_LABELS;
  const labels = rawLabels
    .filter((l) => l && typeof l === 'object' && l.id)
    .map((l) => ({
      id: String(l.id),
      text: typeof l.text === 'string' ? l.text : '',
      x: clampNumber(l.x, 2, 98, 50),
      y: clampNumber(l.y, 2, 98, 50),
      visible: l.visible !== false,
      arrowDirection: ['none', 'left', 'right', 'up', 'down'].includes(l.arrowDirection) ? l.arrowDirection : 'none',
      variant: ['zone', 'badge', 'subtle', 'highlight', 'room'].includes(l.variant) ? l.variant : 'zone',
    }));

  return {
    canvasWidth: Math.round(clampNumber(src.canvasWidth, 560, 860, DEFAULT_FLOORPLAN_LAYOUT.canvasWidth)),
    canvasHeight: Math.round(clampNumber(src.canvasHeight, 720, 1150, DEFAULT_FLOORPLAN_LAYOUT.canvasHeight)),
    terraceHeightPct: Math.round(clampNumber(src.terraceHeightPct, 10, 28, DEFAULT_FLOORPLAN_LAYOUT.terraceHeightPct)),
    salaWidthPct: Math.round(clampNumber(src.salaWidthPct, 45, 75, DEFAULT_FLOORPLAN_LAYOUT.salaWidthPct)),
    barHeightPct: Math.round(clampNumber(src.barHeightPct, 20, 48, DEFAULT_FLOORPLAN_LAYOUT.barHeightPct)),
    backHeightPct: Math.round(clampNumber(src.backHeightPct, 8, 22, DEFAULT_FLOORPLAN_LAYOUT.backHeightPct)),
    wcWomenWidthPct: Math.round(clampNumber(src.wcWomenWidthPct, 18, 45, DEFAULT_FLOORPLAN_LAYOUT.wcWomenWidthPct)),
    storageWidthPct: Math.round(clampNumber(src.storageWidthPct, 20, 50, DEFAULT_FLOORPLAN_LAYOUT.storageWidthPct)),
    labels,
  };
}

export const DEFAULT_BUSINESS_CONFIG = {
  brandName: 'BaChan',
  brandSubtitle: 'TRADICIÓN PRIVADA',
  currencySymbol: '€',
  tpvTaxRatePct: 10,
  tpvDefaultChannel: 'Local',
  seating_terrace: 12,
  seating_interior: 20,
  publicShowAllergens: true,
  tpvShowAllergens: true,
  publicShowOutOfStock: false,
  publicLunchStart: '13:00',
  publicLunchEnd: '16:00',
  publicDinnerStart: '20:00',
  publicDinnerEnd: '23:30',
  qrOrderingPaused: false,
  qrPauseMessage: 'Cocina a máxima capacidad en este momento. Vuelve a intentarlo en unos minutos o avisa a tu camarero.',
  qrEstimatedWaitMin: 15,
  issuerLegalName: '',
  issuerTradeName: 'BaChan Teishoku & Izakaya',
  issuerNif: '',
  issuerFiscalAddress: 'Calle del Perú, San Gabriel',
  issuerPostalCode: '03008',
  issuerCity: 'Alicante',
  issuerProvince: 'Alicante',
  verifactuLegend: 'Factura verificable en la sede electrónica de la AEAT (VERI*FACTU · RD 1007/2023)',
  verifactuMode: 'prepared',
  priceSurgeThresholdPct: 5,
  floorplanLayout: DEFAULT_FLOORPLAN_LAYOUT,
};



export const DEFAULT_OPERATIONS_UX_CONFIG = {
  requirePositiveMinStock: true,
  providerKpiWindowDays: 30,
  priceIncreaseAlertPct: 5,
  savingsMinPct: 1,
  defaultListView: 'auto', // 'auto' | 'grid' | 'list'
  confirmBeforeDelete: true,
  landingRoute: '/',
  warehouse_show_descriptions: true,
  warehouse_show_status_badges: true,
  warehouse_show_abc_badge: true,
  warehouse_show_filter_pills: true,
};

export const DEFAULT_MRP_STOCK_CONFIG = {
  defaultMinDays: 3,
  defaultMaxDays: 7,
  roundToPurchaseFormat: true,
  categoryOverrides: {},
  providerOverrides: {},
  lastAppliedAt: null,
  lastUpdatedCount: null,
};

export const DEFAULT_LOGIN_BACKDROP = {
  mode: 'logo', // 'logo' | 'image' | 'video'
  imageUrl: '',
  videoUrl: '',
};

export const DEFAULT_SECURITY_CONFIG = {
  allowLegacyMasterKey: true,
  autoLockMinutes: 0, // 0 | 5 | 10 | 15
  login_backdrop: DEFAULT_LOGIN_BACKDROP,
};

export const DEFAULT_EXTERNAL_CATALOGS_CONFIG = {
  catalogs: [
    {
      id: 'comminport',
      providerName: 'Comminport',
      label: 'Catálogo Cominport 4T 2026 - Base Escandallo',
      spreadsheetId: '1Naaic3HfffUuC0_npQHDKfrUG5BMiCDBe5JhGT3hicA',
      sheetName: 'Catálogo Completo',
    },
    {
      id: 'tokio_ya',
      providerName: 'Tokio Ya',
      label: 'Catálogo Tokyo-Ya 2026 - Base Escandallo',
      spreadsheetId: '1TRVB68HLnwADlFxxWJhgBw7Z3r8dCBjmT_4F34kXsNs',
      sheetName: 'Catálogo Completo',
    },
    {
      id: 'exclusivas_ramirez',
      providerName: 'Exclusivas Ramírez',
      label: 'Catálogo Exclusivas Ramírez 2026 - Base Escandallo',
      spreadsheetId: '1DeERwdMs2H8XLVyWjREMSGCBP34fQ_tF5p-F-B6QTMQ',
      sheetName: 'Catálogo Completo',
    },
    {
      id: 'disbesa',
      providerName: 'Disbesa',
      label: 'Catálogo Disbesa 2026 - Base Escandallo',
      spreadsheetId: '1kWoKKw_XiThAEowb-1pvcYs6Tx6XU9IewTbn98jzwhE',
      sheetName: 'Catálogo Completo',
    },
    {
      id: 'mahou',
      providerName: 'Mahou',
      label: 'Catálogo Mahou 2026 - Base Escandallo',
      spreadsheetId: '1qXluh5WPydquf3PYqkg3BKzPT2uARMfNVFJpxBy2ZBA',
      sheetName: 'Catálogo Completo',
    },
  ],
};

export const DEFAULT_TPV_HIDDEN_CATEGORIES = {
  hiddenIds: [],
};

export const DEFAULT_APP_SETTINGS = {
  navigation_config: DEFAULT_NAVIGATION_CONFIG,
  costing_config: DEFAULT_COSTING_CONFIG,
  business_config: DEFAULT_BUSINESS_CONFIG,
  operations_ux_config: DEFAULT_OPERATIONS_UX_CONFIG,
  mrp_stock_config: DEFAULT_MRP_STOCK_CONFIG,
  security_config: DEFAULT_SECURITY_CONFIG,
  external_catalogs_config: DEFAULT_EXTERNAL_CATALOGS_CONFIG,
  tpv_hidden_categories: DEFAULT_TPV_HIDDEN_CATEGORIES,
};

const clampNumber = (val, min, max, fallback) => {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(n, min), max);
};

const normalizeIntArray = (arr, min, max, fallback) => {
  if (!Array.isArray(arr)) return fallback;
  const clean = Array.from(
    new Set(
      arr
        .map(v => Math.round(Number(v)))
        .filter(v => Number.isFinite(v) && v >= min && v <= max)
    )
  ).sort((a, b) => a - b);
  return clean.length > 0 ? clean : fallback;
};

const LEGACY_NAV_ID_MAP = {
  ingredients: 'warehouse',
  operations: 'warehouse',
  providers: 'contacts',
  customers: 'contacts',
};

export function normalizeNavigationConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const rawItems = Array.isArray(src.items) ? src.items : [];
  const indexById = new Map();
  const normalized = [];

  for (const entry of rawItems) {
    const rawId = entry?.id;
    const mappedId = LEGACY_NAV_ID_MAP[rawId] || rawId;
    const meta = NAV_CATALOG_MAP[mappedId];
    if (!meta) continue;

    const visDesktop = meta.lockedVisible ? true : Boolean(entry.visibleDesktop ?? meta.defaultVisibleDesktop);
    const visMobile = meta.lockedVisible ? true : Boolean(entry.visibleMobile ?? meta.defaultVisibleMobile);

    if (indexById.has(mappedId)) {
      // Si existían varias claves legacy (ej. ingredients + operations), fusionar visibilidad con OR
      const existing = normalized[indexById.get(mappedId)];
      existing.visibleDesktop = meta.lockedVisible ? true : (existing.visibleDesktop || visDesktop);
      existing.visibleMobile = meta.lockedVisible ? true : (existing.visibleMobile || visMobile);
      continue;
    }

    indexById.set(mappedId, normalized.length);
    normalized.push({
      id: mappedId,
      visibleDesktop: visDesktop,
      visibleMobile: visMobile,
    });
  }

  // Anexar automáticamente cualquier nueva sección del catálogo que no estuviera guardada
  for (const meta of NAV_ITEMS_CATALOG) {
    if (indexById.has(meta.id)) continue;
    indexById.set(meta.id, normalized.length);
    normalized.push({
      id: meta.id,
      visibleDesktop: meta.lockedVisible ? true : meta.defaultVisibleDesktop,
      visibleMobile: meta.lockedVisible ? true : meta.defaultVisibleMobile,
    });
  }

  return {
    syncHomeOrder: src.syncHomeOrder !== undefined ? Boolean(src.syncHomeOrder) : true,
    items: normalized,
  };
}

export function normalizeCostingConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const timePresets = normalizeIntArray(src.timePresets, 1, 600, DEFAULT_COSTING_CONFIG.timePresets);
  const servingWeightPresets = normalizeIntArray(src.servingWeightPresets, 10, 5000, DEFAULT_COSTING_CONFIG.servingWeightPresets);
  return {
    laborCostPerHour: clampNumber(src.laborCostPerHour, 0, 500, DEFAULT_COSTING_CONFIG.laborCostPerHour),
    targetMarginPct: clampNumber(src.targetMarginPct, 10, 95, DEFAULT_COSTING_CONFIG.targetMarginPct),
    defaultPrepTimeMin: clampNumber(src.defaultPrepTimeMin, 1, 600, DEFAULT_COSTING_CONFIG.defaultPrepTimeMin),
    timePresets,
    servingWeightPresets,
    highCostWarningEur: clampNumber(src.highCostWarningEur, 10, 100000, DEFAULT_COSTING_CONFIG.highCostWarningEur),
  };
}

export function normalizeBusinessConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const allowedChannels = ['Local', 'Take-Away', 'Delivery', 'Recogida', 'Mesa', 'Para Llevar'];
  return {
    brandName: typeof src.brandName === 'string' && src.brandName.trim() ? src.brandName.trim() : DEFAULT_BUSINESS_CONFIG.brandName,
    brandSubtitle: typeof src.brandSubtitle === 'string' ? src.brandSubtitle.trim() : DEFAULT_BUSINESS_CONFIG.brandSubtitle,
    currencySymbol: typeof src.currencySymbol === 'string' && src.currencySymbol.trim() ? src.currencySymbol.trim().slice(0, 4) : '€',
    tpvTaxRatePct: clampNumber(src.tpvTaxRatePct, 0, 50, DEFAULT_BUSINESS_CONFIG.tpvTaxRatePct),
    tpvDefaultChannel: allowedChannels.includes(src.tpvDefaultChannel) ? src.tpvDefaultChannel : DEFAULT_BUSINESS_CONFIG.tpvDefaultChannel,
    seating_terrace: Math.round(clampNumber(src.seating_terrace, 0, 500, DEFAULT_BUSINESS_CONFIG.seating_terrace)),
    seating_interior: Math.round(clampNumber(src.seating_interior, 0, 500, DEFAULT_BUSINESS_CONFIG.seating_interior)),
    publicShowAllergens: src.publicShowAllergens !== undefined ? Boolean(src.publicShowAllergens) : true,
    tpvShowAllergens: src.tpvShowAllergens !== undefined ? Boolean(src.tpvShowAllergens) : true,
    publicShowOutOfStock: src.publicShowOutOfStock !== undefined ? Boolean(src.publicShowOutOfStock) : false,
    publicLunchStart: typeof src.publicLunchStart === 'string' && src.publicLunchStart ? src.publicLunchStart : DEFAULT_BUSINESS_CONFIG.publicLunchStart,
    publicLunchEnd: typeof src.publicLunchEnd === 'string' && src.publicLunchEnd ? src.publicLunchEnd : DEFAULT_BUSINESS_CONFIG.publicLunchEnd,
    publicDinnerStart: typeof src.publicDinnerStart === 'string' && src.publicDinnerStart ? src.publicDinnerStart : DEFAULT_BUSINESS_CONFIG.publicDinnerStart,
    publicDinnerEnd: typeof src.publicDinnerEnd === 'string' && src.publicDinnerEnd ? src.publicDinnerEnd : DEFAULT_BUSINESS_CONFIG.publicDinnerEnd,
    qrOrderingPaused: Boolean(src.qrOrderingPaused ?? DEFAULT_BUSINESS_CONFIG.qrOrderingPaused),
    qrPauseMessage: typeof src.qrPauseMessage === 'string' && src.qrPauseMessage.trim()
      ? src.qrPauseMessage.trim()
      : DEFAULT_BUSINESS_CONFIG.qrPauseMessage,
    qrEstimatedWaitMin: Math.round(clampNumber(src.qrEstimatedWaitMin, 0, 180, DEFAULT_BUSINESS_CONFIG.qrEstimatedWaitMin)),
    issuerLegalName: typeof src.issuerLegalName === 'string' ? src.issuerLegalName.trim() : DEFAULT_BUSINESS_CONFIG.issuerLegalName,
    issuerTradeName: typeof src.issuerTradeName === 'string' && src.issuerTradeName.trim()
      ? src.issuerTradeName.trim()
      : (typeof src.brandName === 'string' && src.brandName.trim() ? src.brandName.trim() : DEFAULT_BUSINESS_CONFIG.issuerTradeName),
    issuerNif: typeof src.issuerNif === 'string' ? src.issuerNif.toUpperCase().replace(/[\s.-]/g, '').trim() : DEFAULT_BUSINESS_CONFIG.issuerNif,
    issuerFiscalAddress: typeof src.issuerFiscalAddress === 'string' ? src.issuerFiscalAddress.trim() : DEFAULT_BUSINESS_CONFIG.issuerFiscalAddress,
    issuerPostalCode: typeof src.issuerPostalCode === 'string' ? src.issuerPostalCode.trim() : DEFAULT_BUSINESS_CONFIG.issuerPostalCode,
    issuerCity: typeof src.issuerCity === 'string' ? src.issuerCity.trim() : DEFAULT_BUSINESS_CONFIG.issuerCity,
    issuerProvince: typeof src.issuerProvince === 'string' ? src.issuerProvince.trim() : DEFAULT_BUSINESS_CONFIG.issuerProvince,
    verifactuLegend: typeof src.verifactuLegend === 'string' && src.verifactuLegend.trim()
      ? src.verifactuLegend.trim()
      : DEFAULT_BUSINESS_CONFIG.verifactuLegend,
    verifactuMode: ['prepared', 'test_aeat', 'live_aeat'].includes(src.verifactuMode)
      ? src.verifactuMode
      : DEFAULT_BUSINESS_CONFIG.verifactuMode,
    priceSurgeThresholdPct: clampNumber(
      src.priceSurgeThresholdPct,
      1,
      100,
      DEFAULT_BUSINESS_CONFIG.priceSurgeThresholdPct
    ),
    floorplanLayout: normalizeFloorplanLayout(src.floorplanLayout),
  };
}

const LEGACY_LANDING_ROUTE_MAP = {
  '/ingredients': '/almacen',
  '/operations': '/almacen',
  '/providers': '/contactos',
  '/customers': '/contactos',
};

export function normalizeOperationsUxConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const allowedViews = ['auto', 'grid', 'list'];
  const allowedRoutes = ['/', '/pos', '/bento-teishoku', '/preparations', '/almacen', '/contactos', '/analytics'];
  const migratedRoute = LEGACY_LANDING_ROUTE_MAP[src.landingRoute] || src.landingRoute;
  return {
    requirePositiveMinStock: src.requirePositiveMinStock !== undefined ? Boolean(src.requirePositiveMinStock) : true,
    providerKpiWindowDays: clampNumber(src.providerKpiWindowDays, 7, 365, DEFAULT_OPERATIONS_UX_CONFIG.providerKpiWindowDays),
    priceIncreaseAlertPct: clampNumber(src.priceIncreaseAlertPct, 0.5, 100, DEFAULT_OPERATIONS_UX_CONFIG.priceIncreaseAlertPct),
    savingsMinPct: clampNumber(src.savingsMinPct, 0.5, 50, DEFAULT_OPERATIONS_UX_CONFIG.savingsMinPct),
    defaultListView: allowedViews.includes(src.defaultListView) ? src.defaultListView : 'auto',
    confirmBeforeDelete: src.confirmBeforeDelete !== undefined ? Boolean(src.confirmBeforeDelete) : true,
    landingRoute: allowedRoutes.includes(migratedRoute) ? migratedRoute : '/',
    warehouse_show_descriptions: src.warehouse_show_descriptions !== undefined ? Boolean(src.warehouse_show_descriptions) : true,
    warehouse_show_status_badges: src.warehouse_show_status_badges !== undefined ? Boolean(src.warehouse_show_status_badges) : true,
    warehouse_show_abc_badge: src.warehouse_show_abc_badge !== undefined ? Boolean(src.warehouse_show_abc_badge) : true,
    warehouse_show_filter_pills: src.warehouse_show_filter_pills !== undefined ? Boolean(src.warehouse_show_filter_pills) : true,
  };
}

export function normalizeMrpOverrides(rawMap) {
  if (!rawMap || typeof rawMap !== 'object') return {};
  const clean = {};
  for (const [id, entry] of Object.entries(rawMap)) {
    if (!id || !entry || typeof entry !== 'object') continue;
    const minVal = entry.minDays !== '' && entry.minDays !== null && entry.minDays !== undefined
      ? clampNumber(entry.minDays, 0.5, 365, null)
      : null;
    const maxVal = entry.maxDays !== '' && entry.maxDays !== null && entry.maxDays !== undefined
      ? clampNumber(entry.maxDays, 0.5, 365, null)
      : null;
    if (minVal !== null || maxVal !== null) {
      clean[id] = {
        ...(minVal !== null ? { minDays: minVal } : {}),
        ...(maxVal !== null ? { maxDays: maxVal } : {}),
      };
    }
  }
  return clean;
}

export function normalizeMrpStockConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const defaultMinDays = clampNumber(src.defaultMinDays, 0.5, 180, DEFAULT_MRP_STOCK_CONFIG.defaultMinDays);
  const defaultMaxDays = Math.max(
    defaultMinDays,
    clampNumber(src.defaultMaxDays, 0.5, 365, DEFAULT_MRP_STOCK_CONFIG.defaultMaxDays)
  );
  return {
    defaultMinDays,
    defaultMaxDays,
    roundToPurchaseFormat: src.roundToPurchaseFormat !== undefined ? Boolean(src.roundToPurchaseFormat) : true,
    categoryOverrides: normalizeMrpOverrides(src.categoryOverrides),
    providerOverrides: normalizeMrpOverrides(src.providerOverrides),
    lastAppliedAt: typeof src.lastAppliedAt === 'string' && src.lastAppliedAt ? src.lastAppliedAt : null,
    lastUpdatedCount:
      src.lastUpdatedCount !== null && src.lastUpdatedCount !== undefined && Number.isFinite(Number(src.lastUpdatedCount))
        ? Math.max(0, Math.round(Number(src.lastUpdatedCount)))
        : null,
  };
}

export function normalizeSecurityConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const allowedLock = [0, 5, 10, 15];
  const parsedMinutes = Number(src.autoLockMinutes);
  const rawBackdrop = src.login_backdrop && typeof src.login_backdrop === 'object' ? src.login_backdrop : {};
  const allowedModes = ['logo', 'image', 'video'];
  return {
    allowLegacyMasterKey:
      src.allowLegacyMasterKey !== undefined ? Boolean(src.allowLegacyMasterKey) : true,
    autoLockMinutes: allowedLock.includes(parsedMinutes) ? parsedMinutes : 0,
    login_backdrop: {
      mode: allowedModes.includes(rawBackdrop.mode) ? rawBackdrop.mode : 'logo',
      imageUrl: typeof rawBackdrop.imageUrl === 'string' ? rawBackdrop.imageUrl.trim() : '',
      videoUrl: typeof rawBackdrop.videoUrl === 'string' ? rawBackdrop.videoUrl.trim() : '',
    },
  };
}

export function extractGoogleSpreadsheetId(rawInput) {
  const txt = typeof rawInput === 'string' ? rawInput.trim() : '';
  if (!txt) return '';
  const match = txt.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (match && match[1]) return match[1];
  return txt.replace(/\s+/g, '');
}

export function normalizeExternalCatalogsConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const rawList = Array.isArray(src.catalogs) ? src.catalogs : [];
  const byId = new Map();
  for (const item of rawList) {
    if (item?.id) byId.set(item.id, item);
  }
  const merged = DEFAULT_EXTERNAL_CATALOGS_CONFIG.catalogs.map((def) => {
    const incoming = byId.get(def.id) || {};
    return {
      id: def.id,
      providerName:
        typeof incoming.providerName === 'string' && incoming.providerName.trim()
          ? incoming.providerName.trim()
          : def.providerName,
      label:
        typeof incoming.label === 'string' && incoming.label.trim()
          ? incoming.label.trim()
          : def.label,
      spreadsheetId: extractGoogleSpreadsheetId(incoming.spreadsheetId) || def.spreadsheetId,
      sheetName:
        typeof incoming.sheetName === 'string' && incoming.sheetName.trim()
          ? incoming.sheetName.trim()
          : def.sheetName,
    };
  });
  // Preservar catálogos adicionales personalizados si existieran
  for (const item of rawList) {
    if (item?.id && !merged.some((m) => m.id === item.id)) {
      merged.push({
        id: String(item.id),
        providerName: String(item.providerName || item.id).trim(),
        label: String(item.label || item.providerName || item.id).trim(),
        spreadsheetId: extractGoogleSpreadsheetId(item.spreadsheetId),
        sheetName: String(item.sheetName || 'Catálogo Completo').trim(),
      });
    }
  }
  return { catalogs: merged };
}

export function normalizeTpvHiddenCategories(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const list = Array.isArray(src.hiddenIds) ? src.hiddenIds : Array.isArray(raw) ? raw : [];
  return {
    hiddenIds: Array.from(new Set(list.map((id) => String(id)).filter(Boolean))),
  };
}

export function normalizeAllAppSettings(rawMap = {}) {
  return {
    navigation_config: normalizeNavigationConfig(rawMap.navigation_config),
    costing_config: normalizeCostingConfig(rawMap.costing_config),
    business_config: normalizeBusinessConfig(rawMap.business_config),
    operations_ux_config: normalizeOperationsUxConfig(rawMap.operations_ux_config),
    mrp_stock_config: normalizeMrpStockConfig(rawMap.mrp_stock_config),
    security_config: normalizeSecurityConfig(rawMap.security_config),
    external_catalogs_config: normalizeExternalCatalogsConfig(rawMap.external_catalogs_config),
    tpv_hidden_categories: normalizeTpvHiddenCategories(rawMap.tpv_hidden_categories),
  };
}

export function getOrderedNavItems(navigationConfig) {
  const norm = normalizeNavigationConfig(navigationConfig);
  return norm.items
    .map(entry => {
      const meta = NAV_CATALOG_MAP[entry.id];
      if (!meta) return null;
      return {
        ...meta,
        visibleDesktop: meta.lockedVisible ? true : entry.visibleDesktop,
        visibleMobile: meta.lockedVisible ? true : entry.visibleMobile,
      };
    })
    .filter(Boolean);
}

export function getOrderedHomeItems(navigationConfig) {
  const norm = normalizeNavigationConfig(navigationConfig);
  if (!norm.syncHomeOrder) {
    return NAV_ITEMS_CATALOG.filter(item => item.showInHome);
  }
  return getOrderedNavItems(norm).filter(item => item.showInHome);
}
