import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const GEMINI_KEY = Deno.env.get("VITE_GEMINI_KEY");
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const GEMINI_MODEL = "gemini-3.5-flash-lite";
const DRIVE_INVOICES_ROOT_ID =
  Deno.env.get("DRIVE_INVOICES_ROOT_ID") || "1iReNo26Z4M88Q4ycBhbexdwS2mAY98ej";
const GOOGLE_SERVICE_ACCOUNT_JSON = Deno.env.get("GOOGLE_SERVICE_ACCOUNT_JSON") || "";
const GOOGLE_SERVICE_ACCOUNT_EMAIL = Deno.env.get("GOOGLE_SERVICE_ACCOUNT_EMAIL") || "";
const GOOGLE_PRIVATE_KEY = Deno.env.get("GOOGLE_PRIVATE_KEY") || "";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-bachan-key",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const EU_ALLERGENS = [
  "Gluten",
  "Crustáceos",
  "Huevos",
  "Pescado",
  "Cacahuetes",
  "Soja",
  "Lácteos",
  "Frutos de cáscara",
  "Apio",
  "Mostaza",
  "Sésamo",
  "Sulfitos",
  "Altramuces",
  "Moluscos",
];

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function normalizeText(str: string | null | undefined): string {
  return String(str || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9faf\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function similarityScore(a: string, b: string): number {
  const na = normalizeText(a);
  const nb = normalizeText(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) return 0.85;
  const tokensA = new Set(na.split(" ").filter((t) => t.length > 1));
  const tokensB = new Set(nb.split(" ").filter((t) => t.length > 1));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  let inter = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) inter++;
  }
  return inter / Math.max(tokensA.size, tokensB.size);
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

async function authorizeStaff(
  supabaseAdmin: ReturnType<typeof createClient>,
  authHeader: string | null,
  staffId: string | null | undefined
) {
  if (!authHeader) {
    throw { status: 401, message: "Falta cabecera de autorización o apikey." };
  }
  if (!staffId) {
    throw { status: 403, message: "Operario no identificado. Inicia sesión con tu PIN." };
  }

  const { data: staff, error: staffErr } = await supabaseAdmin
    .from("staff_members")
    .select("id, name, role_id, is_active, preferred_language, role:staff_roles(id, label, permissions)")
    .eq("id", staffId)
    .maybeSingle();

  if (staffErr || !staff) {
    throw { status: 403, message: "Operario no encontrado." };
  }
  if (!staff.is_active) {
    throw { status: 403, message: "Operario inactivo." };
  }

  const roleObj = Array.isArray(staff.role) ? staff.role[0] : staff.role;
  const perms = (roleObj?.permissions ?? {}) as Record<string, unknown>;
  const hasPermission =
    staff.role_id === "admin"
      ? perms.can_use_nana !== false
      : perms.can_use_nana !== undefined
      ? Boolean(perms.can_use_nana)
      : staff.role_id === "head_chef";

  if (!hasPermission) {
    throw {
      status: 403,
      message: "Acceso denegado: Nana IA está restringida a Administrador y Jefe de Cocina.",
    };
  }

  return staff;
}

async function callGemini(payload: Record<string, unknown>) {
  if (!GEMINI_KEY) {
    throw { status: 500, message: "VITE_GEMINI_KEY no configurada en Supabase Secrets." };
  }
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${GEMINI_KEY}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const json = await res.json();
  if (!res.ok || json.error) {
    const errMsg = json?.error?.message || `Error HTTP ${res.status} de Gemini`;
    if (/api key not valid/i.test(errMsg)) {
      throw {
        status: 502,
        message: "La clave VITE_GEMINI_KEY de Supabase Secrets no es válida o ha caducado. Actualízala en Supabase Dashboard → Edge Functions → Secrets.",
      };
    }
    throw { status: res.status >= 400 ? res.status : 502, message: errMsg };
  }
  return json;
}

const CHAT_TOOLS = [
  {
    functionDeclarations: [
      {
        name: "search_ingredients",
        description:
          "Busca insumos en el almacén por nombre (español o japonés), código o ubicación. Devuelve stock, coste neto, historial de variación de precio y recetas donde participa.",
        parameters: {
          type: "OBJECT",
          properties: {
            query: { type: "STRING", description: "Texto de búsqueda (ej. 'salmón', 'arroz', 'soja'). Vacío para listar resumen." },
          },
          required: ["query"],
        },
      },
      {
        name: "get_low_stock_alerts",
        description: "Obtiene la lista de insumos actualmente bajo stock mínimo (min_stock > 0 y stock <= min_stock).",
        parameters: {
          type: "OBJECT",
          properties: {
            limit: { type: "NUMBER", description: "Máximo de resultados (por defecto 20)." },
          },
        },
      },
      {
        name: "get_recipe_margins",
        description: "Consulta escandallos, coste por ración, gramaje (serving_weight_g), PVP y margen % real de platos o elaboraciones.",
        parameters: {
          type: "OBJECT",
          properties: {
            query: { type: "STRING", description: "Nombre del plato o elaboración, o vacío para top platos." },
          },
        },
      },
      {
        name: "get_sales_summary",
        description: "Obtiene resumen de ventas reales del TPV (facturación, tickets, canales y últimos cierres Z) para los últimos N días.",
        parameters: {
          type: "OBJECT",
          properties: {
            days: { type: "NUMBER", description: "Número de días hacia atrás (1 = hoy, 7 = última semana, 30 = último mes)." },
          },
        },
      },
      {
        name: "propose_ingredient_update",
        description:
          "Propone actualizar precio de compra, stock o ubicación de un insumo existente. NO escribe directamente: genera una tarjeta de confirmación para el usuario.",
        parameters: {
          type: "OBJECT",
          properties: {
            ingredient_name: { type: "STRING", description: "Nombre exacto o aproximado del insumo." },
            new_purchase_price: { type: "NUMBER", description: "Nuevo precio de compra (€), opcional." },
            new_stock: { type: "NUMBER", description: "Nuevo stock total, opcional." },
            new_storage_location: { type: "STRING", description: "Nueva ubicación en almacén, opcional." },
            reason: { type: "STRING", description: "Motivo breve del cambio." },
          },
          required: ["ingredient_name"],
        },
      },
      {
        name: "propose_supplier_order_draft",
        description:
          "Prepara una propuesta de borrador de pedido a proveedor basada en insumos bajo mínimo o un proveedor concreto. Requiere confirmación.",
        parameters: {
          type: "OBJECT",
          properties: {
            provider_name: { type: "STRING", description: "Nombre del proveedor (opcional)." },
          },
        },
      },
      {
        name: "propose_recipe_draft",
        description:
          "Propone crear un borrador de ficha de elaboración (siempre oculta en TPV con is_published=false) tras confirmación del usuario.",
        parameters: {
          type: "OBJECT",
          properties: {
            name: { type: "STRING", description: "Nombre de la elaboración en español." },
            name_ja: { type: "STRING", description: "Nombre en japonés (opcional)." },
            recipe_type: { type: "STRING", description: "Tipo: 'elaboracion' o 'bento' (por defecto 'elaboracion')." },
            category: { type: "STRING", description: "Categoría sugerida (ej. 'Salsas', 'Entrantes')." },
            notes: { type: "STRING", description: "Pasos o notas técnicas breves." },
          },
          required: ["name"],
        },
      },
      {
        name: "get_daily_briefing",
        description:
          "Genera el briefing operativo de hoy: reservas (comensales y alergias), insumos bajo stock mínimo, platos bloqueados en 86 y mermas últimas 24h.",
        parameters: {
          type: "OBJECT",
          properties: {},
        },
      },
      {
        name: "analyze_price_impact",
        description:
          "Analiza insumos con subida reciente de precio de compra, su impacto en los escandallos de recetas/bentos y los PVPs recomendados según margen objetivo.",
        parameters: {
          type: "OBJECT",
          properties: {
            limit: { type: "NUMBER", description: "Máximo de insumos con subida a revisar (por defecto 10)." },
          },
        },
      },
      {
        name: "propose_waste_log",
        description:
          "Propone registrar una merma/desperdicio de un insumo y descontarla del stock tras confirmación del usuario.",
        parameters: {
          type: "OBJECT",
          properties: {
            ingredient_name: { type: "STRING", description: "Nombre del insumo." },
            quantity: { type: "NUMBER", description: "Cantidad mermada (en la unidad de stock del insumo, ej. kg o ud)." },
            reason: { type: "STRING", description: "Motivo de la merma (caducidad, caída, limpieza, etc.)." },
          },
          required: ["ingredient_name", "quantity"],
        },
      },
      {
        name: "compare_supplier_prices",
        description:
          "Compara precios de un producto entre el catálogo actual en almacén y las tarifas vigentes de Comminport y Tokio Ya.",
        parameters: {
          type: "OBJECT",
          properties: {
            query: { type: "STRING", description: "Producto a comparar (ej. 'mirin', 'panko', 'salmón')." },
          },
          required: ["query"],
        },
      },
      {
        name: "audit_cash_sessions",
        description:
          "Audita los cierres de caja Z (descuadres expected_cash vs counted_cash) y tickets anulados recientes.",
        parameters: {
          type: "OBJECT",
          properties: {
            days: { type: "NUMBER", description: "Días hacia atrás a auditar (por defecto 7)." },
          },
        },
      },
    ],
  },
];

async function runReadTool(
  supabaseAdmin: ReturnType<typeof createClient>,
  name: string,
  args: Record<string, unknown>
) {
  if (name === "search_ingredients") {
    const q = String(args.query || "").trim();
    const { data: ings } = await supabaseAdmin
      .from("ingredients")
      .select(
        "id, name, japanese_name, stock, min_stock, max_stock, purchase_format, purchase_price, previous_purchase_price, price_changed_at, net_cost_per_unit, calculation_type, storage_location, supplier_sku, provider, allergens"
      )
      .order("name")
      .limit(200);

    const list = (ings || []).filter((i) => {
      if (!q) return true;
      return (
        similarityScore(q, i.name) >= 0.35 ||
        similarityScore(q, i.japanese_name || "") >= 0.35 ||
        normalizeText(i.storage_location).includes(normalizeText(q)) ||
        normalizeText(i.provider).includes(normalizeText(q))
      );
    }).slice(0, 15);

    const ids = list.map((i) => i.id);
    let recipeLinks: Record<string, string[]> = {};
    if (ids.length > 0) {
      const { data: ri } = await supabaseAdmin
        .from("recipe_ingredients")
        .select("ingredient_id, recipe:recipes!recipe_ingredients_recipe_id_fkey(name, name_ja)")
        .in("ingredient_id", ids);
      for (const row of ri || []) {
        const r = Array.isArray(row.recipe) ? row.recipe[0] : row.recipe;
        if (!r?.name) continue;
        recipeLinks[row.ingredient_id] = recipeLinks[row.ingredient_id] || [];
        if (!recipeLinks[row.ingredient_id].includes(r.name)) {
          recipeLinks[row.ingredient_id].push(r.name);
        }
      }
    }

    return {
      count: list.length,
      items: list.map((i) => ({
        ...i,
        used_in_recipes: recipeLinks[i.id] || [],
      })),
    };
  }

  if (name === "get_low_stock_alerts") {
    const limit = Math.min(Number(args.limit) || 20, 50);
    const { data } = await supabaseAdmin
      .from("ingredients")
      .select("id, name, japanese_name, stock, min_stock, max_stock, purchase_format, calculation_type, provider, storage_location")
      .gt("min_stock", 0)
      .order("name");
    const low = (data || []).filter((i) => Number(i.stock || 0) <= Number(i.min_stock || 0)).slice(0, limit);
    return { low_stock_count: low.length, items: low };
  }

  if (name === "get_recipe_margins") {
    const q = String(args.query || "").trim();
    const { data } = await supabaseAdmin
      .from("recipes")
      .select("id, name, name_ja, recipe_type, category, cost_per_portion, sale_price, serving_weight_g, is_published, allergens")
      .order("name")
      .limit(150);

    const filtered = (data || [])
      .filter((r) => !q || similarityScore(q, r.name) >= 0.35 || similarityScore(q, r.name_ja || "") >= 0.35)
      .slice(0, 20)
      .map((r) => {
        const pvp = Number(r.sale_price || 0);
        const cost = Number(r.cost_per_portion || 0);
        const marginPct = pvp > 0 ? Number((((pvp - cost) / pvp) * 100).toFixed(1)) : null;
        return { ...r, margin_pct: marginPct };
      });
    return { count: filtered.length, recipes: filtered };
  }

  if (name === "get_sales_summary") {
    const days = Math.max(1, Math.min(Number(args.days) || 7, 90));
    const since = new Date(Date.now() - days * 86400_000).toISOString();
    const { data: orders } = await supabaseAdmin
      .from("orders")
      .select("id, total, payment_method, channel, status, created_at")
      .gte("created_at", since)
      .neq("status", "voided");

    let totalRevenue = 0;
    const byChannel: Record<string, number> = {};
    const byMethod: Record<string, number> = {};
    for (const o of orders || []) {
      const amt = Number(o.total || 0);
      totalRevenue += amt;
      const ch = o.channel || "local";
      const pm = o.payment_method || "cash";
      byChannel[ch] = Number(((byChannel[ch] || 0) + amt).toFixed(2));
      byMethod[pm] = Number(((byMethod[pm] || 0) + amt).toFixed(2));
    }

    const { data: zSessions } = await supabaseAdmin
      .from("cash_register_sessions")
      .select("id, opened_at, closed_at, status, opening_float, counted_cash, expected_cash, discrepancy, total_sales, tickets_count")
      .order("opened_at", { ascending: false })
      .limit(3);

    return {
      days,
      ticket_count: (orders || []).length,
      total_revenue_eur: Number(totalRevenue.toFixed(2)),
      by_channel: byChannel,
      by_payment_method: byMethod,
      recent_cash_sessions: zSessions || [],
    };
  }

  if (name === "get_daily_briefing") {
    const now = new Date();
    const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
    const endOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).toISOString();
    const last24h = new Date(Date.now() - 86400_000).toISOString();

    const [resQ, ingQ, menuQ, wasteQ] = await Promise.all([
      supabaseAdmin
        .from("reservations")
        .select("customer_name, diners_count, reserved_at, allergies, notes, status")
        .gte("reserved_at", startOfDay)
        .lt("reserved_at", endOfDay)
        .not("status", "in", "(cancelled,no_show)")
        .order("reserved_at"),
      supabaseAdmin
        .from("ingredients")
        .select("name, stock, min_stock, storage_location")
        .gt("min_stock", 0),
      supabaseAdmin
        .from("menu_items")
        .select("name, name_ja, daily_stock_remaining, is_sold_out")
        .eq("active", true)
        .eq("is_sold_out", true),
      supabaseAdmin
        .from("stock_waste_logs")
        .select("ingredient_name, quantity, unit, reason")
        .gte("created_at", last24h),
    ]);

    const lowStock = (ingQ.data || []).filter((i) => Number(i.stock || 0) <= Number(i.min_stock || 0));
    const reservations = resQ.data || [];
    const totalPax = reservations.reduce((acc, r) => acc + Number(r.diners_count || 0), 0);

    return {
      date: now.toISOString().slice(0, 10),
      reservations_count: reservations.length,
      total_diners: totalPax,
      reservations_with_allergies: reservations.filter((r) => r.allergies && String(r.allergies).trim() !== ""),
      reservations,
      low_stock_count: lowStock.length,
      low_stock_items: lowStock.slice(0, 15),
      sold_out_86_items: menuQ.data || [],
      waste_last_24h: wasteQ.data || [],
    };
  }

  if (name === "analyze_price_impact") {
    const limit = Math.min(Number(args.limit) || 10, 20);
    const [ingQ, cfgQ] = await Promise.all([
      supabaseAdmin
        .from("ingredients")
        .select("id, name, purchase_price, previous_purchase_price, price_changed_at, net_cost_per_unit")
        .gt("previous_purchase_price", 0),
      supabaseAdmin
        .from("app_settings")
        .select("value")
        .eq("key", "escandallo_config")
        .maybeSingle(),
    ]);

    const targetMargin = Number((cfgQ.data?.value as Record<string, unknown>)?.targetMargin ?? 70);
    const surges = (ingQ.data || [])
      .filter((i) => Number(i.purchase_price || 0) > Number(i.previous_purchase_price || 0))
      .map((i) => {
        const prev = Number(i.previous_purchase_price);
        const curr = Number(i.purchase_price);
        const pct = ((curr - prev) / prev) * 100;
        return { ...i, increase_pct: Number(pct.toFixed(1)) };
      })
      .sort((a, b) => b.increase_pct - a.increase_pct)
      .slice(0, limit);

    const ids = surges.map((s) => s.id);
    const affectedMap: Record<string, unknown[]> = {};
    if (ids.length > 0) {
      const { data: ri } = await supabaseAdmin
        .from("recipe_ingredients")
        .select("ingredient_id, recipe:recipes!recipe_ingredients_recipe_id_fkey(id, name, cost_per_portion, sale_price, is_published)")
        .in("ingredient_id", ids);

      for (const row of ri || []) {
        const r = Array.isArray(row.recipe) ? row.recipe[0] : row.recipe;
        if (!r?.name) continue;
        const cost = Number(r.cost_per_portion || 0);
        const pvp = Number(r.sale_price || 0);
        const margin = pvp > 0 ? Number((((pvp - cost) / pvp) * 100).toFixed(1)) : null;
        const recommendedPvp = targetMargin < 100 ? Number((cost / (1 - targetMargin / 100)).toFixed(2)) : null;
        affectedMap[row.ingredient_id] = affectedMap[row.ingredient_id] || [];
        affectedMap[row.ingredient_id].push({
          recipe_name: r.name,
          cost_per_portion: cost,
          sale_price: pvp,
          current_margin_pct: margin,
          recommended_pvp_for_target: recommendedPvp,
        });
      }
    }

    return {
      target_margin_pct: targetMargin,
      surges: surges.map((s) => ({
        ...s,
        affected_recipes: affectedMap[s.id] || [],
      })),
    };
  }

  if (name === "compare_supplier_prices") {
    const q = String(args.query || "").trim();
    const [ingQ, catRes] = await Promise.all([
      supabaseAdmin
        .from("ingredients")
        .select("id, name, purchase_price, purchase_format, provider, supplier_sku")
        .order("name"),
      fetch(`${SUPABASE_URL}/functions/v1/sheets-sync`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        },
        body: JSON.stringify({ action: "fetch_external_catalog" }),
      }).then((r) => r.json()).catch(() => ({})),
    ]);

    const currentMatches = (ingQ.data || [])
      .filter((i) => !q || similarityScore(q, i.name) >= 0.35)
      .slice(0, 8);

    const catalogs = catRes?.catalogs || {};
    const externalMatches: unknown[] = [];
    for (const [providerKey, rows] of Object.entries(catalogs)) {
      if (!Array.isArray(rows)) continue;
      for (const row of rows as Record<string, unknown>[]) {
        const rName = String(row.name || row.spanish_name || "");
        if (q && similarityScore(q, rName) < 0.4) continue;
        externalMatches.push({
          provider: providerKey,
          name: rName,
          format: row.format || row.purchase_format,
          price: row.price ?? row.purchase_price,
          sku: row.sku || row.supplier_sku,
        });
      }
    }

    return {
      query: q,
      current_warehouse_items: currentMatches,
      external_catalog_matches: externalMatches.slice(0, 15),
    };
  }

  if (name === "audit_cash_sessions") {
    const days = Math.max(1, Math.min(Number(args.days) || 7, 90));
    const since = new Date(Date.now() - days * 86400_000).toISOString();

    const [sessQ, voidQ] = await Promise.all([
      supabaseAdmin
        .from("cash_register_sessions")
        .select("id, opened_at, closed_at, status, opening_float, expected_cash, counted_cash, discrepancy, total_sales, tickets_count, closed_by_name, notes")
        .gte("opened_at", since)
        .order("opened_at", { ascending: false })
        .limit(15),
      supabaseAdmin
        .from("orders")
        .select("id, ticket_number, total, staff_name, created_at, notes")
        .eq("status", "voided")
        .gte("created_at", since)
        .order("created_at", { ascending: false })
        .limit(15),
    ]);

    return {
      days,
      cash_sessions: sessQ.data || [],
      voided_orders: voidQ.data || [],
    };
  }

  return { error: `Herramienta desconocida: ${name}` };
}

async function buildPendingAction(
  supabaseAdmin: ReturnType<typeof createClient>,
  name: string,
  args: Record<string, unknown>
) {
  if (name === "propose_ingredient_update") {
    const targetName = String(args.ingredient_name || "").trim();
    const { data: all } = await supabaseAdmin
      .from("ingredients")
      .select("id, name, japanese_name, purchase_price, stock, storage_location, purchase_format, calculation_type");
    const best = (all || [])
      .map((i) => ({ item: i, score: similarityScore(targetName, i.name) }))
      .sort((a, b) => b.score - a.score)[0];

    if (!best || best.score < 0.4) {
      return { error: `No encontré ningún insumo coincidente con "${targetName}".`, proposal: null };
    }

    const ing = best.item;
    const proposed: Record<string, unknown> = {};
    if (args.new_purchase_price !== undefined && args.new_purchase_price !== null) {
      proposed.purchase_price = Number(args.new_purchase_price);
    }
    if (args.new_stock !== undefined && args.new_stock !== null) {
      proposed.stock = Number(args.new_stock);
    }
    if (args.new_storage_location !== undefined && args.new_storage_location !== null) {
      proposed.storage_location = String(args.new_storage_location).trim();
    }

    return {
      status: "proposal_ready_for_user_confirmation",
      proposal: {
        id: crypto.randomUUID(),
        type: "update_ingredient",
        ingredient_id: ing.id,
        ingredient_name: ing.name,
        japanese_name: ing.japanese_name,
        current: {
          purchase_price: ing.purchase_price,
          stock: ing.stock,
          storage_location: ing.storage_location,
        },
        proposed,
        reason: String(args.reason || ""),
      },
    };
  }

  if (name === "propose_supplier_order_draft") {
    const provFilter = String(args.provider_name || "").trim();
    const { data: ings } = await supabaseAdmin
      .from("ingredients")
      .select("id, name, stock, min_stock, max_stock, purchase_format, purchase_price, provider")
      .gt("min_stock", 0)
      .order("name");
    const low = (ings || []).filter((i) => {
      const isLow = Number(i.stock || 0) <= Number(i.min_stock || 0);
      if (!isLow) return false;
      if (!provFilter) return true;
      return similarityScore(provFilter, i.provider || "") >= 0.4;
    });

    const items = low.slice(0, 25).map((i) => {
      const target = Number(i.max_stock || i.min_stock || 0);
      const needed = Math.max(0, target - Number(i.stock || 0));
      return {
        ingredient_id: i.id,
        name: i.name,
        provider: i.provider || "Sin proveedor",
        current_stock: i.stock,
        min_stock: i.min_stock,
        suggested_qty: Number(needed.toFixed(2)),
        purchase_price: i.purchase_price,
      };
    });

    return {
      status: "proposal_ready_for_user_confirmation",
      proposal: {
        id: crypto.randomUUID(),
        type: "supplier_order_draft",
        provider_name: provFilter || "Varios proveedores",
        items,
      },
    };
  }

  if (name === "propose_recipe_draft") {
    return {
      status: "proposal_ready_for_user_confirmation",
      proposal: {
        id: crypto.randomUUID(),
        type: "create_recipe_draft",
        name: String(args.name || "").trim(),
        name_ja: args.name_ja ? String(args.name_ja).trim() : null,
        recipe_type: args.recipe_type === "bento" ? "bento" : "elaboracion",
        category: String(args.category || "Salsas"),
        notes: String(args.notes || ""),
        is_published: false,
      },
    };
  }

  if (name === "propose_waste_log") {
    const targetName = String(args.ingredient_name || "").trim();
    const qty = Math.max(0, Number(args.quantity || 0));
    const { data: all } = await supabaseAdmin
      .from("ingredients")
      .select("id, name, stock, calculation_type");
    const best = (all || [])
      .map((i) => ({ item: i, score: similarityScore(targetName, i.name) }))
      .sort((a, b) => b.score - a.score)[0];

    if (!best || best.score < 0.4) {
      return { error: `No encontré ningún insumo coincidente con "${targetName}".`, proposal: null };
    }
    const ing = best.item;
    return {
      status: "proposal_ready_for_user_confirmation",
      proposal: {
        id: crypto.randomUUID(),
        type: "log_waste",
        ingredient_id: ing.id,
        ingredient_name: ing.name,
        current_stock: Number(ing.stock || 0),
        quantity: qty,
        unit: ing.calculation_type === "unidad" ? "ud" : "kg",
        reason: String(args.reason || "Merma registrada por Nana"),
      },
    };
  }

  return { error: "Propuesta no soportada", proposal: null };
}

function base64UrlEncode(input: string | Uint8Array): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const normalized = pem.replace(/\\n/g, "\n");
  const clean = normalized
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\s+/g, "");
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes.buffer;
}

let cachedDriveToken: { token: string; expiresAt: number } | null = null;

function getGoogleDriveCredentials(): {
  clientEmail: string;
  privateKey: string;
  tokenUri: string;
} | null {
  if (GOOGLE_SERVICE_ACCOUNT_JSON.trim()) {
    try {
      const creds = JSON.parse(GOOGLE_SERVICE_ACCOUNT_JSON);
      if (creds?.client_email && creds?.private_key) {
        return {
          clientEmail: String(creds.client_email),
          privateKey: String(creds.private_key),
          tokenUri: String(creds.token_uri || "https://oauth2.googleapis.com/token"),
        };
      }
    } catch {
      return null;
    }
  }
  if (GOOGLE_SERVICE_ACCOUNT_EMAIL.trim() && GOOGLE_PRIVATE_KEY.trim()) {
    return {
      clientEmail: GOOGLE_SERVICE_ACCOUNT_EMAIL.trim(),
      privateKey: GOOGLE_PRIVATE_KEY.trim(),
      tokenUri: "https://oauth2.googleapis.com/token",
    };
  }
  return null;
}

async function getGoogleDriveAccessToken(): Promise<string> {
  if (cachedDriveToken && Date.now() < cachedDriveToken.expiresAt - 60_000) {
    return cachedDriveToken.token;
  }
  const creds = getGoogleDriveCredentials();
  if (!creds) {
    throw new Error("MISSING_GOOGLE_CREDENTIALS");
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: creds.clientEmail,
      scope: "https://www.googleapis.com/auth/drive",
      aud: creds.tokenUri,
      iat: nowSec,
      exp: nowSec + 3600,
    })
  );
  const signingInput = `${header}.${claim}`;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(creds.privateKey),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sigBuf = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(signingInput)
  );
  const jwt = `${signingInput}.${base64UrlEncode(new Uint8Array(sigBuf))}`;
  const res = await fetch(creds.tokenUri, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt,
    }),
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(`Google OAuth2 error (${res.status}): ${JSON.stringify(data)}`);
  }
  cachedDriveToken = {
    token: data.access_token,
    expiresAt: Date.now() + (Number(data.expires_in) || 3600) * 1000,
  };
  return data.access_token;
}

function sanitizeDriveName(raw: string | null | undefined, fallback = "Sin Proveedor"): string {
  const cleaned = String(raw || "")
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || fallback;
}

function normalizeDriveKey(raw: string | null | undefined): string {
  return String(raw || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function extractDriveYear(issueDate: string | null | undefined): string {
  const m = String(issueDate || "").match(/^(\d{4})-/);
  if (m?.[1]) return m[1];
  return String(new Date().getFullYear());
}

function formatDateDDMMYYYY(issueDate: string | null | undefined): string {
  const m = String(issueDate || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  const d = new Date();
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  return `${dd}-${mm}-${d.getFullYear()}`;
}

function inferExtension(storagePath: string, mimeType: string): string {
  const pathClean = String(storagePath || "").split("?")[0];
  const m = pathClean.match(/\.([a-zA-Z0-9]{2,5})$/);
  if (m?.[1]) return m[1].toLowerCase();
  const mt = String(mimeType || "").toLowerCase();
  if (mt.includes("pdf")) return "pdf";
  if (mt.includes("png")) return "png";
  if (mt.includes("webp")) return "webp";
  if (mt.includes("jpeg") || mt.includes("jpg")) return "jpg";
  return "pdf";
}

function formatDriveApiWarning(status: number, bodyText: string): string {
  if (/storageQuotaExceeded/i.test(bodyText)) {
    return "La cuenta de servicio de Google Drive no tiene cuota de almacenamiento disponible (storageQuotaExceeded). Usa una Unidad Compartida (Shared Drive) o delega almacenamiento. La factura sí se ha guardado en Supabase.";
  }
  if (status === 403 || /insufficientFilePermissions|forbidden|accessNotConfigured/i.test(bodyText)) {
    return "Permiso denegado en Google Drive (403). Comparte la carpeta raíz de facturas con el email de la cuenta de servicio como Editor y habilita Google Drive API.";
  }
  if (status === 404 || /notFound/i.test(bodyText)) {
    return "No se encontró la carpeta raíz de facturas en Google Drive (404). Verifica el ID o los permisos de acceso.";
  }
  return `No se pudo archivar en Google Drive (HTTP ${status}). La factura sí se ha guardado correctamente en Supabase.`;
}

async function listDriveChildFolders(
  token: string,
  parentId: string
): Promise<Array<{ id: string; name: string }>> {
  const q = encodeURIComponent(
    `'${parentId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
  );
  const url = `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&pageSize=200&supportsAllDrives=true&includeItemsFromAllDrives=true`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const txt = await res.text();
    throw { status: res.status, bodyText: txt };
  }
  const json = await res.json();
  return Array.isArray(json.files) ? json.files : [];
}

async function findOrCreateDriveFolder(
  token: string,
  parentId: string,
  folderName: string
): Promise<{ id: string; name: string }> {
  const children = await listDriveChildFolders(token, parentId);
  const targetKey = normalizeDriveKey(folderName);
  const existing = children.find((f) => normalizeDriveKey(f.name) === targetKey);
  if (existing) return existing;

  const createRes = await fetch(
    "https://www.googleapis.com/drive/v3/files?fields=id,name&supportsAllDrives=true",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name: folderName,
        mimeType: "application/vnd.google-apps.folder",
        parents: [parentId],
      }),
    }
  );
  if (!createRes.ok) {
    const txt = await createRes.text();
    throw { status: createRes.status, bodyText: txt };
  }
  return await createRes.json();
}

async function findExistingDriveFile(
  token: string,
  parentId: string,
  fileName: string
): Promise<{ id: string; webViewLink?: string } | null> {
  const escaped = fileName.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  const q = encodeURIComponent(
    `'${parentId}' in parents and name = '${escaped}' and mimeType != 'application/vnd.google-apps.folder' and trashed = false`
  );
  const url = `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,webViewLink)&pageSize=10&supportsAllDrives=true&includeItemsFromAllDrives=true`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const txt = await res.text();
    throw { status: res.status, bodyText: txt };
  }
  const json = await res.json();
  const hit = Array.isArray(json.files) && json.files[0];
  return hit ? { id: hit.id, webViewLink: hit.webViewLink } : null;
}

function buildMultipartBody(
  metadata: Record<string, unknown>,
  mimeType: string,
  fileBytes: Uint8Array,
  boundary: string
): Uint8Array {
  const enc = new TextEncoder();
  const headerPart = enc.encode(
    `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\n` +
      `Content-Type: ${mimeType}\r\n\r\n`
  );
  const footerPart = enc.encode(`\r\n--${boundary}--`);
  const combined = new Uint8Array(headerPart.length + fileBytes.length + footerPart.length);
  combined.set(headerPart, 0);
  combined.set(fileBytes, headerPart.length);
  combined.set(footerPart, headerPart.length + fileBytes.length);
  return combined;
}

async function uploadOrUpdateDriveFile(
  token: string,
  parentId: string,
  fileName: string,
  mimeType: string,
  fileBytes: Uint8Array
): Promise<{ id: string; webViewLink: string; updatedExisting: boolean }> {
  const existing = await findExistingDriveFile(token, parentId, fileName);
  const boundary = `bachan_drive_${crypto.randomUUID().replace(/-/g, "")}`;

  if (existing?.id) {
    const body = buildMultipartBody({ name: fileName }, mimeType, fileBytes, boundary);
    const patchRes = await fetch(
      `https://www.googleapis.com/upload/drive/v3/files/${existing.id}?uploadType=multipart&fields=id,name,webViewLink&supportsAllDrives=true`,
      {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": `multipart/related; boundary=${boundary}`,
        },
        body,
      }
    );
    if (!patchRes.ok) {
      const txt = await patchRes.text();
      throw { status: patchRes.status, bodyText: txt };
    }
    const patched = await patchRes.json();
    return {
      id: patched.id,
      webViewLink:
        patched.webViewLink ||
        existing.webViewLink ||
        `https://drive.google.com/file/d/${patched.id}/view`,
      updatedExisting: true,
    };
  }

  const body = buildMultipartBody(
    { name: fileName, parents: [parentId] },
    mimeType,
    fileBytes,
    boundary
  );
  const postRes = await fetch(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink&supportsAllDrives=true",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": `multipart/related; boundary=${boundary}`,
      },
      body,
    }
  );
  if (!postRes.ok) {
    const txt = await postRes.text();
    throw { status: postRes.status, bodyText: txt };
  }
  const created = await postRes.json();
  return {
    id: created.id,
    webViewLink:
      created.webViewLink || `https://drive.google.com/file/d/${created.id}/view`,
    updatedExisting: false,
  };
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { status: 200, headers: corsHeaders });
  }

  try {
    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
      return jsonResponse({ error: "Configuración de Supabase incompleta en servidor." }, 500);
    }

    const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    // deno-lint-ignore no-explicit-any
    let body: Record<string, any> = {};
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ error: "El cuerpo JSON de la petición es inválido o demasiado grande." }, 400);
    }
    const {
      mode = "chat",
      lang = "es",
      prompt = "",
      imagesBase64 = null,
      imageBase64 = null,
      action = null,
    } = body;
    const staffId = body.staffId || body.staff_id;

    const authToken = req.headers.get("Authorization") || req.headers.get("apikey");
    const staff = await authorizeStaff(supabaseAdmin, authToken, staffId);
    const activeLang = lang === "ja" ? "ja" : "es";

    // ── MODO: ARCHIVADO AUTOMÁTICO DE FACTURA/ALBARÁN EN GOOGLE DRIVE ────────
    if (mode === "archive_invoice_to_drive" || action === "archive_invoice_to_drive") {
      const invoiceId = String(body.invoice_id || "").trim();
      const storagePath = String(body.storage_path || "").trim();
      const rawProviderName = String(body.provider_name || "").trim();
      const issueDate = String(body.issue_date || "").trim();
      const invoiceNumber = String(body.invoice_number || "").trim();

      if (!storagePath) {
        return jsonResponse({
          ok: false,
          warning: "No se indicó storage_path para archivar en Google Drive.",
        });
      }

      const yearFolderName = extractDriveYear(issueDate);
      const providerFolderName = sanitizeDriveName(rawProviderName, "Sin Proveedor");

      try {
        const token = await getGoogleDriveAccessToken();

        // 1. Descargar binario desde Supabase Storage (bucket privado supplier-invoices)
        const { data: blob, error: dlErr } = await supabaseAdmin.storage
          .from("supplier-invoices")
          .download(storagePath);
        if (dlErr || !blob) {
          return jsonResponse({
            ok: false,
            warning: `No se pudo descargar el archivo desde Supabase Storage: ${dlErr?.message || "archivo no encontrado"}.`,
          });
        }
        const mimeType = blob.type || "application/pdf";
        const fileBytes = new Uint8Array(await blob.arrayBuffer());

        // 2. Resolver/crear jerarquía Raíz / {Año} / {Proveedor}
        const yearFolder = await findOrCreateDriveFolder(
          token,
          DRIVE_INVOICES_ROOT_ID,
          yearFolderName
        );
        const providerFolder = await findOrCreateDriveFolder(
          token,
          yearFolder.id,
          providerFolderName
        );

        // 3. Construir nombre legible y subir/actualizar sin duplicados
        const dateLabel = formatDateDDMMYYYY(issueDate);
        const safeNum = invoiceNumber ? sanitizeDriveName(invoiceNumber, "") : "";
        const ext = inferExtension(storagePath, mimeType);
        const fileName = `${providerFolderName} ${dateLabel}${safeNum ? ` - ${safeNum}` : ""}.${ext}`;

        const uploaded = await uploadOrUpdateDriveFile(
          token,
          providerFolder.id,
          fileName,
          mimeType,
          fileBytes
        );

        // 4. Guardar enlace e ID en public.supplier_invoices
        if (invoiceId) {
          const { error: updErr } = await supabaseAdmin
            .from("supplier_invoices")
            .update({
              drive_file_id: uploaded.id,
              drive_web_view_link: uploaded.webViewLink,
              updated_at: new Date().toISOString(),
            })
            .eq("id", invoiceId);
          if (updErr) {
            console.warn("[archive_invoice_to_drive] Error actualizando BD:", updErr.message);
          }
        }

        return jsonResponse({
          ok: true,
          drive_file_id: uploaded.id,
          drive_web_view_link: uploaded.webViewLink,
          file_name: fileName,
          year: yearFolderName,
          provider_name: providerFolderName,
          folder_path: `${yearFolderName}/${providerFolderName}`,
          updated_existing: uploaded.updatedExisting,
        });
      } catch (driveErr: unknown) {
        const e = driveErr as { message?: string; status?: number; bodyText?: string };
        if (e?.message === "MISSING_GOOGLE_CREDENTIALS") {
          return jsonResponse({
            ok: false,
            warning:
              "Google Drive aún no tiene credenciales de cuenta de servicio en Supabase Secrets (GOOGLE_SERVICE_ACCOUNT_JSON o GOOGLE_SERVICE_ACCOUNT_EMAIL + GOOGLE_PRIVATE_KEY). La factura sí se ha guardado correctamente en Supabase.",
          });
        }
        if (e?.status && e?.bodyText !== undefined) {
          return jsonResponse({
            ok: false,
            warning: formatDriveApiWarning(e.status, e.bodyText),
          });
        }
        return jsonResponse({
          ok: false,
          warning: `No se pudo archivar en Google Drive: ${e?.message || "error inesperado"}. La factura sí se ha guardado en Supabase.`,
        });
      }
    }

    // ── MODO: EJECUCIÓN CONFIRMADA POR EL USUARIO ────────────────────────────
    if (mode === "execute_action") {
      if (!action || !action.type) {
        return jsonResponse({ error: "Acción inválida." }, 400);
      }

      if (action.type === "update_ingredient") {
        const updatePayload: Record<string, unknown> = { last_updated: new Date().toISOString() };
        if (action.proposed?.purchase_price !== undefined) {
          updatePayload.purchase_price = Number(action.proposed.purchase_price);
        }
        if (action.proposed?.stock !== undefined) {
          updatePayload.stock = Number(action.proposed.stock);
        }
        if (action.proposed?.storage_location !== undefined) {
          updatePayload.storage_location = action.proposed.storage_location || null;
        }
        const { data, error } = await supabaseAdmin
          .from("ingredients")
          .update(updatePayload)
          .eq("id", action.ingredient_id)
          .select("id, name, stock, purchase_price, net_cost_per_unit, storage_location")
          .single();
        if (error) return jsonResponse({ error: error.message }, 400);
        return jsonResponse({ ok: true, updated: data });
      }

      if (action.type === "create_recipe_draft") {
        const { data, error } = await supabaseAdmin
          .from("recipes")
          .insert({
            name: action.name,
            name_ja: action.name_ja || null,
            recipe_type: action.recipe_type || "elaboracion",
            category: action.category || "Salsas",
            notes: action.notes || "",
            is_published: false,
            portions: 1,
          })
          .select("id, name, name_ja, recipe_type, is_published")
          .single();
        if (error) return jsonResponse({ error: error.message }, 400);
        return jsonResponse({ ok: true, created: data });
      }

      if (action.type === "confirm_delivery_note") {
        const lines = Array.isArray(action.lines) ? action.lines : [];
        const updatedRows = [];
        for (const line of lines) {
          if (!line.ingredient_id || !line.apply) continue;
          const { data: current } = await supabaseAdmin
            .from("ingredients")
            .select("id, stock, purchase_price")
            .eq("id", line.ingredient_id)
            .maybeSingle();
          if (!current) continue;
          const nextStock = Number(current.stock || 0) + Number(line.quantity_received || 0);
          const patch: Record<string, unknown> = {
            stock: Number(nextStock.toFixed(3)),
            last_updated: new Date().toISOString(),
          };
          if (line.unit_price !== null && line.unit_price !== undefined && Number(line.unit_price) > 0) {
            patch.purchase_price = Number(line.unit_price);
          }
          const { data: upd, error: updErr } = await supabaseAdmin
            .from("ingredients")
            .update(patch)
            .eq("id", line.ingredient_id)
            .select("id, name, stock, purchase_price, net_cost_per_unit")
            .single();
          if (!updErr && upd) updatedRows.push(upd);
        }

        // Registrar automáticamente el albarán en public.supplier_invoices
        if (updatedRows.length > 0) {
          const totalDoc = lines
            .filter((l: Record<string, unknown>) => l.apply && l.ingredient_id)
            .reduce((acc: number, l: Record<string, unknown>) => {
              const lineTot = Number(l.total_price || 0);
              if (lineTot > 0) return acc + lineTot;
              return acc + Number(l.quantity_received || 0) * Number(l.unit_price || 0);
            }, 0);

          await supabaseAdmin.from("supplier_invoices").insert({
            document_type: "albaran",
            supplier_name: String(action.supplier_name || "Proveedor varios"),
            invoice_number: String(action.document_number || `ALB-${Date.now().toString().slice(-6)}`),
            issue_date: action.document_date || new Date().toISOString().slice(0, 10),
            base_amount: Number(totalDoc.toFixed(2)),
            vat_rate: 10,
            vat_amount: Number((totalDoc * 0.1).toFixed(2)),
            total_amount: Number((totalDoc * 1.1).toFixed(2)),
            status: "pendiente",
            notes: `Generado automáticamente al recepcionar albarán (${updatedRows.length} líneas)`,
          });
        }

        return jsonResponse({ ok: true, updatedCount: updatedRows.length, updated: updatedRows });
      }

      if (action.type === "log_waste") {
        const qty = Math.max(0, Number(action.quantity || 0));
        if (!action.ingredient_id || qty <= 0) {
          return jsonResponse({ error: "Cantidad o insumo inválido para merma." }, 400);
        }
        const { data: current } = await supabaseAdmin
          .from("ingredients")
          .select("id, name, stock")
          .eq("id", action.ingredient_id)
          .maybeSingle();
        if (!current) return jsonResponse({ error: "Insumo no encontrado." }, 404);

        const nextStock = Math.max(0, Number((Number(current.stock || 0) - qty).toFixed(3)));
        await supabaseAdmin
          .from("ingredients")
          .update({ stock: nextStock, last_updated: new Date().toISOString() })
          .eq("id", current.id);

        const { data: logRow, error: logErr } = await supabaseAdmin
          .from("stock_waste_logs")
          .insert({
            ingredient_id: current.id,
            ingredient_name: current.name,
            quantity: qty,
            unit: action.unit || "kg",
            reason: action.reason || "Merma",
            staff_id: staff.id,
            staff_name: staff.name,
          })
          .select("*")
          .single();

        if (logErr) return jsonResponse({ error: logErr.message }, 400);
        return jsonResponse({ ok: true, wasteLog: logRow, newStock: nextStock });
      }

      return jsonResponse({ error: `Tipo de acción no soportado: ${action.type}` }, 400);
    }

    // ── MODO: TRADUCCIÓN CULINARIA DE RECETA/PLATO A JAPONÉS ─────────────────
    if (mode === "translate_recipe_ja") {
      const nameEs = String(body.name || "").trim();
      const notesEs = String(body.notes || "").trim();
      if (!nameEs) {
        return jsonResponse({ error: "Falta el nombre de la receta." }, 400);
      }

      const trPrompt = `Eres chef japonés de un restaurante Teishoku & Izakaya ("BaChan").
Traduce el nombre y descripción/notas de esta receta al japonés natural de carta y cocina profesional.
Nombre en español: "${nameEs}"
Notas/Descripción: "${notesEs}"
Devuelve ÚNICAMENTE un JSON válido:
{
  "name_ja": "Nombre natural en japonés (kanji/kana)",
  "description_ja": "Descripción breve en japonés o cadena vacía si no hay notas"
}`;

      const geminiRes = await callGemini({
        contents: [{ role: "user", parts: [{ text: trPrompt }] }],
        generationConfig: {
          temperature: 0.25,
          maxOutputTokens: 400,
          responseMimeType: "application/json",
        },
      });
      const rawText = geminiRes?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
      let parsed: Record<string, string> = {};
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = {};
      }
      return jsonResponse({
        ok: true,
        name_ja: parsed.name_ja || "",
        description_ja: parsed.description_ja || "",
      });
    }

    // ── MODO: OCR DE FACTURA / ALBARÁN (IMAGEN O PDF) ───────────────────────
    if (mode === "scan_supplier_invoice") {
      const fileBase64 = String(body.fileBase64 || "").trim();
      const mimeType = String(body.mimeType || "image/jpeg").trim();
      if (!fileBase64) {
        return jsonResponse({ error: "Adjunta una imagen o PDF primero." }, 400);
      }

      const invPrompt = `Analiza este documento (factura o albarán de proveedor de hostelería) y extrae los datos contables exactos.
Devuelve ÚNICAMENTE un JSON válido con esta estructura:
{
  "document_type": "factura" o "albaran",
  "supplier_name": "Nombre fiscal o comercial del proveedor",
  "invoice_number": "Número de factura o albarán",
  "issue_date": "YYYY-MM-DD",
  "due_date": "YYYY-MM-DD o null",
  "base_amount": numero_base_imponible,
  "vat_rate": numero_porcentaje_iva_principal_ej_4_10_21_o_0,
  "vat_amount": numero_cuota_iva,
  "total_amount": numero_total_con_iva
}`;

      const geminiRes = await callGemini({
        contents: [
          {
            role: "user",
            parts: [
              { text: invPrompt },
              { inline_data: { mime_type: mimeType, data: fileBase64 } },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.1,
          maxOutputTokens: 800,
          responseMimeType: "application/json",
        },
      });

      const rawText = geminiRes?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
      let extracted: Record<string, unknown> = {};
      try {
        extracted = JSON.parse(rawText);
      } catch {
        extracted = {};
      }

      const { data: providers } = await supabaseAdmin
        .from("providers")
        .select("id, name");

      const supName = String(extracted.supplier_name || "").trim();
      let matchedProvider: { id: string; name: string } | null = null;
      if (supName && Array.isArray(providers)) {
        const best = providers
          .map((p) => ({ p, score: similarityScore(supName, p.name) }))
          .sort((a, b) => b.score - a.score)[0];
        if (best && best.score >= 0.45) {
          matchedProvider = best.p;
        }
      }

      return jsonResponse({
        ok: true,
        extracted,
        matched_provider_id: matchedProvider?.id || null,
        matched_provider_name: matchedProvider?.name || null,
      });
    }

    // ── MODO: MOTOR HÍBRIDO UNIVERSAL DE FACTURAS Y ALBARANES ───────────────
    if (mode === "parse_invoice_hybrid") {
      let fileBase64 = String(body.fileBase64 || "").trim();
      const storagePath = String(body.storagePath || body.storage_path || "").trim();
      let mimeType = String(body.mimeType || body.mime_type || "application/pdf").trim();

      if (!fileBase64 && storagePath) {
        const { data: downloaded, error: dlErr } = await supabaseAdmin.storage
          .from("supplier-invoices")
          .download(storagePath);
        if (dlErr || !downloaded) {
          return jsonResponse(
            {
              error: `No se pudo descargar el archivo desde Storage (${storagePath}): ${dlErr?.message || "archivo no encontrado"}.`,
            },
            400
          );
        }
        const buf = await downloaded.arrayBuffer();
        if (buf.byteLength === 0) {
          return jsonResponse({ error: "El archivo descargado de Storage está vacío." }, 400);
        }
        if (buf.byteLength > 18 * 1024 * 1024) {
          return jsonResponse(
            {
              error: `El archivo (${(buf.byteLength / 1024 / 1024).toFixed(1)} MB) supera el límite de 18 MB para lectura directa con IA. Comprime el PDF o haz una foto de cada página.`,
            },
            413
          );
        }
        if (downloaded.type && downloaded.type !== "application/octet-stream") {
          mimeType = downloaded.type;
        }
        fileBase64 = arrayBufferToBase64(buf);
      }

      if (!fileBase64) {
        return jsonResponse({ error: "Adjunta una factura o albarán (PDF o imagen) primero." }, 400);
      }

      const normStr = (s: unknown) =>
        String(s || "")
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .toLowerCase()
          .replace(/[^a-z0-9\s]/g, " ")
          .replace(/\s+/g, " ")
          .trim();

      const normCif = (s: unknown) =>
        String(s || "")
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, "")
          .trim();

      const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
      const round4 = (n: number) => Math.round((n + Number.EPSILON) * 10000) / 10000;

      const parsePackFactorFromText = (text: unknown, calcType?: string | null): number | null => {
        const s = String(text || "").toLowerCase().replace(",", ".");
        if (!s.trim()) return null;
        if (calcType === "unidad") {
          const packMatch = s.match(/(?:caja|pack|c\/|x)\s*(\d+(?:\.\d+)?)/i) || s.match(/(\d+(?:\.\d+)?)\s*(?:uds?|unidades|pzs?|piezas)/i);
          if (packMatch) {
            const val = Number(packMatch[1]);
            if (Number.isFinite(val) && val > 0) return Math.round(val * 100) / 100;
          }
          return null;
        }
        // Peso / volumen -> convertir a gramos / ml
        const kgMatch = s.match(/(\d+(?:\.\d+)?)\s*(?:kg|kilos?|l|litros?)\b/i);
        if (kgMatch) {
          const val = Number(kgMatch[1]);
          if (Number.isFinite(val) && val > 0) return Math.round(val * 1000);
        }
        const gMatch = s.match(/(\d+(?:\.\d+)?)\s*(?:g|gr|grs|gramos?|ml)\b/i);
        if (gMatch) {
          const val = Number(gMatch[1]);
          if (Number.isFinite(val) && val > 0) return Math.round(val);
        }
        const packMatch = s.match(/(?:caja|pack|c\/|x)\s*(\d+(?:\.\d+)?)/i);
        if (packMatch && !calcType) {
          const val = Number(packMatch[1]);
          if (Number.isFinite(val) && val > 0) return Math.round(val * 100) / 100;
        }
        return null;
      };

      const resolvePackFactor = (
        detectedFromText: number | null,
        calcType: string | null | undefined,
        purchaseFormat: unknown,
        rawDesc?: string | null
      ): number => {
        // Regla estricta: si el ingrediente destino es 'unidad', NUNCA aplicar pesos (ej. 1KG -> 1000).
        // Solo multipacks explícitos ('Caja 12', 'Pack 6', 'x24') o 1 ud (suelto).
        if (calcType === "unidad") {
          const packFromDesc = parsePackFactorFromText(rawDesc, "unidad");
          if (packFromDesc && packFromDesc > 0) return packFromDesc;
          const packFromFormat = parsePackFactorFromText(purchaseFormat, "unidad");
          if (packFromFormat && packFromFormat > 0) return packFromFormat;
          return 1;
        }
        if (detectedFromText && detectedFromText > 0) {
          return detectedFromText;
        }
        const fromFormat = parsePackFactorFromText(purchaseFormat, calcType);
        if (fromFormat && fromFormat > 0) return fromFormat;
        const rawFmtNum = Number(String(purchaseFormat || "").replace(",", "."));
        if (Number.isFinite(rawFmtNum) && rawFmtNum > 0) {
          if (calcType === "peso" && rawFmtNum <= 50) return Math.round(rawFmtNum * 1000);
          return rawFmtNum;
        }
        return 1;
      };

      // PASO 1: Extracción Vision-LLM estructurada (gemini-3.5-flash-lite)
      const hybridPrompt = `Eres un experto contable de hostelería española. Analiza este documento (factura, albarán o ticket de proveedor, en PDF o foto).
Extrae TODOS los datos fiscales y TODAS las líneas de producto con exactitud.
Devuelve ÚNICAMENTE un JSON válido con esta estructura exacta (sin markdown ni texto extra):
{
  "supplier_cif": "NIF/CIF sin espacios ni guiones o null",
  "supplier_name": "Nombre fiscal o comercial del proveedor",
  "document_type": "factura" | "albaran" | "ticket",
  "invoice_number": "Número de documento/factura/ticket",
  "issue_date": "YYYY-MM-DD",
  "prices_include_vat": true o false (true si los precios de línea incluyen IVA, como tickets de supermercado GO 99 / Mercadona),
  "subtotal_net": numero_base_imponible_sin_iva,
  "tax_breakdown": [
    { "rate": 21, "base": 111.57, "vat": 23.43 }
  ],
  "total_gross": numero_total_con_iva,
  "lines": [
    {
      "raw_description": "Descripción exacta de la línea",
      "supplier_code": "Código/referencia del proveedor o null",
      "ean": "Código de barras EAN o null",
      "quantity": numero_unidades_o_cantidad,
      "unit_label": "ud | kg | g | l | ml | caja | saco | etc.",
      "detected_pack_factor": numero_entero_o_null (deducido del texto de la línea: ej. "1KG"->"1000", "20KG"->"20000", "500G"->"500", "1L"->"1000", "CAJA 24"->"24"; null si no menciona peso/volumen/multipack),
      "unit_price": numero_precio_unitario_como_aparece_en_linea,
      "discount_percent": numero_porcentaje_descuento_0_si_no_hay,
      "tax_rate": numero_tipo_iva_ej_4_10_21,
      "line_total": numero_importe_linea_como_aparece
    }
  ]
}`;

      const geminiRes = await callGemini({
        contents: [
          {
            role: "user",
            parts: [
              { text: hybridPrompt },
              { inline_data: { mime_type: mimeType, data: fileBase64 } },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.05,
          maxOutputTokens: 2500,
          responseMimeType: "application/json",
        },
      });

      const rawText = geminiRes?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
      // deno-lint-ignore no-explicit-any
      let extracted: Record<string, any> = {};
      try {
        extracted = JSON.parse(rawText);
      } catch {
        const jsonMatch = rawText.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          try {
            extracted = JSON.parse(jsonMatch[0]);
          } catch {
            extracted = {};
          }
        }
      }

      // PASO 2: Identificación determinista del proveedor (CIF exacto -> similitud nombre)
      const { data: providers } = await supabaseAdmin
        .from("providers")
        .select("id, name, legal_name, tax_id, payment_method, payment_terms_days");

      const cifClean = normCif(extracted.supplier_cif);
      const supName = String(extracted.supplier_name || "").trim();
      // deno-lint-ignore no-explicit-any
      let matchedProvider: any = null;

      if (cifClean && Array.isArray(providers)) {
        matchedProvider = providers.find((p) => normCif(p.tax_id) === cifClean) || null;
      }
      if (!matchedProvider && supName && Array.isArray(providers)) {
        const best = providers
          .map((p) => ({
            p,
            score: Math.max(
              similarityScore(supName, p.name || ""),
              similarityScore(supName, p.legal_name || "")
            ),
          }))
          .sort((a, b) => b.score - a.score)[0];
        if (best && best.score >= 0.45) {
          matchedProvider = best.p;
        }
      }

      const pricesIncludeVat = Boolean(extracted.prices_include_vat);
      const rawLines = Array.isArray(extracted.lines) ? extracted.lines : [];

      // Preparar líneas con precio neto unitario y total neto sin IVA
      // deno-lint-ignore no-explicit-any
      const enrichedLines: any[] = rawLines.map((ln: any, idx: number) => {
        const qty = Math.max(0.001, Number(ln.quantity ?? 1) || 1);
        const taxRate = Number.isFinite(Number(ln.tax_rate)) ? Number(ln.tax_rate) : 21;
        const disc = Math.max(0, Math.min(99, Number(ln.discount_percent ?? 0) || 0));
        const rawUnit = Number(ln.unit_price ?? 0) || 0;
        const rawTotal = Number(ln.line_total ?? rawUnit * qty) || rawUnit * qty;

        const grossLine = pricesIncludeVat ? rawTotal : rawTotal * (1 + taxRate / 100);
        const rawNetLine = pricesIncludeVat ? rawTotal / (1 + taxRate / 100) : rawTotal;
        // Si rawTotal no traía el descuento aplicado, se respeta discount_percent sobre rawUnit * qty
        const computedFromUnit = pricesIncludeVat
          ? (rawUnit * qty * (1 - disc / 100)) / (1 + taxRate / 100)
          : rawUnit * qty * (1 - disc / 100);
        const lineTotalNet = round2(rawNetLine > 0 ? rawNetLine : computedFromUnit);
        const unitPriceNet = round4(qty > 0 ? lineTotalNet / qty : 0);

        const rawDetectedFactor = Number(ln.detected_pack_factor);
        const textDetectedFactor =
          Number.isFinite(rawDetectedFactor) && rawDetectedFactor > 0
            ? rawDetectedFactor
            : parsePackFactorFromText(ln.raw_description, null);

        return {
          _idx: idx,
          raw_description: String(ln.raw_description || "").trim(),
          normalized_description: normStr(ln.raw_description),
          supplier_code: ln.supplier_code ? String(ln.supplier_code).trim() : null,
          ean: ln.ean ? String(ln.ean).trim() : null,
          quantity: qty,
          unit_label: ln.unit_label ? String(ln.unit_label).trim() : "ud",
          detected_pack_factor: textDetectedFactor || null,
          unit_price_gross: round4(qty > 0 ? grossLine / qty : 0),
          line_total_gross: round2(grossLine),
          discount_percent: disc,
          tax_rate: taxRate,
          unit_price_net: unitPriceNet,
          line_total_net: lineTotalNet,
          conversion_factor: textDetectedFactor && textDetectedFactor > 0 ? textDetectedFactor : 1,
          classification: "general_expense",
          ingredient_id: null,
          ingredient_name: null,
          last_unit_price_net: null,
          price_variation_pct: null,
          match_source: "manual",
          confidence: 0,
        };
      });

      // PASO 3: Resolución de productos en 3 niveles
      // Nivel 1: Memoria exacta (provider_product_mappings) — 0 tokens
      if (matchedProvider?.id && enrichedLines.length > 0) {
        const { data: mappings } = await supabaseAdmin
          .from("provider_product_mappings")
          .select("supplier_code, normalized_description, ingredient_id, classification, conversion_factor, last_unit_price_net, ingredient:ingredients(id, name, purchase_price)")
          .eq("provider_id", matchedProvider.id);

        if (Array.isArray(mappings) && mappings.length > 0) {
          for (const ln of enrichedLines) {
            const byCode = ln.supplier_code
              ? mappings.find(
                  (m) =>
                    m.supplier_code &&
                    m.supplier_code.trim().toLowerCase() === ln.supplier_code.toLowerCase()
                )
              : null;
            const byDesc = !byCode
              ? mappings.find((m) => m.normalized_description === ln.normalized_description)
              : null;
            const m = byCode || byDesc;
            if (m) {
              // deno-lint-ignore no-explicit-any
              const ingObj = Array.isArray(m.ingredient) ? m.ingredient[0] : (m.ingredient as any);
              const refPrice = Number(m.last_unit_price_net || ingObj?.purchase_price || 0);
              const varPct =
                refPrice > 0 && ln.unit_price_net > 0
                  ? round2(((ln.unit_price_net - refPrice) / refPrice) * 100)
                  : null;
              ln.classification = m.classification || "ingredient_existing";
              ln.ingredient_id = m.classification === "general_expense" ? null : m.ingredient_id;
              ln.ingredient_name = ingObj?.name || null;
              ln.conversion_factor = Number(m.conversion_factor || 1);
              ln.last_unit_price_net = refPrice > 0 ? refPrice : null;
              ln.price_variation_pct = varPct;
              ln.match_source = "mapping";
              ln.confidence = byCode ? 0.99 : 0.95;
            }
          }
        }
      }

      // Nivel 2: Código de barras EAN directo contra public.ingredients.barcode — 0 tokens
      const unresolvedWithEan = enrichedLines.filter(
        (ln) => ln.match_source === "manual" && ln.ean
      );
      if (unresolvedWithEan.length > 0) {
        const eanList = Array.from(new Set(unresolvedWithEan.map((ln) => ln.ean)));
        const { data: byBarcode } = await supabaseAdmin
          .from("ingredients")
          .select("id, name, barcode, purchase_price, calculation_type, purchase_format")
          .in("barcode", eanList);

        if (Array.isArray(byBarcode) && byBarcode.length > 0) {
          for (const ln of unresolvedWithEan) {
            const ing = byBarcode.find((x) => x.barcode && x.barcode.trim() === ln.ean);
            if (ing) {
              const refPrice = Number(ing.purchase_price || 0);
              ln.classification = "ingredient_existing";
              ln.ingredient_id = ing.id;
              ln.ingredient_name = ing.name;
              ln.conversion_factor = resolvePackFactor(
                ln.detected_pack_factor,
                ing.calculation_type,
                ing.purchase_format,
                ln.raw_description
              );
              ln.last_unit_price_net = refPrice > 0 ? refPrice : null;
              ln.price_variation_pct =
                refPrice > 0 && ln.unit_price_net > 0
                  ? round2(((ln.unit_price_net - refPrice) / refPrice) * 100)
                  : null;
              ln.match_source = "ean";
              ln.confidence = 0.98;
            }
          }
        }
      }

      // Nivel 3: Deducción semántica acotada con Nana (SOLO líneas pendientes)
      const pendingNanaLines = enrichedLines.filter((ln) => ln.match_source === "manual");
      if (pendingNanaLines.length > 0) {
        // Acotar catálogo al proveedor actual (nunca toda la BD)
        let candidateQuery = supabaseAdmin
          .from("ingredients")
          .select("id, name, purchase_price, calculation_type, purchase_format");
        if (matchedProvider?.id) {
          candidateQuery = candidateQuery.eq("provider_id", matchedProvider.id).limit(120);
        } else {
          candidateQuery = candidateQuery.limit(60);
        }
        const { data: candidateIngredients } = await candidateQuery;

        const compactCandidates = (candidateIngredients || []).map((c) => ({
          id: c.id,
          name: c.name,
          unit: c.calculation_type === "unidad" ? "ud" : "g/ml",
          format: c.purchase_format,
        }));

        try {
          const matchPrompt = `Asigna cada línea de factura al ingrediente más probable de la lista de candidatos.
Si es menaje, equipamiento, electrodoméstico (ej. olla arrocera, cuchillo, limpieza, papel) o gasto no inventariable, usa classification="general_expense".
Si parece comida/bebida nueva que NO está en la lista de candidatos, usa classification="ingredient_new".
Solo usa "ingredient_existing" con ingredient_id si hay coincidencia razonable.

CANDIDATOS DEL PROVEEDOR:
${JSON.stringify(compactCandidates)}

LÍNEAS A CLASIFICAR:
${JSON.stringify(
  pendingNanaLines.map((l) => ({
    idx: l._idx,
    desc: l.raw_description,
    unit: l.unit_label,
    qty: l.quantity,
  }))
)}

Devuelve ÚNICAMENTE un JSON válido:
{ "matches": [ { "idx": 0, "classification": "ingredient_existing|ingredient_new|general_expense", "ingredient_id": "uuid o null", "conversion_factor": 1, "confidence": 0.0 } ] }`;

          const mRes = await callGemini({
            contents: [{ role: "user", parts: [{ text: matchPrompt }] }],
            generationConfig: {
              temperature: 0.05,
              maxOutputTokens: 1200,
              responseMimeType: "application/json",
            },
          });
          const mRaw = mRes?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
          const mJson = JSON.parse(mRaw);
          for (const item of Array.isArray(mJson.matches) ? mJson.matches : []) {
            const target = enrichedLines.find((l) => l._idx === item.idx);
            if (!target) continue;
            const validCls = ["ingredient_existing", "ingredient_new", "general_expense"].includes(
              item.classification
            )
              ? item.classification
              : "general_expense";
            const ingObj =
              validCls === "ingredient_existing" && item.ingredient_id
                ? (candidateIngredients || []).find((c) => c.id === item.ingredient_id)
                : null;
            target.classification = ingObj ? "ingredient_existing" : validCls === "ingredient_existing" ? "ingredient_new" : validCls;
            target.ingredient_id = ingObj?.id || null;
            target.ingredient_name = ingObj?.name || null;
            const llmFactor = Number(item.conversion_factor);
            const fallbackFactor = ingObj
              ? resolvePackFactor(
                  target.detected_pack_factor,
                  ingObj.calculation_type,
                  ingObj.purchase_format,
                  target.raw_description
                )
              : target.detected_pack_factor || 1;
            target.conversion_factor =
              ingObj?.calculation_type === "unidad"
                ? fallbackFactor
                : fallbackFactor > 1
                ? fallbackFactor
                : Number.isFinite(llmFactor) && llmFactor > 1
                ? llmFactor
                : fallbackFactor;
            target.match_source = "nana";
            target.confidence = Number(item.confidence || 0.7);
            if (ingObj && Number(ingObj.purchase_price || 0) > 0 && target.unit_price_net > 0) {
              const refPrice = Number(ingObj.purchase_price);
              target.last_unit_price_net = refPrice;
              target.price_variation_pct = round2(
                ((target.unit_price_net - refPrice) / refPrice) * 100
              );
            }
          }
        } catch (nanaErr) {
          console.warn("[parse_invoice_hybrid] Nivel 3 semantic match falló:", nanaErr);
        }
      }

      // PASO 4: Guardarraíles matemáticos y detección de duplicados
      const taxBreakdown = Array.isArray(extracted.tax_breakdown) ? extracted.tax_breakdown : [];
      const sumVatFromBreakdown = taxBreakdown.reduce(
        (s: number, t: { vat?: number }) => s + (Number(t?.vat) || 0),
        0
      );
      const sumBaseFromLines = round2(
        enrichedLines.reduce((s, ln) => s + Number(ln.line_total_net || 0), 0)
      );
      const sumGrossFromLines = round2(
        enrichedLines.reduce((s, ln) => s + Number(ln.line_total_gross || 0), 0)
      );

      const subtotalNet = round2(
        Number(extracted.subtotal_net ?? sumBaseFromLines) || sumBaseFromLines
      );
      const totalGross = round2(
        Number(extracted.total_gross ?? sumGrossFromLines) || sumGrossFromLines
      );
      const totalVat = round2(
        taxBreakdown.length > 0 ? sumVatFromBreakdown : Math.max(0, totalGross - subtotalNet)
      );
      const mathDiff = round2(subtotalNet + totalVat - totalGross);
      const mathOk = Math.abs(mathDiff) <= 0.02;

      const invNumber = String(extracted.invoice_number || "").trim();
      let isDuplicate = false;
      if (matchedProvider?.id && invNumber) {
        const { data: dupRow } = await supabaseAdmin
          .from("supplier_invoices")
          .select("id")
          .eq("supplier_id", matchedProvider.id)
          .ilike("invoice_number", invNumber)
          .maybeSingle();
        isDuplicate = Boolean(dupRow?.id);
      }

      return jsonResponse({
        ok: true,
        header: {
          supplier_cif: cifClean || null,
          supplier_name: supName,
          document_type: ["factura", "albaran", "ticket"].includes(extracted.document_type)
            ? extracted.document_type
            : "factura",
          invoice_number: invNumber,
          issue_date: extracted.issue_date || null,
          prices_include_vat: pricesIncludeVat,
          subtotal_net: subtotalNet,
          tax_breakdown: taxBreakdown,
          total_vat: totalVat,
          total_gross: totalGross,
          math_ok: mathOk,
          math_diff: mathDiff,
          is_duplicate: isDuplicate,
        },
        matched_provider: matchedProvider || null,
        suggested_new_provider: matchedProvider
          ? null
          : {
              name: supName,
              legal_name: supName,
              tax_id: cifClean || null,
            },
        lines: enrichedLines,
      });
    }

    // ── RECOPILAR IMÁGENES ───────────────────────────────────────────────────
    const imgList: string[] = [];
    if (typeof imageBase64 === "string" && imageBase64.trim()) imgList.push(imageBase64.trim());
    if (Array.isArray(imagesBase64)) {
      for (const img of imagesBase64) {
        if (typeof img === "string" && img.trim()) imgList.push(img.trim());
      }
    }

    // ── MODO: NANA SCAN V2 (PRODUCTO BILINGÜE + DETECCIÓN DUPLICADOS) ────────
    if (mode === "scan_product") {
      if (imgList.length === 0) {
        return jsonResponse({ error: "Se requiere al menos 1 imagen para escanear." }, 400);
      }

      const scanPrompt = `Analiza estas ${imgList.length} foto(s) de un producto/ingrediente para un restaurante japonés (BaChan Teishoku & Izakaya).
Devuelve ÚNICAMENTE un JSON válido con esta estructura exacta:
{
  "name": "Nombre claro en español del ingrediente",
  "japanese_name": "Nombre en japonés (kanji/katakana/hiragana). Tradúcelo si la etiqueta está en español",
  "brand": "Marca o null",
  "barcode": "Código EAN numérico o null",
  "purchase_format": numero_decimal_o_null,
  "calculation_type": "peso" o "unidad",
  "unit_name": "kg" o "L" o "ud",
  "category_name": "Categoría sugerida (ej. Proteínas, Verduras, Despensa, Salsas, Bebidas, Packaging)",
  "storage_location": "Cámara Frío" | "Congelador" | "Secos" | "Despensa Asiática" | "Barra",
  "allergens": ["solo valores exactos de esta lista: ${EU_ALLERGENS.join(", ")}"],
  "confidence_notes": "Nota breve en ${activeLang === "ja" ? "japonés" : "español"}"
}
Reglas para purchase_format: si es 500 g -> 0.5 y unit_name="kg", calculation_type="peso"; si es 1 L -> 1 y unit_name="L", calculation_type="peso"; si son 20 uds -> 20 y unit_name="ud", calculation_type="unidad".`;

      const parts: unknown[] = [{ text: scanPrompt }];
      for (const b64 of imgList.slice(0, 3)) {
        parts.push({ inline_data: { mime_type: "image/jpeg", data: b64 } });
      }

      const geminiRes = await callGemini({
        contents: [{ role: "user", parts }],
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: 900,
          responseMimeType: "application/json",
        },
      });

      const rawText = geminiRes?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
      let extracted: Record<string, unknown> = {};
      try {
        extracted = JSON.parse(rawText);
      } catch {
        extracted = {};
      }

      // Detección previa de duplicados contra public.ingredients
      const { data: existingIngs } = await supabaseAdmin
        .from("ingredients")
        .select("id, name, japanese_name, barcode, supplier_sku, provider_product_code, purchase_price, purchase_format, stock, storage_location");

      let duplicateMatch: Record<string, unknown> | null = null;
      const ean = String(extracted.barcode || "").trim();
      const candName = String(extracted.name || "").trim();
      const candJa = String(extracted.japanese_name || "").trim();

      if (ean) {
        const byEan = (existingIngs || []).find(
          (i) => i.barcode === ean || i.supplier_sku === ean || i.provider_product_code === ean
        );
        if (byEan) duplicateMatch = { ...byEan, match_reason: "barcode" };
      }
      if (!duplicateMatch && (candName || candJa)) {
        const scored = (existingIngs || [])
          .map((i) => ({
            item: i,
            score: Math.max(similarityScore(candName, i.name), similarityScore(candJa, i.japanese_name || "")),
          }))
          .sort((a, b) => b.score - a.score)[0];
        if (scored && scored.score >= 0.72) {
          duplicateMatch = { ...scored.item, match_reason: "name", score: Number(scored.score.toFixed(2)) };
        }
      }

      return jsonResponse({
        ok: true,
        extracted,
        duplicateMatch,
      });
    }

    // ── MODO: ESCÁNER DE ALBARÁN MULTI-LÍNEA ─────────────────────────────────
    if (mode === "scan_delivery_note") {
      if (imgList.length === 0) {
        return jsonResponse({ error: "Sube o fotografía un albarán primero." }, 400);
      }

      const notePrompt = `Eres un experto administrativo de restaurante japonés. Lee este albarán de proveedor y extrae todas las líneas de productos recibidos.
Devuelve ÚNICAMENTE un JSON válido con esta estructura:
{
  "supplier_name": "Nombre del proveedor o null",
  "document_date": "YYYY-MM-DD o null",
  "document_number": "Número de albarán o null",
  "lines": [
    {
      "raw_name": "Descripción del artículo en el albarán",
      "supplier_sku": "Código/referencia si aparece o null",
      "quantity_received": numero_cantidad_recibida,
      "unit_hint": "kg | L | ud | caja",
      "unit_price": numero_precio_unitario_sin_iva_o_null,
      "total_price": numero_importe_linea_o_null
    }
  ]
}`;

      const parts: unknown[] = [{ text: notePrompt }];
      for (const b64 of imgList.slice(0, 3)) {
        parts.push({ inline_data: { mime_type: "image/jpeg", data: b64 } });
      }

      const geminiRes = await callGemini({
        contents: [{ role: "user", parts }],
        generationConfig: {
          temperature: 0.15,
          maxOutputTokens: 2048,
          responseMimeType: "application/json",
        },
      });

      const rawText = geminiRes?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = { lines: [] };
      }

      const { data: existingIngs } = await supabaseAdmin
        .from("ingredients")
        .select("id, name, japanese_name, supplier_sku, provider_product_code, stock, purchase_price, purchase_format, calculation_type, provider");

      const rawLines = Array.isArray(parsed.lines) ? parsed.lines : [];
      const matchedLines = rawLines.map((line: Record<string, unknown>) => {
        const sku = String(line.supplier_sku || "").trim();
        const rName = String(line.raw_name || "").trim();
        let match = null;
        if (sku) {
          match = (existingIngs || []).find((i) => i.supplier_sku === sku || i.provider_product_code === sku) || null;
        }
        if (!match && rName) {
          const scored = (existingIngs || [])
            .map((i) => ({ item: i, score: similarityScore(rName, i.name) }))
            .sort((a, b) => b.score - a.score)[0];
          if (scored && scored.score >= 0.45) match = scored.item;
        }
        return {
          ...line,
          ingredient_id: match?.id || null,
          ingredient_name: match?.name || null,
          current_stock: match?.stock ?? null,
          current_purchase_price: match?.purchase_price ?? null,
          apply: Boolean(match?.id),
        };
      });

      return jsonResponse({
        ok: true,
        supplier_name: parsed.supplier_name || null,
        document_date: parsed.document_date || null,
        document_number: parsed.document_number || null,
        lines: matchedLines,
      });
    }

    // ── MODO: NANA CHAT & VISION CON TOOL CALLING EN SERVIDOR ────────────────
    const systemText =
      activeLang === "ja"
        ? `あなたは「BaChan Teishoku & Izakaya」の業務AIアシスタント「NANA」です。
現在の操作担当者は ${staff.name}（権限: ${staff.role_id}）です。
飲食・厨房・原価管理に自然な日本語で、簡潔かつ的確に回答してください。
データベースの情報を確認する場合は必ずツール（search_ingredients, get_low_stock_alerts, get_recipe_margins, get_sales_summary）を使用してください。
価格や在庫更新・発注下書き・レシピ下書きを行う場合は、必ず propose_* ツールを使い、ユーザーの事前確認カードを提示してください。`
        : `Eres NANA, el asistente operativo inteligente de "BaChan Teishoku & Izakaya".
El operario activo es ${staff.name} (rol: ${staff.role_id}).
Responde en español profesional, directo y útil para gestión de cocina, escandallos, almacén y TPV.
Usa siempre las herramientas de lectura (search_ingredients, get_low_stock_alerts, get_recipe_margins, get_sales_summary, get_daily_briefing, analyze_price_impact, compare_supplier_prices, audit_cash_sessions) para consultar datos reales en vivo.
Para cualquier cambio en BD (precio, stock, ubicación, merma, pedido o borrador de receta), usa obligatoriamente las herramientas propose_* para mostrar una tarjeta de confirmación previa al usuario.`;

    const userParts: unknown[] = [{ text: prompt || (imgList.length > 0 ? "Analiza esta imagen." : "Hola") }];
    for (const b64 of imgList.slice(0, 3)) {
      userParts.push({ inline_data: { mime_type: "image/jpeg", data: b64 } });
    }

    const contents: unknown[] = [{ role: "user", parts: userParts }];
    const pendingActions: unknown[] = [];
    let finalMessage = "";

    for (let turn = 0; turn < 4; turn++) {
      const geminiRes = await callGemini({
        system_instruction: { parts: [{ text: systemText }] },
        contents,
        tools: CHAT_TOOLS,
        generationConfig: {
          temperature: 0.35,
          maxOutputTokens: 1200,
        },
      });

      const candidate = geminiRes?.candidates?.[0];
      const parts = candidate?.content?.parts || [];
      contents.push({ role: "model", parts });

      const functionCalls = parts.filter((p: Record<string, unknown>) => Boolean(p.functionCall));
      const textParts = parts.filter((p: Record<string, unknown>) => typeof p.text === "string").map((p: Record<string, unknown>) => p.text);

      if (functionCalls.length === 0) {
        finalMessage = textParts.join("\n").trim();
        break;
      }

      const functionResponses: unknown[] = [];
      for (const fcPart of functionCalls) {
        const fc = fcPart.functionCall as { name: string; args?: Record<string, unknown> };
        const args = fc.args || {};
        let result: unknown;
        if (fc.name.startsWith("propose_")) {
          const built = await buildPendingAction(supabaseAdmin, fc.name, args);
          if (built.proposal) pendingActions.push(built.proposal);
          result = built;
        } else {
          result = await runReadTool(supabaseAdmin, fc.name, args);
        }
        functionResponses.push({
          functionResponse: {
            name: fc.name,
            response: { result },
          },
        });
      }

      contents.push({ role: "user", parts: functionResponses });
    }

    if (!finalMessage && pendingActions.length > 0) {
      finalMessage =
        activeLang === "ja"
          ? "変更内容のプレビューを作成しました。下のカードから「確定して保存」を押してください。"
          : "He preparado la vista previa del cambio. Revísala y pulsa «Confirmar y Guardar».";
    }

    return jsonResponse({
      ok: true,
      message: finalMessage || (activeLang === "ja" ? "処理が完了しました。" : "Listo."),
      pendingActions,
      model: GEMINI_MODEL,
    });
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    return jsonResponse({ error: e?.message || "Error interno en nana-chat" }, e?.status || 500);
  }
});
