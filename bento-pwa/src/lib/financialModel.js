/**
 * Motor de Control Financiero y Punto de Equilibrio — BaChan Bento Box (Local c/ De Perú)
 * Alcance: Control operativo, márgenes, equilibrio operativo/vital, pace mensual y beneficio tras IRPF.
 * (Sin CapEx, sin amortización y sin cálculo de Payback.)
 */

export const DEFAULT_FIXED_COSTS_BREAKDOWN_M1 = [
  { key: 'alquiler', label: 'Alquiler local', amount: 700.00 },
  { key: 'personal', label: 'Personal + Seguridad Social', amount: 1016.38 },
  { key: 'prestamo', label: 'Cuota préstamo', amount: 510.03 },
  { key: 'suministros', label: 'Suministros (luz, agua, gas, internet)', amount: 340.00 },
  { key: 'autonomo_colab', label: 'Autónomo colaborador', amount: 224.00 },
  { key: 'marketing', label: 'Marketing y publicidad', amount: 120.00 },
  { key: 'ibi_basura_comunidad', label: 'IBI / Basura / Comunidad', amount: 106.29 },
  { key: 'limpieza_appcc', label: 'Limpieza y APPCC', amount: 100.00 },
  { key: 'reta', label: 'Cuota RETA', amount: 80.00 },
  { key: 'mantenimiento', label: 'Mantenimiento', amount: 80.00 },
  { key: 'seguro', label: 'Seguro del local', amount: 75.00 },
  { key: 'gestoria', label: 'Gestoría', amount: 50.00 },
  { key: 'tpv', label: 'Software / TPV', amount: 40.00 },
  { key: 'otros', label: 'Otros / Imprevistos', amount: 20.00 },
];

export const FINANCIAL_MODELS = {
  M1: {
    id: 'M1',
    name: 'M1 · Media Jornada (8 turnos)',
    schedule: 'M–X Mediodía, J–S Full · 1 Media Jornada · 8 turnos/sem',
    closedWeekdays: [0, 1], // Domingo (0) y Lunes (1)
    shiftsPerWeek: 8,
    monthly_fixed_costs: 3461.70,
    target_avg_ticket: 22.88,
    target_food_cost_pct: 28.65,
    operational_days_month: 22,
    breakdown: DEFAULT_FIXED_COSTS_BREAKDOWN_M1,
  },
  M2: {
    id: 'M2',
    name: 'M2 · Media Jornada (10 turnos)',
    schedule: 'M Noche, X–S Full, D Mediodía · 1 Media Jornada · 10 turnos/sem',
    closedWeekdays: [1], // Solo Lunes (1) cerrado
    shiftsPerWeek: 10,
    monthly_fixed_costs: 3511.70,
    target_avg_ticket: 22.88,
    target_food_cost_pct: 28.65,
    operational_days_month: 26,
    breakdown: DEFAULT_FIXED_COSTS_BREAKDOWN_M1.map(item =>
      item.key === 'suministros' ? { ...item, amount: 390.00 } : item
    ),
  },
  M3: {
    id: 'M3',
    name: 'M3 · Jornada Completa (10 turnos)',
    schedule: 'M–S Doble Turno · 1 Jornada Completa · 10 turnos/sem',
    closedWeekdays: [0, 1], // Domingo (0) y Lunes (1)
    shiftsPerWeek: 10,
    monthly_fixed_costs: 4528.07,
    target_avg_ticket: 23.35,
    target_food_cost_pct: 28.47,
    operational_days_month: 22,
    breakdown: DEFAULT_FIXED_COSTS_BREAKDOWN_M1.map(item => {
      if (item.key === 'personal') return { ...item, amount: 2032.75 };
      if (item.key === 'suministros') return { ...item, amount: 390.00 };
      return item;
    }),
  },
};

export const DEMAND_SCENARIOS = {
  negativo: {
    id: 'negativo',
    label: 'Negativo',
    terraceOccPct: 30,
    interiorOccPct: 40,
    rotation: 0.8,
  },
  conservador: {
    id: 'conservador',
    label: 'Conservador',
    terraceOccPct: 45,
    interiorOccPct: 55,
    rotation: 1.0,
  },
  neutral: {
    id: 'neutral',
    label: 'Neutral',
    terraceOccPct: 60,
    interiorOccPct: 70,
    rotation: 1.15,
  },
  optimista: {
    id: 'optimista',
    label: 'Optimista',
    terraceOccPct: 80,
    interiorOccPct: 85,
    rotation: 1.35,
  },
};

export const DEFAULT_FINANCIAL_SETTINGS = {
  id: 1,
  active_model: 'M1',
  active_scenario: 'neutral',
  monthly_fixed_costs: 3461.70,
  fixed_costs_breakdown: DEFAULT_FIXED_COSTS_BREAKDOWN_M1,
  owner_target_net_salary: 1200.00,
  irpf_provision_pct: 20.00,
  operational_days_month: 22,
  target_avg_ticket: 22.88,
  target_food_cost_pct: 28.65,
  extra_packaging_pct: 0.00,
  card_fee_pct: 1.00,
  delivery_commission_pct: 30.00,
  target_delivery_mix_pct: 0.00,
};

export function sumBreakdown(breakdown) {
  if (!Array.isArray(breakdown)) return 0;
  return Math.round(
    breakdown.reduce((sum, item) => sum + (Number(item?.amount) || 0), 0) * 100
  ) / 100;
}

export function isDeliveryOrder(order) {
  const ch = String(order?.table_id || '').toLowerCase();
  return ch.includes('delivery') || ch.includes('glovo') || ch.includes('uber') || ch.includes('just eat');
}

export function isElectronicPayment(order) {
  const pm = String(order?.payment_method || '').toLowerCase();
  return pm !== 'cash' && pm !== 'efectivo';
}

/**
 * Cuenta los días operativos transcurridos en el mes en curso hasta hoy,
 * excluyendo los días de cierre del modelo activo (M1/M3: D y L; M2: L).
 */
export function countElapsedOperationalDays(activeModelId, maxOpDays = 22, referenceDate = new Date()) {
  const model = FINANCIAL_MODELS[activeModelId] || FINANCIAL_MODELS.M1;
  const closedSet = new Set(model.closedWeekdays || [0, 1]);
  const year = referenceDate.getFullYear();
  const month = referenceDate.getMonth();
  const todayNum = referenceDate.getDate();

  let elapsed = 0;
  for (let day = 1; day <= todayNum; day++) {
    const dow = new Date(year, month, day).getDay();
    if (!closedSet.has(dow)) elapsed += 1;
  }

  return Math.max(1, Math.min(elapsed, Math.max(1, Number(maxOpDays) || 22)));
}

function aggregateOrders(ordersList, menuItemsById, taxRatePct, cardFeePct, deliveryCommPct, extraPackPct) {
  const taxDivisor = 1 + Math.max(0, Number(taxRatePct || 0)) / 100;

  let grossSales = 0;
  let netSales = 0;
  let foodCost = 0;
  let cardFees = 0;
  let deliveryFees = 0;
  let deliveryNetSales = 0;
  let deliveryOrders = 0;
  let localOrders = 0;
  let takeawayOrders = 0;

  for (const o of ordersList) {
    const gross = Number(o.total || 0);
    const net = taxDivisor > 0 ? gross / taxDivisor : gross;
    grossSales += gross;
    netSales += net;

    const isDel = isDeliveryOrder(o);
    const chLower = String(o.table_id || '').toLowerCase();
    if (isDel) {
      deliveryOrders += 1;
      deliveryNetSales += net;
      deliveryFees += net * (Math.max(0, Number(deliveryCommPct || 0)) / 100);
    } else if (chLower.includes('llevar') || chLower.includes('take') || chLower.includes('recogida')) {
      takeawayOrders += 1;
    } else {
      localOrders += 1;
    }

    if (isElectronicPayment(o)) {
      cardFees += gross * (Math.max(0, Number(cardFeePct || 0)) / 100);
    }

    const items = Array.isArray(o.items) ? o.items : [];
    for (const it of items) {
      const qty = Number(it.quantity || 0);
      const lookup = menuItemsById.get(it.id);
      const unitCost = Number(it.cost || 0) || (lookup ? Number(lookup.cost || 0) : 0);
      foodCost += unitCost * qty;
    }
  }

  const orderCount = ordersList.length;
  const extraPackCost = netSales * (Math.max(0, Number(extraPackPct || 0)) / 100);
  const totalCommissions = cardFees + deliveryFees;
  const variableCosts = foodCost + totalCommissions + extraPackCost;

  const realAvgTicket = orderCount > 0 ? netSales / orderCount : 0;
  const realFoodCostPct = netSales > 0 ? (foodCost / netSales) * 100 : 0;
  const realCommissionsPct = netSales > 0 ? (totalCommissions / netSales) * 100 : 0;
  const realDeliveryMixPct = netSales > 0 ? (deliveryNetSales / netSales) * 100 : 0;
  const realContribMarginPct = netSales > 0
    ? Math.max(0, 100 - realFoodCostPct - realCommissionsPct - Math.max(0, Number(extraPackPct || 0)))
    : 0;

  return {
    orderCount,
    grossSales,
    netSales,
    foodCost,
    cardFees,
    deliveryFees,
    totalCommissions,
    extraPackCost,
    variableCosts,
    deliveryOrders,
    localOrders,
    takeawayOrders,
    realAvgTicket,
    realFoodCostPct,
    realCommissionsPct,
    realDeliveryMixPct,
    realContribMarginPct,
  };
}

/**
 * Calcula el cuadro de mando financiero completo cruzando TPV real + configuración activa (o simulada).
 */
export function computeFinancialDashboard({
  settings,
  orders = [],
  menuItems = [],
  taxRatePct = 10,
  seatingTerrace = 12,
  seatingInterior = 20,
  period = 'month', // 'today' | 'month' | '30d' | 'custom'
  customStart = '',
  customEnd = '',
}) {
  const s = { ...DEFAULT_FINANCIAL_SETTINGS, ...(settings || {}) };
  const fixedCosts = Math.max(0, Number(s.monthly_fixed_costs || 0));
  const ownerSalary = Math.max(0, Number(s.owner_target_net_salary || 0));
  const irpfPct = Math.max(0, Math.min(60, Number(s.irpf_provision_pct ?? 20)));
  const opDays = Math.max(1, Math.round(Number(s.operational_days_month || 22)));
  const targetTicket = Math.max(0.01, Number(s.target_avg_ticket || 22.88));
  const targetFoodCostPct = Math.max(0, Math.min(95, Number(s.target_food_cost_pct ?? 28.65)));
  const extraPackPct = Math.max(0, Number(s.extra_packaging_pct || 0));
  const cardFeePct = Math.max(0, Number(s.card_fee_pct ?? 1));
  const deliveryCommPct = Math.max(0, Number(s.delivery_commission_pct ?? 30));
  const targetDeliveryMixPct = Math.max(0, Math.min(100, Number(s.target_delivery_mix_pct || 0)));

  const totalSeats = Math.max(1, Number(seatingTerrace || 0) + Number(seatingInterior || 0));
  const scenario = DEMAND_SCENARIOS[s.active_scenario] || DEMAND_SCENARIOS.neutral;
  const modelMeta = FINANCIAL_MODELS[s.active_model] || FINANCIAL_MODELS.M1;

  // Margen de contribución teórico del modelo
  const targetDeliveryEffPct = (targetDeliveryMixPct / 100) * deliveryCommPct;
  const targetContribMarginPct = Math.max(
    5,
    100 - targetFoodCostPct - extraPackPct - cardFeePct - targetDeliveryEffPct
  );
  const cmRatio = targetContribMarginPct / 100;

  // Punto de equilibrio Operativo (Beneficio = 0 €) y Vital (+Sueldo Ako)
  const opMonthlyEq = fixedCosts / cmRatio;
  const opDailyEq = opMonthlyEq / opDays;
  const opDailyMenusTarget = opDailyEq / targetTicket;

  const vitalMonthlyEq = (fixedCosts + ownerSalary) / cmRatio;
  const vitalDailyEq = vitalMonthlyEq / opDays;
  const vitalDailyMenusTarget = vitalDailyEq / targetTicket;

  // Proyección del escenario seleccionado sobre el aforo configurado
  const scenarioCoversPerShift =
    (Number(seatingTerrace || 0) * (scenario.terraceOccPct / 100) +
      Number(seatingInterior || 0) * (scenario.interiorOccPct / 100)) *
    scenario.rotation;
  const shiftsPerOpDay = modelMeta.shiftsPerWeek / Math.max(1, 7 - (modelMeta.closedWeekdays?.length || 2));
  const scenarioDailyCovers = scenarioCoversPerShift * shiftsPerOpDay;
  const scenarioMonthlySales = scenarioDailyCovers * opDays * targetTicket;

  // Filtrado de pedidos por período seleccionado, Hoy y Mes en curso
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  const menuItemsById = new Map((menuItems || []).map(mi => [mi.id, mi]));

  const todayOrders = orders.filter(o => {
    const dt = new Date(o.sold_at || o.created_at);
    return !Number.isNaN(dt.getTime()) && dt >= startOfToday;
  });

  const monthOrders = orders.filter(o => {
    const dt = new Date(o.sold_at || o.created_at);
    return !Number.isNaN(dt.getTime()) && dt >= startOfMonth;
  });

  let periodOrders = monthOrders;
  let fixedCostsForPeriod = fixedCosts;
  let ownerSalaryForPeriod = ownerSalary;

  if (period === 'today') {
    periodOrders = todayOrders;
    fixedCostsForPeriod = fixedCosts / opDays;
    ownerSalaryForPeriod = ownerSalary / opDays;
  } else if (period === '30d') {
    periodOrders = orders.filter(o => {
      const dt = new Date(o.sold_at || o.created_at);
      return !Number.isNaN(dt.getTime()) && dt >= thirtyDaysAgo;
    });
    fixedCostsForPeriod = fixedCosts;
    ownerSalaryForPeriod = ownerSalary;
  } else if (period === 'custom' && customStart && customEnd) {
    const sDate = new Date(`${customStart}T00:00:00`);
    const eDate = new Date(`${customEnd}T23:59:59`);
    periodOrders = orders.filter(o => {
      const dt = new Date(o.sold_at || o.created_at);
      return !Number.isNaN(dt.getTime()) && dt >= sDate && dt <= eDate;
    });
    const daysSpan = Math.max(1, Math.round((eDate - sDate) / (24 * 60 * 60 * 1000)) + 1);
    fixedCostsForPeriod = fixedCosts * (daysSpan / 30);
    ownerSalaryForPeriod = ownerSalary * (daysSpan / 30);
  }

  const realPeriod = aggregateOrders(periodOrders, menuItemsById, taxRatePct, cardFeePct, deliveryCommPct, extraPackPct);
  const realToday = aggregateOrders(todayOrders, menuItemsById, taxRatePct, cardFeePct, deliveryCommPct, extraPackPct);
  const realMonth = aggregateOrders(monthOrders, menuItemsById, taxRatePct, cardFeePct, deliveryCommPct, extraPackPct);

  // Recálculo de tickets diarios necesarios usando el Ticket Promedio Real (si hay ventas)
  const effectiveRealTicket = realPeriod.realAvgTicket > 0 ? realPeriod.realAvgTicket : targetTicket;
  const effectiveMarginRatio =
    realPeriod.orderCount > 0 && realPeriod.realContribMarginPct >= 10
      ? realPeriod.realContribMarginPct / 100
      : cmRatio;

  const opDailyRealMargin = (fixedCosts / effectiveMarginRatio) / opDays;
  const vitalDailyRealMargin = ((fixedCosts + ownerSalary) / effectiveMarginRatio) / opDays;

  const opDailyMenusReal = opDailyEq / effectiveRealTicket;
  const vitalDailyMenusReal = vitalDailyEq / effectiveRealTicket;

  // Pace del mes en curso (días operativos transcurridos vs meta acumulada)
  const elapsedOpDays = countElapsedOperationalDays(s.active_model, opDays, now);
  const paceTargetOp = opDailyEq * elapsedOpDays;
  const paceTargetVital = vitalDailyEq * elapsedOpDays;
  const paceDiffOp = realMonth.netSales - paceTargetOp;
  const paceDiffVital = realMonth.netSales - paceTargetVital;
  const paceOpPct = paceTargetOp > 0 ? (realMonth.netSales / paceTargetOp) * 100 : 0;
  const paceVitalPct = paceTargetVital > 0 ? (realMonth.netSales / paceTargetVital) * 100 : 0;

  // Resultado Operativo (EBIT) y Beneficio Neto tras Provisión IRPF (sobre el período seleccionado)
  const ebit = realPeriod.netSales - realPeriod.variableCosts - fixedCostsForPeriod;
  const irpfProvision = ebit > 0 ? ebit * (irpfPct / 100) : 0;
  const netProfitAfterIrpf = ebit - irpfProvision;
  const salaryCoverageGap = netProfitAfterIrpf - ownerSalaryForPeriod;

  return {
    modelMeta,
    scenario,
    totalSeats,
    targetContribMarginPct,
    breakEven: {
      opMonthlyEq,
      opDailyEq,
      opDailyMenusTarget,
      opDailyMenusReal,
      vitalMonthlyEq,
      vitalDailyEq,
      vitalDailyMenusTarget,
      vitalDailyMenusReal,
      opDailyRealMargin,
      vitalDailyRealMargin,
    },
    pace: {
      elapsedOpDays,
      opDays,
      paceTargetOp,
      paceTargetVital,
      monthNetSales: realMonth.netSales,
      monthOrdersCount: realMonth.orderCount,
      paceDiffOp,
      paceDiffVital,
      paceOpPct,
      paceVitalPct,
    },
    today: {
      netSales: realToday.netSales,
      orderCount: realToday.orderCount,
      opPct: opDailyEq > 0 ? (realToday.netSales / opDailyEq) * 100 : 0,
      vitalPct: vitalDailyEq > 0 ? (realToday.netSales / vitalDailyEq) * 100 : 0,
    },
    realPeriod,
    result: {
      fixedCostsForPeriod,
      ownerSalaryForPeriod,
      ebit,
      irpfProvision,
      irpfPct,
      netProfitAfterIrpf,
      salaryCoverageGap,
    },
    projection: {
      scenarioDailyCovers,
      scenarioMonthlySales,
    },
  };
}
