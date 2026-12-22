import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import JSZip from "https://esm.sh/jszip@3.10.1";

/**
 * BaChan Bento Box — Edge Function: sheets-sync
 * Soporta dos adaptadores de transporte sin cambiar la cola Outbox ni el mapeo:
 *  - Opción 3B (Activa si existe APPS_SCRIPT_WEBHOOK_URL): Puente Google Apps Script `doPost`
 *    (0 dependencias GCP, no caduca nunca, LockService nativo).
 *  - Opción C  (Fallback si existe GOOGLE_SERVICE_ACCOUNT_JSON): Google Sheets API v4 directa.
 *
 * Reglas estrictas garantizadas:
 *  1. NUNCA sobrescribe columnas con fórmulas protegidas en UPDATE:
 *     - Proveedores!J (COUNTIF)
 *     - Subrecetas_Ref!G (€/gr o €/ud)
 *     - Insumos!K,L (purchase_price €/kg, €/gr)
 *     - Recetas!F,I,J,K,L,M (VLOOKUP, Gramaje Bruto/Total, Unidad, Costo Unitario/Ración)
 *  2. NUNCA ejecuta deleteRow() en Recetas (protege la tabla paralela O:W frente a B:M).
 *  3. Ajusta el separador de fórmulas según el transporte:
 *     - Apps Script setValues() exige sintaxis US-EN (comas `,`)
 *     - Sheets API v4 USER_ENTERED en locale es_ES exige punto y coma (`;`)
 *  4. Envía números como floats JSON nativos y teléfonos/IDs en modo RAW para evitar #ERROR!.
 *  5. Maneja yield_scenario='weight' (D=net_yield/1000, G=quantity/D) y fija Recetas!H=0.
 *  6. Propaga renombrados de proveedores hacia Insumos!N automáticamente.
 */

const SPREADSHEET_ID =
  Deno.env.get("GOOGLE_SPREADSHEET_ID") ||
  "1-P9oLFL0a0I12yaMKeq4sY7uOzj49p8F7BWyKBXbITM";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const SHEETS_SYNC_SECRET = Deno.env.get("SHEETS_SYNC_SECRET") || "";

// Transporte Opción 3B (Apps Script doPost)
const APPS_SCRIPT_WEBHOOK_URL = Deno.env.get("APPS_SCRIPT_WEBHOOK_URL") || "";
const APPS_SCRIPT_SECRET = Deno.env.get("APPS_SCRIPT_SECRET") || SHEETS_SYNC_SECRET;

// Transporte Opción C (Google Sheets API v4 Service Account, opcional)
const GOOGLE_SERVICE_ACCOUNT_JSON = Deno.env.get("GOOGLE_SERVICE_ACCOUNT_JSON") || "";

const SHEETS_API_BASE = `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}`;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-sync-secret, x-bachan-key, x-supabase-api-version",
};

// ─── Utilidades de fecha y formato ───────────────────────────────────────────

function nowMadridTimestamp(): string {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Madrid",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  })
    .format(new Date())
    .replace("T", " ");
}

function toISODate(ts: string | null | undefined): string {
  if (!ts) return "";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Madrid",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

function cleanStr(val: unknown): string {
  return typeof val === "string" ? val.trim() : "";
}

function toNum(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

const ALLERGEN_LABELS_ES: Record<string, string> = {
  gluten: "Gluten",
  crustaceans: "Crustáceos",
  eggs: "Huevos",
  fish: "Pescado",
  peanuts: "Cacahuetes",
  soy: "Soja",
  milk: "Lácteos",
  tree_nuts: "Frutos de cáscara",
  celery: "Apio",
  mustard: "Mostaza",
  sesame: "Sésamo",
  sulphites: "Sulfitos",
  lupin: "Altramuces",
  molluscs: "Moluscos",
};

function formatAllergensES(val: unknown): string {
  if (!Array.isArray(val) || val.length === 0) return "";
  return val
    .map((code) => ALLERGEN_LABELS_ES[String(code).toLowerCase().trim()] || String(code))
    .filter((s) => s.length > 0)
    .join(", ");
}

function formatPrepTimeES(val: unknown): string {
  if (val === null || val === undefined || val === "") return "";
  const mins = Math.round(Number(val));
  if (!Number.isFinite(mins) || mins <= 0) return "";
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}h ${m}min` : `${h}h`;
}

function formatUtensilsES(val: unknown): string {
  if (Array.isArray(val)) {
    return val
      .map((item) => cleanStr(item))
      .filter((s) => s.length > 0)
      .join(", ");
  }
  return cleanStr(val);
}

function formatCookingTypesES(val: unknown): string {
  if (Array.isArray(val)) {
    return val
      .map((item) => cleanStr(item))
      .filter((s) => s.length > 0)
      .join(", ");
  }
  return cleanStr(val);
}

function computeRecipeSaleCost(rec: {
  yield_scenario?: string | null;
  cost_per_portion?: unknown;
  serving_weight_g?: unknown;
  net_yield?: unknown;
}): number {
  const costPerPortion = toNum(rec.cost_per_portion, 0);
  if (rec.yield_scenario === "weight") {
    const servingWeight = toNum(rec.serving_weight_g, 0);
    if (servingWeight > 0) {
      return Number(((costPerPortion / 1000) * servingWeight).toFixed(4));
    }
    const netYield = toNum(rec.net_yield, 0);
    if (netYield > 0) {
      return Number(((costPerPortion / 1000) * netYield).toFixed(4));
    }
  }
  return Number(costPerPortion.toFixed(4));
}

function formatRecipeCostRef(rec: {
  yield_scenario?: string | null;
  cost_per_portion?: unknown;
  serving_weight_g?: unknown;
  net_yield?: unknown;
}): string {
  const yieldScenario = rec.yield_scenario === "weight" ? "weight" : "units";
  const costPerPortion = toNum(rec.cost_per_portion, 0);
  const servingWeight = toNum(rec.serving_weight_g, 0);
  if (yieldScenario === "weight" && servingWeight > 0) {
    const saleCost = computeRecipeSaleCost(rec);
    return `${costPerPortion.toFixed(4)} €/kg · ${saleCost.toFixed(4)} €/rac (${Math.round(servingWeight)}g)`;
  }
  return `${costPerPortion.toFixed(4)} (${yieldScenario})`;
}

function computeRecipeSheetSaleCostCell(rec: {
  recipe_type?: string | null;
  yield_scenario?: string | null;
  cost_per_portion?: unknown;
  serving_weight_g?: unknown;
  net_yield?: unknown;
  is_published?: boolean | null;
  sale_price?: unknown;
}): number | string {
  const yieldScenario = rec.yield_scenario === "weight" ? "weight" : "units";
  const servingWeight = toNum(rec.serving_weight_g, 0);
  const salePrice = toNum(rec.sale_price, 0);
  if (yieldScenario === "weight" && rec.recipe_type === "elaboracion") {
    if (servingWeight > 0 || rec.is_published || salePrice > 0) {
      return computeRecipeSaleCost(rec);
    }
    return "";
  }
  return computeRecipeSaleCost(rec);
}

// ─── Interfaz de Transporte (Apps Script vs Google Sheets API v4) ────────────

interface ValueRange {
  range: string;
  values: (string | number | boolean | null)[][];
}

interface SheetsTransport {
  kind: "apps_script" | "sheets_api_v4";
  formulaSep: "," | ";";
  batchGet(ranges: string[]): Promise<Record<string, string[][]>>;
  batchWrite(raw: ValueRange[], userEntered: ValueRange[]): Promise<void>;
  ping?(): Promise<Record<string, unknown>>;
}

// --- Adaptador 3B: Google Apps Script Web App (`doPost`) ---

async function callAppsScript(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
  const res = await fetch(APPS_SCRIPT_WEBHOOK_URL, {
    method: "POST",
    redirect: "follow",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...payload, secret: APPS_SCRIPT_SECRET }),
  });

  const text = await res.text();
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(text);
  } catch {
    const snippet = text.slice(0, 220).replace(/\s+/g, " ");
    throw new Error(
      `Apps Script devolvió respuesta no-JSON (HTTP ${res.status}). Verifica que el despliegue Web App tenga acceso "Cualquier usuario". Inicio: ${snippet}`
    );
  }

  if (!res.ok || json.ok === false) {
    throw new Error(`Apps Script error (HTTP ${res.status}): ${json.error || JSON.stringify(json)}`);
  }
  return json;
}

function createAppsScriptTransport(): SheetsTransport {
  return {
    kind: "apps_script",
    formulaSep: ";", // Apps Script setValues() parsea fórmulas con el locale del libro (es_ES -> ';')
    async ping() {
      return await callAppsScript({ action: "ping" });
    },
    async batchGet(ranges: string[]) {
      const json = await callAppsScript({ action: "batchGet", ranges });
      return (json.ranges || {}) as Record<string, string[][]>;
    },
    async batchWrite(raw: ValueRange[], userEntered: ValueRange[]) {
      if (!raw.length && !userEntered.length) return;
      await callAppsScript({ action: "batchUpdate", raw, userEntered });
    },
  };
}

// --- Adaptador C: Google Sheets API v4 (Service Account JWT RS256) ---

function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const b64 = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\s+/g, "");
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes.buffer;
}

let cachedToken: { token: string; expiresAt: number } | null = null;

async function getGoogleAccessToken(): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.expiresAt - 60_000) {
    return cachedToken.token;
  }
  const creds = JSON.parse(GOOGLE_SERVICE_ACCOUNT_JSON);
  const clientEmail: string = creds.client_email;
  const privateKeyPem: string = creds.private_key;
  const tokenUri: string = creds.token_uri || "https://oauth2.googleapis.com/token";

  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: clientEmail,
      scope: "https://www.googleapis.com/auth/spreadsheets",
      aud: tokenUri,
      iat: nowSec,
      exp: nowSec + 3600,
    })
  );

  const signingInput = `${header}.${claim}`;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(privateKeyPem),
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

  const res = await fetch(tokenUri, {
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
  cachedToken = {
    token: data.access_token,
    expiresAt: Date.now() + (data.expires_in || 3600) * 1000,
  };
  return data.access_token;
}

async function createSheetsApiTransport(): Promise<SheetsTransport> {
  const token = await getGoogleAccessToken();

  const writeMode = async (data: ValueRange[], valueInputOption: "RAW" | "USER_ENTERED") => {
    if (!data.length) return;
    const res = await fetch(`${SHEETS_API_BASE}/values:batchUpdate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ valueInputOption, data }),
    });
    if (!res.ok) {
      throw new Error(`Sheets batchUpdate (${valueInputOption}) error (${res.status}): ${await res.text()}`);
    }
  };

  return {
    kind: "sheets_api_v4",
    formulaSep: ";", // Sheets API v4 USER_ENTERED con locale es_ES usa punto y coma
    async batchGet(ranges: string[]) {
      const params = new URLSearchParams();
      for (const r of ranges) params.append("ranges", r);
      params.set("valueRenderOption", "UNFORMATTED_VALUE");
      const res = await fetch(`${SHEETS_API_BASE}/values:batchGet?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (!res.ok) throw new Error(`Sheets batchGet error (${res.status}): ${JSON.stringify(json)}`);
      const out: Record<string, string[][]> = {};
      for (let i = 0; i < ranges.length; i++) {
        const vr = json.valueRanges?.[i];
        out[ranges[i]] = (vr?.values || []).map((row: unknown[]) =>
          row.map((c) => (c === null || c === undefined ? "" : String(c)))
        );
      }
      return out;
    },
    async batchWrite(raw: ValueRange[], userEntered: ValueRange[]) {
      await writeMode(raw, "RAW");
      await writeMode(userEntered, "USER_ENTERED");
    },
  };
}

async function resolveTransport(): Promise<SheetsTransport> {
  if (APPS_SCRIPT_WEBHOOK_URL) {
    return createAppsScriptTransport();
  }
  if (GOOGLE_SERVICE_ACCOUNT_JSON) {
    return await createSheetsApiTransport();
  }
  throw new Error(
    "Falta configurar APPS_SCRIPT_WEBHOOK_URL (Opción 3B) o GOOGLE_SERVICE_ACCOUNT_JSON (Opción C) en Supabase Secrets."
  );
}

// ─── Fórmulas dinámicas adaptadas al separador del transporte ────────────────

const LEGACY_PROVIDER_START_COL = 5;   // E (1-based)
const LEGACY_PROVIDER_END_COL = 10;    // J (1-based)
const DYNAMIC_PROVIDER_START_COL = 24; // X (1-based)
const DYNAMIC_PROVIDER_END_COL = 43;   // AQ (1-based, 20 slots dinámicos pre-formateados)

function colIndexToLetter(col1Based: number): string {
  let n = col1Based;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function normalizeProviderKey(val: unknown): string {
  return cleanStr(val).toLowerCase().replace(/\s+/g, " ");
}

// Alias históricos conocidos hacia cabeceras legacy de Insumos!E1:J1
const LEGACY_PROVIDER_ALIASES: Record<string, string> = {
  "el cairo": "carniceria samir",
  "cash&carry": "star cash&carry",
  "supermercado chino": "chino cash&carry",
};

function makeFormulas(sep: "," | ";") {
  const s = sep;
  return {
    providerCount: (r: number) => `=IF(B${r}=""${s}""${s}COUNTIF(Insumos!$N$3:$N${s}B${r}))`,
    subrecetaPerGram: (r: number) => `=IF(E${r}=""${s}""${s}IF(F${r}="Unidad"${s}E${r}${s}E${r}/1000))`,
    insumoK: (r: number) =>
      `=IF(AND(ISNUMBER(P${r})${s}P${r}>0)${s}P${r}${s}IF(ISBLANK(A${r})${s}""${s}IF(COUNT(E${r}:J${r}${s}X${r}:AQ${r})>0${s}MIN(E${r}:J${r}${s}X${r}:AQ${r})${s}0)))`,
    insumoL: (r: number) => `=IF(K${r}=""${s}""${s}IF(M${r}="Unidad"${s}K${r}${s}K${r}/1000))`,
    recetaF: (r: number) =>
      `=IF(E${r}=""${s}""${s}IFERROR(VLOOKUP(E${r}${s}Insumos!$A$3:$D${s}4${s}FALSE)${s}IFERROR(VLOOKUP(E${r}${s}Subrecetas_Ref!$B$2:$C${s}2${s}FALSE)${s}"Sin asignar")))`,
    recetaI: (r: number) => `=IF(E${r}=""${s}""${s}G${r}/(1-IF(H${r}=""${s}0${s}H${r})))`,
    recetaJ: (r: number) => `=IF(E${r}=""${s}""${s}I${r}*D${r})`,
    recetaK: (r: number) =>
      `=IF(E${r}=""${s}""${s}IFERROR(IF(VLOOKUP(E${r}${s}Insumos!$A$3:$M${s}13${s}FALSE)=""${s}"Gr"${s}VLOOKUP(E${r}${s}Insumos!$A$3:$M${s}13${s}FALSE))${s}IFERROR(VLOOKUP(E${r}${s}Subrecetas_Ref!$B$2:$F${s}5${s}FALSE)${s}"Gr")))`,
    recetaL: (r: number) =>
      `=IF(E${r}=""${s}""${s}IFERROR(J${r}*VLOOKUP(E${r}${s}Insumos!$A$3:$L${s}12${s}FALSE)${s}IFERROR(J${r}*VLOOKUP(E${r}${s}Subrecetas_Ref!$B$2:$G${s}6${s}FALSE)${s}0)))`,
    recetaM: (r: number) => `=IF(E${r}=""${s}""${s}IFERROR(L${r}/D${r}${s}0))`,
  };
}

// ─── Estado de índices en memoria ────────────────────────────────────────────

interface SheetIndex {
  providersById: Map<string, number>;
  freeProviderRows: number[];
  nextProviderRow: number;
  providerColByNormName: Map<string, string>;
  freeDynamicProviderCols: string[];
  insumosById: Map<string, number>;
  freeInsumoRows: number[];
  insumoProviderByRow: Map<number, string>;
  nextInsumoRow: number;
  subrecetasById: Map<string, number>;
  freeSubrecetaRows: number[];
  nextSubrecetaRow: number;
  recetaLinesByRecipeId: Map<string, number[]>;
  freeRecetaLineRows: number[];
  nextRecetaLineRow: number;
  recetaHeadersByRecipeId: Map<string, number>;
  freeRecetaHeaderRows: number[];
  nextRecetaHeaderRow: number;
}

async function loadSheetIndex(transport: SheetsTransport): Promise<SheetIndex> {
  const ranges = [
    "Proveedores!A2:A200",
    "Insumos!U3:U1000",
    "Insumos!N3:N1000",
    "Subrecetas_Ref!A2:A300",
    "Recetas!X5:Z1600",
    "Recetas!AA5:AA1600",
    "Insumos!E1:J1",
    "Insumos!X1:AQ1",
  ];
  const data = await transport.batchGet(ranges);

  const providerColByNormName = new Map<string, string>();
  const legacyHeadersRow = data[ranges[6]]?.[0] || [];
  for (let c = LEGACY_PROVIDER_START_COL; c <= LEGACY_PROVIDER_END_COL; c++) {
    const header = cleanStr(legacyHeadersRow[c - LEGACY_PROVIDER_START_COL]);
    const key = normalizeProviderKey(header);
    if (key) {
      providerColByNormName.set(key, colIndexToLetter(c));
    }
  }

  const freeDynamicProviderCols: string[] = [];
  const dynamicHeadersRow = data[ranges[7]]?.[0] || [];
  for (let c = DYNAMIC_PROVIDER_START_COL; c <= DYNAMIC_PROVIDER_END_COL; c++) {
    const colLetter = colIndexToLetter(c);
    const header = cleanStr(dynamicHeadersRow[c - DYNAMIC_PROVIDER_START_COL]);
    const key = normalizeProviderKey(header);
    if (key) {
      providerColByNormName.set(key, colLetter);
    } else {
      freeDynamicProviderCols.push(colLetter);
    }
  }

  const providersById = new Map<string, number>();
  const freeProviderRows: number[] = [];
  let maxProvRow = 1;
  (data[ranges[0]] || []).forEach((row, idx) => {
    const r = idx + 2;
    const id = cleanStr(row[0]);
    if (id) {
      providersById.set(id, r);
      maxProvRow = Math.max(maxProvRow, r);
    }
  });
  for (let r = 2; r < maxProvRow; r++) {
    if (![...providersById.values()].includes(r)) freeProviderRows.push(r);
  }

  const insumosById = new Map<string, number>();
  const freeInsumoRows: number[] = [];
  const usedInsumoRows = new Set<number>();
  let maxInsRow = 2;
  (data[ranges[1]] || []).forEach((row, idx) => {
    const r = idx + 3;
    const id = cleanStr(row[0]);
    if (id) {
      insumosById.set(id, r);
      usedInsumoRows.add(r);
      maxInsRow = Math.max(maxInsRow, r);
    }
  });
  for (let r = 3; r < maxInsRow; r++) {
    if (!usedInsumoRows.has(r)) freeInsumoRows.push(r);
  }

  const insumoProviderByRow = new Map<number, string>();
  (data[ranges[2]] || []).forEach((row, idx) => {
    const r = idx + 3;
    const p = cleanStr(row[0]);
    if (p) insumoProviderByRow.set(r, p);
  });

  const subrecetasById = new Map<string, number>();
  const freeSubrecetaRows: number[] = [];
  const usedSubRows = new Set<number>();
  let maxSubRow = 1;
  (data[ranges[3]] || []).forEach((row, idx) => {
    const r = idx + 2;
    const id = cleanStr(row[0]);
    if (id) {
      subrecetasById.set(id, r);
      usedSubRows.add(r);
      maxSubRow = Math.max(maxSubRow, r);
    }
  });
  for (let r = 2; r < maxSubRow; r++) {
    if (!usedSubRows.has(r)) freeSubrecetaRows.push(r);
  }

  const recetaLinesByRecipeId = new Map<string, number[]>();
  const freeRecetaLineRows: number[] = [];
  const usedLineRows = new Set<number>();
  let maxLineRow = 4;
  (data[ranges[4]] || []).forEach((row, idx) => {
    const r = idx + 5;
    const rid = cleanStr(row[0]);
    const status = cleanStr(row[2]);
    if (rid && status !== "ELIMINADO") {
      const list = recetaLinesByRecipeId.get(rid) || [];
      list.push(r);
      recetaLinesByRecipeId.set(rid, list);
      usedLineRows.add(r);
      maxLineRow = Math.max(maxLineRow, r);
    }
  });
  for (let r = 5; r < maxLineRow; r++) {
    if (!usedLineRows.has(r)) freeRecetaLineRows.push(r);
  }

  const recetaHeadersByRecipeId = new Map<string, number>();
  const freeRecetaHeaderRows: number[] = [];
  const usedHeaderRows = new Set<number>();
  let maxHeaderRow = 4;
  (data[ranges[5]] || []).forEach((row, idx) => {
    const r = idx + 5;
    const rid = cleanStr(row[0]);
    if (rid) {
      recetaHeadersByRecipeId.set(rid, r);
      usedHeaderRows.add(r);
      maxHeaderRow = Math.max(maxHeaderRow, r);
    }
  });
  for (let r = 5; r < maxHeaderRow; r++) {
    if (!usedHeaderRows.has(r)) freeRecetaHeaderRows.push(r);
  }

  return {
    providersById,
    freeProviderRows,
    nextProviderRow: maxProvRow + 1,
    providerColByNormName,
    freeDynamicProviderCols,
    insumosById,
    freeInsumoRows,
    insumoProviderByRow,
    nextInsumoRow: maxInsRow + 1,
    subrecetasById,
    freeSubrecetaRows,
    nextSubrecetaRow: maxSubRow + 1,
    recetaLinesByRecipeId,
    freeRecetaLineRows,
    nextRecetaLineRow: maxLineRow + 1,
    recetaHeadersByRecipeId,
    freeRecetaHeaderRows,
    nextRecetaHeaderRow: maxHeaderRow + 1,
  };
}

// ─── Gestión dinámica de columnas comparativas de proveedores en Insumos ─────

function ensureProviderColumn(
  index: SheetIndex,
  batch: BatchCollector,
  providerName: string,
  previousName = ""
): string | null {
  const cleanName = cleanStr(providerName);
  const normName = normalizeProviderKey(cleanName);
  if (!normName) return null;

  const cleanPrev = cleanStr(previousName);
  const normPrev = normalizeProviderKey(cleanPrev);

  // 1. Renombrado sincronizado: actualiza cabecera en fila 1 preservando historial de precios
  if (normPrev && normPrev !== normName) {
    const existingNewCol = index.providerColByNormName.get(normName);
    const prevCol = index.providerColByNormName.get(normPrev);
    if (prevCol && !existingNewCol) {
      batch.raw.push({ range: `Insumos!${prevCol}1:${prevCol}1`, values: [[cleanName]] });
      index.providerColByNormName.delete(normPrev);
      index.providerColByNormName.set(normName, prevCol);
      return prevCol;
    }
  }

  // 2. Coincidencia directa en fila 1 (E1:J1 o X1:AQ1, insensible a mayúsculas y espacios)
  const directCol = index.providerColByNormName.get(normName);
  if (directCol) return directCol;

  // 3. Alias histórico hacia las columnas originales E1:J1
  const aliasKey = LEGACY_PROVIDER_ALIASES[normName];
  if (aliasKey) {
    const aliasCol = index.providerColByNormName.get(aliasKey);
    if (aliasCol) return aliasCol;
  }

  // 4. Alta dinámica automática en el primer hueco libre de X:AQ
  const freeCol = index.freeDynamicProviderCols.shift();
  if (!freeCol) {
    console.warn(`[sheets-sync] Sin columnas dinámicas libres en Insumos!X:AQ para proveedor "${cleanName}"`);
    return null;
  }

  batch.raw.push({
    range: `Insumos!${freeCol}1:${freeCol}2`,
    values: [[cleanName], ["€/KG o UD"]],
  });
  index.providerColByNormName.set(normName, freeCol);
  return freeCol;
}

// ─── Procesadores por entidad ────────────────────────────────────────────────

interface BatchCollector {
  raw: ValueRange[];
  userEntered: ValueRange[];
}

async function syncProviderEvent(
  // deno-lint-ignore no-explicit-any
  supabase: any,
  index: SheetIndex,
  batch: BatchCollector,
  formulas: ReturnType<typeof makeFormulas>,
  entityId: string,
  operation: string,
  meta: Record<string, unknown>,
  ts: string
) {
  const existingRow = index.providersById.get(entityId);

  const clearProviderRow = (r: number) => {
    // Borrado visual limpio: vaciar A:I y K:P preservando fórmula protegida en J
    batch.raw.push({ range: `Proveedores!A${r}:I${r}`, values: [["", "", "", "", "", "", "", "", ""]] });
    batch.raw.push({ range: `Proveedores!K${r}:AB${r}`, values: [[...Array(18)].map(() => "")] });
    index.providersById.delete(entityId);
    index.freeProviderRows.push(r);
  };

  if (operation === "DELETE") {
    if (existingRow) clearProviderRow(existingRow);
    return;
  }

  const { data: p, error } = await supabase.from("providers").select("*").eq("id", entityId).maybeSingle();
  if (error) throw error;
  if (!p) {
    if (existingRow) clearProviderRow(existingRow);
    return;
  }

  const isNew = !existingRow;
  const row = existingRow || index.freeProviderRows.shift() || index.nextProviderRow++;
  index.providersById.set(entityId, row);

  const name = cleanStr(p.name);
  const prevName = cleanStr(meta?.previous_name);

  batch.raw.push({
    range: `Proveedores!A${row}:G${row}`,
    values: [[
      p.id,
      name,
      cleanStr(p.contact_person),
      cleanStr(p.phone),
      cleanStr(p.email),
      cleanStr(p.address),
      cleanStr(p.website),
    ]],
  });
  batch.userEntered.push({ range: `Proveedores!H${row}:H${row}`, values: [[toNum(p.min_order, 0)]] });
  batch.raw.push({ range: `Proveedores!I${row}:I${row}`, values: [[cleanStr(p.contact_info)]] });
  if (isNew) {
    batch.userEntered.push({ range: `Proveedores!J${row}:J${row}`, values: [[formulas.providerCount(row)]] });
  }
  batch.raw.push({ range: `Proveedores!K${row}:K${row}`, values: [["ACTIVO"]] });
  batch.userEntered.push({ range: `Proveedores!L${row}:L${row}`, values: [[toISODate(p.created_at)]] });
  batch.raw.push({ range: `Proveedores!M${row}:M${row}`, values: [[ts]] });

  // KPIs del proveedor en N:P (Consumo Reposición 30d €, Insumos Bajo Mínimo, Variación Precio %)
  const { data: kpi } = await supabase
    .from("v_provider_kpis_summary")
    .select("restock_30d_cost, low_stock_count, avg_price_variation_pct")
    .eq("provider_id", entityId)
    .maybeSingle();

  const restock30d = toNum(kpi?.restock_30d_cost, 0);
  const lowStockCount = Math.round(toNum(kpi?.low_stock_count, 0));
  const avgPriceVarDecimal = toNum(kpi?.avg_price_variation_pct, 0) / 100;

  batch.userEntered.push({
    range: `Proveedores!N${row}:P${row}`,
    values: [[restock30d, lowStockCount, avgPriceVarDecimal]],
  });
  batch.raw.push({
    range: `Proveedores!Q${row}:Q${row}`,
    values: [[cleanStr(p.logo_url)]],
  });
  const phonesExtra = Array.isArray(p.phones)
    ? p.phones.filter((ph) => ph?.number).map((ph) => `${ph.label || 'Tel'}: ${ph.number}`).join(' | ')
    : '';
  const emailsExtra = Array.isArray(p.emails)
    ? p.emails.filter((em) => em?.email).map((em) => `${em.label || 'Email'}: ${em.email}`).join(' | ')
    : '';
  const deliveryDaysStr = Array.isArray(p.delivery_days) ? p.delivery_days.join(', ') : '';
  batch.raw.push({
    range: `Proveedores!R${row}:AB${row}`,
    values: [[
      cleanStr(p.landline_phone),
      phonesExtra,
      emailsExtra,
      cleanStr(p.legal_name),
      cleanStr(p.tax_id),
      cleanStr(p.customer_code),
      deliveryDaysStr,
      toNum(p.lead_time_days, 1),
      cleanStr(p.payment_method),
      toNum(p.payment_terms_days, 0),
      cleanStr(p.notes),
    ]],
  });

  // Propagar renombrado del proveedor hacia Insumos!N
  if (prevName && name && prevName.toLowerCase() !== name.toLowerCase()) {
    for (const [insRow, currentProv] of index.insumoProviderByRow.entries()) {
      if (currentProv.toLowerCase() === prevName.toLowerCase()) {
        batch.raw.push({ range: `Insumos!N${insRow}:N${insRow}`, values: [[name]] });
        index.insumoProviderByRow.set(insRow, name);
      }
    }
  }

  // Asegurar columna comparativa dinámica del proveedor en Insumos (alta o renombrado)
  if (name) {
    ensureProviderColumn(index, batch, name, prevName);
  }
}

async function syncIngredientEvent(
  // deno-lint-ignore no-explicit-any
  supabase: any,
  index: SheetIndex,
  batch: BatchCollector,
  formulas: ReturnType<typeof makeFormulas>,
  entityId: string,
  operation: string,
  ts: string
) {
  const existingRow = index.insumosById.get(entityId);

  const clearInsumoRow = (r: number) => {
    // Borrado visual limpio: vaciar A:J, M:W, columnas dinámicas X:AQ y MRP/Ubicación AR:AT preservando fórmulas K:L
    batch.raw.push({ range: `Insumos!A${r}:J${r}`, values: [["", "", "", "", "", "", "", "", "", ""]] });
    batch.raw.push({ range: `Insumos!M${r}:W${r}`, values: [["", "", "", "", "", "", "", "", "", "", ""]] });
    batch.raw.push({
      range: `Insumos!X${r}:AQ${r}`,
      values: [Array(DYNAMIC_PROVIDER_END_COL - DYNAMIC_PROVIDER_START_COL + 1).fill("")],
    });
    batch.raw.push({ range: `Insumos!AR${r}:AT${r}`, values: [["", "", ""]] });
    index.insumosById.delete(entityId);
    index.insumoProviderByRow.delete(r);
    index.freeInsumoRows.push(r);
  };

  if (operation === "DELETE") {
    if (existingRow) clearInsumoRow(existingRow);
    return;
  }

  const { data: ing, error } = await supabase
    .from("ingredients")
    .select(`*, categories:category_id(name), subcategories:subcategory_id(name), providers:provider_id(name)`)
    .eq("id", entityId)
    .maybeSingle();

  if (error) throw error;
  if (!ing) {
    if (existingRow) clearInsumoRow(existingRow);
    return;
  }

  const isNew = !existingRow;
  const row = existingRow || index.freeInsumoRows.shift() || index.nextInsumoRow++;
  index.insumosById.set(entityId, row);

  const name = cleanStr(ing.name);
  const categoryName = cleanStr(ing.categories?.name);
  const subcategoryName = cleanStr(ing.subcategories?.name);
  const provObj = Array.isArray(ing.providers) ? ing.providers[0] : ing.providers;
  const providerName = cleanStr(provObj?.name || (ing.provider !== "null" ? ing.provider : ""));
  const sheetUnit = ing.calculation_type === "unidad" ? "Unidad" : "Gr";
  const netCost = toNum(ing.net_cost_per_unit ?? ing.cost_per_unit, 0);
  const purchaseFormat = toNum(ing.purchase_format, 0);
  const purchasePrice = toNum(ing.purchase_price, 0);
  const wasteDecimal = toNum(ing.waste_percentage, 0) / 100;
  const stock = toNum(ing.stock, 0);
  const minStock = toNum(ing.min_stock, 0);
  const maxStock = toNum(ing.max_stock, 0);
  const lastUpdated = toISODate(ing.last_updated || ing.created_at);

  batch.raw.push({ range: `Insumos!A${row}:C${row}`, values: [[name, categoryName, subcategoryName]] });

  if (isNew) {
    batch.raw.push({ range: `Insumos!D${row}:D${row}`, values: [["Sin asignar"]] });
    batch.userEntered.push({
      range: `Insumos!K${row}:L${row}`,
      values: [[formulas.insumoK(row), formulas.insumoL(row)]],
    });
  }

  if (providerName) {
    const providerCol = ensureProviderColumn(index, batch, providerName);
    if (providerCol && netCost > 0) {
      batch.userEntered.push({
        range: `Insumos!${providerCol}${row}:${providerCol}${row}`,
        values: [[netCost]],
      });
    }
  }

  batch.raw.push({ range: `Insumos!M${row}:N${row}`, values: [[sheetUnit, providerName]] });
  index.insumoProviderByRow.set(row, providerName);

  batch.userEntered.push({
    range: `Insumos!O${row}:T${row}`,
    values: [[lastUpdated, netCost, purchaseFormat, purchasePrice, wasteDecimal, stock]],
  });
  batch.raw.push({
    range: `Insumos!U${row}:W${row}`,
    values: [[ing.id, `ACTIVO | ${ts}`, formatAllergensES(ing.allergens)]],
  });
  batch.userEntered.push({
    range: `Insumos!AR${row}:AS${row}`,
    values: [[minStock, maxStock]],
  });
  // Ubicación en almacén en columna AT (sin tocar A:V protegidas, W=Alérgenos ni X:AQ proveedores dinámicos)
  batch.raw.push({
    range: `Insumos!AT${row}:AT${row}`,
    values: [[cleanStr(ing.storage_location)]],
  });
}

async function syncFinancialControlSheet(
  // deno-lint-ignore no-explicit-any
  supabase: any,
  batch: BatchCollector,
  ts: string
) {
  const [fsRes, bizRes, histRes] = await Promise.all([
    supabase.from("financial_settings").select("*").eq("id", 1).maybeSingle(),
    supabase.from("app_settings").select("value").eq("key", "business_config").maybeSingle(),
    supabase
      .from("financial_model_history")
      .select("changed_at, change_summary, previous_values, new_values, note")
      .order("changed_at", { ascending: false })
      .limit(20),
  ]);

  if (fsRes.error) throw fsRes.error;
  const fs = fsRes.data;
  if (!fs) return;

  const biz = bizRes.data?.value || {};
  const terrace = toNum(biz.seating_terrace, 12);
  const interior = toNum(biz.seating_interior, 20);
  const totalSeats = terrace + interior;

  const fixedCosts = toNum(fs.monthly_fixed_costs, 3461.7);
  const ownerSalary = toNum(fs.owner_target_net_salary, 1200);
  const irpfPct = toNum(fs.irpf_provision_pct, 20);
  const opDays = Math.max(1, Math.round(toNum(fs.operational_days_month, 22)));
  const avgTicket = Math.max(0.01, toNum(fs.target_avg_ticket, 22.88));
  const foodCostPct = toNum(fs.target_food_cost_pct, 28.65);
  const extraPackPct = toNum(fs.extra_packaging_pct, 0);
  const cardFeePct = toNum(fs.card_fee_pct, 1);
  const deliveryCommPct = toNum(fs.delivery_commission_pct, 30);
  const deliveryMixPct = toNum(fs.target_delivery_mix_pct, 0);

  const effectiveDeliveryFeePct = (deliveryMixPct / 100) * deliveryCommPct;
  const contribMarginPct = Math.max(5, 100 - foodCostPct - extraPackPct - cardFeePct - effectiveDeliveryFeePct);
  const cmRatio = contribMarginPct / 100;

  const opMonthlyEq = fixedCosts / cmRatio;
  const opDailyEq = opMonthlyEq / opDays;
  const opDailyMenus = opDailyEq / avgTicket;

  // Para que tras IRPF queden ownerSalary netos o cubriendo Gastos Fijos + Sueldo Objetivo (según fórmula directa solicitada)
  const vitalMonthlyEq = (fixedCosts + ownerSalary) / cmRatio;
  const vitalDailyEq = vitalMonthlyEq / opDays;
  const vitalDailyMenus = vitalDailyEq / avgTicket;

  const opOccPct = totalSeats > 0 ? (opDailyMenus / totalSeats) * 100 : 0;
  const vitalOccPct = totalSeats > 0 ? (vitalDailyMenus / totalSeats) * 100 : 0;

  // Cabecera principal + Bloque A (A3:B16)
  batch.raw.push({
    range: "Control_Financiero!A1:F1",
    values: [[
      "CONTROL FINANCIERO — BaChan Bento Box (Local c/ De Perú)",
      "",
      "",
      "Última sincronización:",
      ts,
      "",
    ]],
  });

  batch.raw.push({
    range: "Control_Financiero!A3:B16",
    values: [
      ["PARÁMETROS ACTIVOS DEL MODELO", "VALOR"],
      ["Modelo Operativo Activo", cleanStr(fs.active_model || "M1")],
      ["Escenario de Demanda", cleanStr(fs.active_scenario || "neutral").toUpperCase()],
      ["Gastos Fijos Mensuales (€/mes)", `${fixedCosts.toFixed(2).replace(".", ",")} €`],
      ["Sueldo Objetivo Ako (€/mes)", `${ownerSalary.toFixed(2).replace(".", ",")} €`],
      ["Provisión IRPF (%)", `${irpfPct.toFixed(2).replace(".", ",")}%`],
      ["Días Operativos / Mes", String(opDays)],
      ["Aforo Total (Terraza + Interior)", `${totalSeats} plazas (${terrace} + ${interior})`],
      ["Ticket Medio Objetivo (€)", `${avgTicket.toFixed(2).replace(".", ",")} €`],
      ["Food Cost Objetivo (%)", `${foodCostPct.toFixed(2).replace(".", ",")}%`],
      ["Packaging Extra (%)", `${extraPackPct.toFixed(2).replace(".", ",")}%`],
      ["Comisión TPV / Tarjeta (%)", `${cardFeePct.toFixed(2).replace(".", ",")}%`],
      ["Comisión Delivery (%) · Mix (%)", `${deliveryCommPct.toFixed(1).replace(".", ",")}% · Mix ${deliveryMixPct.toFixed(1).replace(".", ",")}%`],
      ["Margen de Contribución Teórico (%)", `${contribMarginPct.toFixed(2).replace(".", ",")}%`],
    ],
  });

  // Bloque B: Umbrales de Equilibrio Calculados (D3:F8)
  batch.raw.push({
    range: "Control_Financiero!D3:F8",
    values: [
      ["UMBRALES DE EQUILIBRIO CALCULADOS", "OPERATIVO (0 €)", `VITAL (+${ownerSalary.toFixed(0)} € Ako)`],
      [
        "Facturación Mensual Necesaria (€)",
        `${opMonthlyEq.toFixed(2).replace(".", ",")} €`,
        `${vitalMonthlyEq.toFixed(2).replace(".", ",")} €`,
      ],
      [
        `Facturación Diaria (${opDays} días/mes)`,
        `${opDailyEq.toFixed(2).replace(".", ",")} €`,
        `${vitalDailyEq.toFixed(2).replace(".", ",")} €`,
      ],
      [
        `Menús / Tickets Diarios (${avgTicket.toFixed(2).replace(".", ",")} €)`,
        `${opDailyMenus.toFixed(1).replace(".", ",")} uds/día`,
        `${vitalDailyMenus.toFixed(1).replace(".", ",")} uds/día`,
      ],
      [
        `Ocupación Diaria sobre Aforo (${totalSeats} pl.)`,
        `${opOccPct.toFixed(1).replace(".", ",")}%`,
        `${vitalOccPct.toFixed(1).replace(".", ",")}%`,
      ],
      ["", "", ""],
    ],
  });

  // Bloque C: Últimos 20 Cambios Registrados en el Modelo (A18:E39)
  const historyRows: string[][] = [];
  for (const h of histRes.data || []) {
    const dt = h.changed_at
      ? new Date(h.changed_at).toLocaleString("es-ES", { timeZone: "Europe/Madrid" })
      : "";
    historyRows.push([
      dt,
      cleanStr(h.change_summary),
      h.previous_values ? JSON.stringify(h.previous_values) : "",
      h.new_values ? JSON.stringify(h.new_values) : "",
      cleanStr(h.note),
    ]);
  }
  while (historyRows.length < 20) {
    historyRows.push(["", "", "", "", ""]);
  }

  batch.raw.push({
    range: "Control_Financiero!A18:E39",
    values: [
      ["HISTORIAL DE CAMBIOS DEL MODELO FINANCIERO (ÚLTIMOS 20)", "", "", "", ""],
      ["Fecha / Hora", "Conceptos Modificados", "Valor Anterior", "Valor Nuevo", "Nota"],
      ...historyRows,
    ],
  });
}

async function syncSupplierInvoicesSheet(
  // deno-lint-ignore no-explicit-any
  supabase: any,
  batch: BatchCollector
) {
  const { data: invoices, error } = await supabase
    .from("supplier_invoices")
    .select("*")
    .order("issue_date", { ascending: false })
    .limit(500);

  if (error) throw error;

  const invIds = (invoices || []).map((i: { id: string }) => i.id);
  const itemsByInv = new Map<string, string[]>();
  if (invIds.length > 0) {
    const { data: invItems } = await supabase
      .from("supplier_invoice_items")
      .select("invoice_id, description, quantity, classification")
      .in("invoice_id", invIds);
    for (const it of invItems || []) {
      const tag = it.classification === "general_expense" ? "Gasto" : "Insumo";
      const label = `${it.quantity}× ${it.description} [${tag}]`;
      const arr = itemsByInv.get(it.invoice_id) || [];
      arr.push(label);
      itemsByInv.set(it.invoice_id, arr);
    }
  }

  batch.raw.push({
    range: "Facturas!A1:N1",
    values: [[
      "ID",
      "Fecha Emisión",
      "Nº Factura",
      "Tipo",
      "Proveedor",
      "CIF / NIF",
      "Base Imponible (€)",
      "IVA (%)",
      "Cuota IVA (€)",
      "Total (€)",
      "Forma Pago",
      "Estado",
      "Resumen Líneas",
      "PDF URL",
    ]],
  });

  const rows = (invoices || []).map((inv: Record<string, unknown>) => [
    String(inv.id || ""),
    String(inv.issue_date || ""),
    String(inv.invoice_number || ""),
    String(inv.document_type || ""),
    String(inv.supplier_name || ""),
    String(inv.supplier_tax_id || ""),
    Number(inv.base_amount || 0),
    Number(inv.vat_rate || 0),
    Number(inv.vat_amount || 0),
    Number(inv.total_amount || 0),
    String(inv.payment_method || ""),
    String(inv.status || ""),
    (itemsByInv.get(String(inv.id || "")) || []).join(" | "),
    String(inv.attachment_url || ""),
  ]);

  if (rows.length > 0) {
    batch.raw.push({
      range: `Facturas!A2:N${rows.length + 1}`,
      values: rows,
    });
  }
}

async function syncCashSessionsSheet(
  // deno-lint-ignore no-explicit-any
  supabase: any,
  batch: BatchCollector
) {
  const { data: sessions, error } = await supabase
    .from("cash_register_sessions")
    .select("*")
    .eq("status", "closed")
    .order("closed_at", { ascending: false })
    .limit(400);

  if (error) throw error;

  const fmtDt = (iso: string | null) =>
    iso ? new Date(iso).toLocaleString("es-ES", { timeZone: "Europe/Madrid" }) : "";

  batch.raw.push({
    range: "Arqueos_Caja!A1:P1",
    values: [[
      "Fecha Apertura",
      "Fecha Cierre",
      "Fondo Inicial (€)",
      "Ventas Efectivo (€)",
      "Ventas Bizum (€)",
      "Ventas Tarjeta (€)",
      "Entradas/Salidas (€)",
      "Efectivo Esperado (€)",
      "Efectivo Contado (€)",
      "Descuadre (€)",
      "Total Facturado (€)",
      "Nº Tickets",
      "Notas",
      "supabase_id",
      "Abierta por",
      "Cerrada por",
    ]],
  });

  const rows = (sessions || []).map((s: Record<string, unknown>) => {
    const netMovements = toNum(s.cash_in, 0) - toNum(s.cash_out, 0);
    return [
      fmtDt(s.opened_at as string | null),
      fmtDt(s.closed_at as string | null),
      toNum(s.opening_float, 0),
      toNum(s.cash_sales, 0),
      toNum(s.bizum_sales, 0),
      toNum(s.card_sales, 0),
      netMovements,
      toNum(s.expected_cash, 0),
      toNum(s.counted_cash, 0),
      toNum(s.discrepancy, 0),
      toNum(s.total_sales, 0),
      Math.round(toNum(s.tickets_count, 0)),
      cleanStr(s.notes),
      cleanStr(s.id),
      cleanStr(s.opened_by_name),
      cleanStr(s.closed_by_name),
    ];
  });

  if (rows.length > 0) {
    batch.userEntered.push({
      range: `Arqueos_Caja!A2:P${rows.length + 1}`,
      values: rows,
    });
  }
}

async function syncVentasSheet(
  // deno-lint-ignore no-explicit-any
  supabase: any,
  batch: BatchCollector
) {
  const { data: orders, error } = await supabase
    .from("orders")
    .select(
      "id, ticket_number, invoice_series, invoice_type, sold_at, created_at, customer_name, customer_fiscal_name, customer_tax_id, channel, table_id, payment_method, tax_breakdown, tax_amount, discount_amount, total, status, verifactu_hash, staff_name"
    )
    .in("status", ["completed", "cancelled"])
    .not("ticket_number", "is", null)
    .order("sold_at", { ascending: false, nullsFirst: false })
    .limit(500);

  if (error) throw error;

  const fmtDt = (iso: string | null) =>
    iso ? new Date(iso).toLocaleString("es-ES", { timeZone: "Europe/Madrid" }) : "";

  batch.raw.push({
    range: "Ventas!A1:P1",
    values: [[
      "Fecha / Hora",
      "Serie Fiscal",
      "Nº Documento",
      "Tipo",
      "Cliente / Razón Social",
      "NIF / CIF Cliente",
      "Canal / Mesa",
      "Método Pago",
      "Base IVA 10% (€)",
      "Cuota IVA 10% (€)",
      "Base IVA 21% (€)",
      "Cuota IVA 21% (€)",
      "Total (€)",
      "Estado",
      "Huella Veri*Factu",
      "Operario",
    ]],
  });

  const rows = (orders || []).map((o: Record<string, unknown>) => {
    const tb = Array.isArray(o.tax_breakdown) ? (o.tax_breakdown as Array<Record<string, unknown>>) : [];
    let base10 = 0;
    let quota10 = 0;
    let base21 = 0;
    let quota21 = 0;
    if (tb.length > 0) {
      for (const b of tb) {
        const rate = Math.round(toNum(b.rate, 10));
        if (rate === 21) {
          base21 += toNum(b.base, 0);
          quota21 += toNum(b.quota, 0);
        } else {
          base10 += toNum(b.base, 0);
          quota10 += toNum(b.quota, 0);
        }
      }
    } else {
      const tot = toNum(o.total, 0);
      const q = toNum(o.tax_amount, 0);
      base10 = Math.max(0, Math.round((tot - q) * 100) / 100);
      quota10 = q;
    }

    const docNum = cleanStr(o.ticket_number);
    const series = cleanStr(o.invoice_series) || (docNum.startsWith("FC-") ? "FC" : docNum.startsWith("FR-") ? "FR" : "FS");
    const invType = o.invoice_type === "full" ? "Completa" : o.invoice_type === "rectificative" ? "Rectificativa" : "Simplificada";
    const hashPrefix = cleanStr(o.verifactu_hash).slice(0, 16);

    return [
      fmtDt((o.sold_at || o.created_at) as string | null),
      series,
      docNum,
      invType,
      cleanStr(o.customer_fiscal_name || o.customer_name || "Mostrador"),
      cleanStr(o.customer_tax_id),
      cleanStr(o.table_id || o.channel || "Local"),
      cleanStr(o.payment_method || "cash"),
      Math.round(base10 * 100) / 100,
      Math.round(quota10 * 100) / 100,
      Math.round(base21 * 100) / 100,
      Math.round(quota21 * 100) / 100,
      toNum(o.total, 0),
      o.status === "cancelled" ? "ANULADA / CANJEADA" : "EMITIDA",
      hashPrefix,
      cleanStr(o.staff_name),
    ];
  });

  if (rows.length > 0) {
    batch.userEntered.push({
      range: `Ventas!A2:P${rows.length + 1}`,
      values: rows,
    });
  }
}

async function syncRecipeEvent(
  // deno-lint-ignore no-explicit-any
  supabase: any,
  index: SheetIndex,
  batch: BatchCollector,
  formulas: ReturnType<typeof makeFormulas>,
  entityId: string,
  operation: string,
  ts: string
) {
  const existingLineRows = index.recetaLinesByRecipeId.get(entityId) || [];
  const existingHeaderRow = index.recetaHeadersByRecipeId.get(entityId);
  const existingSubRow = index.subrecetasById.get(entityId);

  const clearLineRow = (r: number) => {
    batch.raw.push({ range: `Recetas!B${r}:E${r}`, values: [["", "", "", ""]] });
    batch.raw.push({ range: `Recetas!G${r}:H${r}`, values: [["", ""]] });
    batch.raw.push({ range: `Recetas!X${r}:Z${r}`, values: [["", "", ""]] });
    index.freeRecetaLineRows.push(r);
  };

  const clearHeaderRow = (r: number) => {
    // Borrado visual limpio de O:W y AA:AE sin usar deleteRow() (no desplaza B:M)
    batch.raw.push({ range: `Recetas!O${r}:W${r}`, values: [["", "", "", "", "", "", "", "", ""]] });
    batch.raw.push({ range: `Recetas!AA${r}:AF${r}`, values: [["", "", "", "", "", ""]] });
    index.recetaHeadersByRecipeId.delete(entityId);
    index.freeRecetaHeaderRows.push(r);
  };

  const clearSubRow = (r: number) => {
    batch.raw.push({ range: `Subrecetas_Ref!A${r}:F${r}`, values: [["", "", "", "", "", ""]] });
    batch.raw.push({ range: `Subrecetas_Ref!H${r}:J${r}`, values: [["", "", ""]] });
    index.subrecetasById.delete(entityId);
    index.freeSubrecetaRows.push(r);
  };

  if (operation === "DELETE") {
    for (const r of existingLineRows) clearLineRow(r);
    index.recetaLinesByRecipeId.delete(entityId);
    if (existingHeaderRow) clearHeaderRow(existingHeaderRow);
    if (existingSubRow) clearSubRow(existingSubRow);
    return;
  }

  const { data: rec, error: recErr } = await supabase
    .from("recipes")
    .select(`*, prep_cat:preparation_categories!preparation_category_Id("Name"), menu_cat:menu_categories!menu_category_id(name)`)
    .eq("id", entityId)
    .maybeSingle();

  if (recErr) throw recErr;
  if (!rec) {
    for (const r of existingLineRows) clearLineRow(r);
    index.recetaLinesByRecipeId.delete(entityId);
    if (existingHeaderRow) clearHeaderRow(existingHeaderRow);
    if (existingSubRow) clearSubRow(existingSubRow);
    return;
  }

  const { data: riRows, error: riErr } = await supabase
    .from("recipe_ingredients")
    .select(`id, quantity, ingredient_id, child_recipe_id, ingredient:ingredients(id, name), child_recipe:recipes!recipe_ingredients_child_recipe_id_fkey(id, name)`)
    .eq("recipe_id", entityId)
    .order("created_at", { ascending: true });

  if (riErr) throw riErr;

  const recipeName = cleanStr(rec.name);
  const categoryName = cleanStr(
    rec.prep_cat?.Name || rec.menu_cat?.name || (rec.recipe_type === "bento" ? "Bentos" : "Elaboraciones")
  );
  const yieldScenario = rec.yield_scenario === "weight" ? "weight" : "units";
  const costPerPortion = toNum(rec.cost_per_portion, 0);
  const salePrice = toNum(rec.sale_price, 0);
  const allergensText = formatAllergensES(rec.allergens);
  const notesText = cleanStr(rec.notes);
  const prepTimeText = formatPrepTimeES(rec.prep_time_minutes);
  const utensilsText = formatUtensilsES(rec.utensils);
  const cookingTypeText = formatCookingTypesES(rec.cooking_type);

  if (rec.recipe_type === "elaboracion") {
    const isNewSub = !existingSubRow;
    const subRow = existingSubRow || index.freeSubrecetaRows.shift() || index.nextSubrecetaRow++;
    index.subrecetasById.set(entityId, subRow);
    const subUnit = yieldScenario === "weight" ? "Gr" : "Unidad";

    batch.raw.push({ range: `Subrecetas_Ref!A${subRow}:D${subRow}`, values: [[rec.id, recipeName, categoryName, yieldScenario]] });
    batch.userEntered.push({ range: `Subrecetas_Ref!E${subRow}:E${subRow}`, values: [[costPerPortion]] });
    batch.raw.push({ range: `Subrecetas_Ref!F${subRow}:F${subRow}`, values: [[subUnit]] });
    if (isNewSub) {
      batch.userEntered.push({ range: `Subrecetas_Ref!G${subRow}:G${subRow}`, values: [[formulas.subrecetaPerGram(subRow)]] });
    }
    const statusLabel =
      rec.recipe_status === "validada"
        ? "Validada"
        : rec.recipe_status === "en_pruebas"
        ? "En pruebas"
        : "Borrador";
    batch.raw.push({ range: `Subrecetas_Ref!H${subRow}:J${subRow}`, values: [[ts, allergensText, statusLabel]] });
  } else if (existingSubRow) {
    // Si una ficha pasó de 'elaboracion' a 'bento', retirarla limpiamente de Subrecetas_Ref
    clearSubRow(existingSubRow);
  }

  const isNewHeader = !existingHeaderRow;
  const hRow = existingHeaderRow || index.freeRecetaHeaderRows.shift() || index.nextRecetaHeaderRow++;
  index.recetaHeadersByRecipeId.set(entityId, hRow);

  batch.raw.push({ range: `Recetas!O${hRow}:P${hRow}`, values: [[recipeName, categoryName]] });
  batch.userEntered.push({ range: `Recetas!Q${hRow}:Q${hRow}`, values: [[salePrice]] });
  if (isNewHeader) {
    batch.raw.push({
      range: `Recetas!R${hRow}:W${hRow}`,
      values: [[allergensText, cleanStr(rec.image_url), notesText, prepTimeText, utensilsText, ""]],
    });
  } else {
    batch.raw.push({ range: `Recetas!R${hRow}:R${hRow}`, values: [[allergensText]] });
    if (cleanStr(rec.image_url)) {
      batch.raw.push({ range: `Recetas!S${hRow}:S${hRow}`, values: [[cleanStr(rec.image_url)]] });
    }
    // Modo seguro en T:V: solo sobrescribe cuando Supabase trae valor (preserva texto manual previo si está vacío)
    if (notesText) {
      batch.raw.push({ range: `Recetas!T${hRow}:T${hRow}`, values: [[notesText]] });
    }
    if (prepTimeText) {
      batch.raw.push({ range: `Recetas!U${hRow}:U${hRow}`, values: [[prepTimeText]] });
    }
    if (utensilsText) {
      batch.raw.push({ range: `Recetas!V${hRow}:V${hRow}`, values: [[utensilsText]] });
    }
  }
  const costRefText = formatRecipeCostRef(rec);
  const sheetSaleCostCell = computeRecipeSheetSaleCostCell(rec);

  const recipeStatusLabel =
    rec.recipe_status === "validada"
      ? "Validada"
      : rec.recipe_status === "en_pruebas"
      ? "En pruebas"
      : "Borrador";

  batch.raw.push({
    range: `Recetas!AA${hRow}:AD${hRow}`,
    values: [[rec.id, costRefText, ts, cookingTypeText]],
  });
  batch.raw.push({
    range: `Recetas!AF${hRow}:AF${hRow}`,
    values: [[recipeStatusLabel]],
  });
  if (typeof sheetSaleCostCell === "number") {
    batch.userEntered.push({
      range: `Recetas!AE${hRow}:AE${hRow}`,
      values: [[sheetSaleCostCell]],
    });
  } else {
    batch.raw.push({
      range: `Recetas!AE${hRow}:AE${hRow}`,
      values: [[""]],
    });
  }

  const baseRations =
    yieldScenario === "weight"
      ? toNum(rec.net_yield, 0) > 0
        ? toNum(rec.net_yield) / 1000
        : 1
      : toNum(rec.portions, 0) > 0
      ? toNum(rec.portions)
      : 1;

  // deno-lint-ignore no-explicit-any
  const activeLines = (riRows || []).filter((ri: any) => cleanStr(ri.ingredient?.name || ri.child_recipe?.name).length > 0);

  const targetRows: number[] = [];
  for (let i = 0; i < activeLines.length; i++) {
    if (i < existingLineRows.length) {
      targetRows.push(existingLineRows[i]);
    } else if (index.freeRecetaLineRows.length > 0) {
      targetRows.push(index.freeRecetaLineRows.shift()!);
    } else {
      targetRows.push(index.nextRecetaLineRow++);
    }
  }

  for (let i = activeLines.length; i < existingLineRows.length; i++) {
    clearLineRow(existingLineRows[i]);
  }

  for (let i = 0; i < activeLines.length; i++) {
    // deno-lint-ignore no-explicit-any
    const ri: any = activeLines[i];
    const r = targetRows[i];
    const isSub = Boolean(ri.child_recipe_id && !ri.ingredient_id);
    const itemName = cleanStr(isSub ? ri.child_recipe?.name : ri.ingredient?.name);
    const lineKey = isSub ? `sub:${ri.child_recipe_id}` : `ing:${ri.ingredient_id}`;
    const qtyPerPortion = toNum(ri.quantity, 0) / baseRations;

    batch.raw.push({ range: `Recetas!B${r}:C${r}`, values: [[recipeName, categoryName]] });
    batch.userEntered.push({ range: `Recetas!D${r}:D${r}`, values: [[baseRations]] });
    batch.raw.push({ range: `Recetas!E${r}:E${r}`, values: [[itemName]] });
    batch.userEntered.push({ range: `Recetas!G${r}:H${r}`, values: [[qtyPerPortion, 0]] });
    batch.raw.push({ range: `Recetas!X${r}:Z${r}`, values: [[rec.id, lineKey, "ACTIVO"]] });

    if (r > 800) {
      batch.userEntered.push({ range: `Recetas!F${r}:F${r}`, values: [[formulas.recetaF(r)]] });
      batch.userEntered.push({
        range: `Recetas!I${r}:M${r}`,
        values: [[
          formulas.recetaI(r),
          formulas.recetaJ(r),
          formulas.recetaK(r),
          formulas.recetaL(r),
          formulas.recetaM(r),
        ]],
      });
    }
  }

  index.recetaLinesByRecipeId.set(entityId, targetRows);
}

// ─── Lectura de Catálogos Externos (Comminport / Tokio Ya / Exclusivas Ramírez) ─

const DEFAULT_EXTERNAL_CATALOGS = [
  {
    id: "comminport",
    providerName: "Comminport",
    label: "Catálogo Cominport 4T 2026 - Base Escandallo",
    spreadsheetId: "1Naaic3HfffUuC0_npQHDKfrUG5BMiCDBe5JhGT3hicA",
    sheetName: "Catálogo Completo",
  },
  {
    id: "tokio_ya",
    providerName: "Tokio Ya",
    label: "Catálogo Tokyo-Ya 2026 - Base Escandallo",
    spreadsheetId: "1TRVB68HLnwADlFxxWJhgBw7Z3r8dCBjmT_4F34kXsNs",
    sheetName: "Catálogo Completo",
  },
  {
    id: "exclusivas_ramirez",
    providerName: "Exclusivas Ramírez",
    label: "Catálogo Exclusivas Ramírez 2026 - Base Escandallo",
    spreadsheetId: "1DeERwdMs2H8XLVyWjREMSGCBP34fQ_tF5p-F-B6QTMQ",
    sheetName: "Catálogo Completo",
  },
];

function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    const next = csvText[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r" && next === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i++;
    } else if (ch === "\n" || ch === "\r") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function parseLocaleDecimal(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  const cleaned = String(raw)
    .replace(/[€$%\s]/g, "")
    .replace(/\.(?=\d{3}(?:[,.]|$))/g, "")
    .replace(",", ".")
    .trim();
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function extractPhotoUrl(raw: unknown): string | null {
  const s = decodeXmlEntities(cleanStr(raw));
  if (!s) return null;

  let candidate = s;
  // Extraer URL de =IMAGE("...") o =HYPERLINK("..."; ...)
  const formulaMatch = s.match(/^=\s*(?:IMAGE|HYPERLINK)\s*\(\s*["']([^"']+)["']/i);
  if (formulaMatch?.[1]) {
    candidate = formulaMatch[1].trim();
  } else {
    const anyUrl = s.match(/https?:\/\/[^\s"';)]+/i);
    if (anyUrl?.[0]) {
      candidate = anyUrl[0].trim();
    }
  }

  if (!/^https?:\/\//i.test(candidate)) return null;

  // Normalizar enlaces de Google Drive a URL directa renderizable por navegador
  if (/drive\.google\.com/i.test(candidate)) {
    const fileMatch = candidate.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
    const idParamMatch = candidate.match(/[?&]id=([a-zA-Z0-9_-]+)/);
    const driveId = fileMatch?.[1] || idParamMatch?.[1] || "";
    if (driveId) {
      return `https://lh3.googleusercontent.com/d/${driveId}`;
    }
  }

  return candidate;
}

function mapExternalCatalogRows(rows: string[][]) {
  if (!Array.isArray(rows) || rows.length <= 1) return [];
  const items = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i] || [];
    const section = cleanStr(r[0]);
    const subgroup = cleanStr(r[1]);
    const supplierSku = cleanStr(r[2]);
    const nameEs = cleanStr(r[3]);
    const nameJp = cleanStr(r[4]);
    const formatRaw = cleanStr(r[5]);
    const photoRaw = cleanStr(r[6]);
    const photo_url = extractPhotoUrl(photoRaw);
    const pdfPage = cleanStr(r[7]);
    const purchasePrice = parseLocaleDecimal(r[8]);
    const unitRaw = cleanStr(r[9]);
    const qtyPerFormat = parseLocaleDecimal(r[10]);
    const wastePct = parseLocaleDecimal(r[11]);
    const netCost = parseLocaleDecimal(r[12]);

    if (!nameEs && !supplierSku) continue;
    items.push({
      rowNumber: i + 1,
      section,
      subgroup,
      supplierSku,
      nameEs,
      nameJp,
      formatRaw,
      photoRaw,
      photo_url,
      pdfPage,
      purchasePrice,
      unitRaw,
      qtyPerFormat,
      wastePct,
      netCost,
    });
  }
  return items;
}

function looksLikeHtmlResponse(contentType: string, text: string): boolean {
  const ct = contentType.toLowerCase();
  return ct.includes("text/html") || /^\s*<!doctype html/i.test(text) || /^\s*<html/i.test(text);
}

async function tryFetchCsvUrl(url: string): Promise<{ ok: boolean; rows: string[][]; status: number; isHtml: boolean }> {
  const res = await fetch(url, { redirect: "follow" });
  const ct = res.headers.get("content-type") || "";
  const text = await res.text();
  const isHtml = looksLikeHtmlResponse(ct, text);
  if (res.ok && !isHtml && text.trim().length > 0) {
    return { ok: true, rows: parseCsvRows(text), status: res.status, isHtml: false };
  }
  return { ok: false, rows: [], status: res.status, isHtml };
}

function looksLikeCatalogHeader(headerRow: string[] | undefined): boolean {
  if (!Array.isArray(headerRow) || headerRow.length < 4) return false;
  const joined = headerRow.map((c) => cleanStr(c).toLowerCase()).join(" | ");
  return joined.includes("código") || joined.includes("codigo") || joined.includes("nombre") || joined.includes("sección") || joined.includes("seccion");
}

async function extractColumnGFormulasFromXlsx(spreadsheetId: string): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  try {
    const xlsxUrl = `https://docs.google.com/spreadsheets/d/${spreadsheetId}/export?format=xlsx`;
    const res = await fetch(xlsxUrl, { redirect: "follow" });
    if (!res.ok) return out;
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    if (ct.includes("text/html")) return out;

    const buf = await res.arrayBuffer();
    const zip = await JSZip.loadAsync(buf);
    const sheetFile = zip.file("xl/worksheets/sheet1.xml");
    if (!sheetFile) return out;

    const xml = await sheetFile.async("string");
    // Capturar celdas G2, G3, ... con fórmula <f>...</f>
    const cellRegex = /<c\b[^>]*\br="G(\d+)"[^>]*>([\s\S]*?)<\/c>/g;
    let m: RegExpExecArray | null;
    while ((m = cellRegex.exec(xml)) !== null) {
      const rowNum = Number(m[1]);
      const inner = m[2] || "";
      const fMatch = inner.match(/<f[^>]*>([\s\S]*?)<\/f>/);
      if (fMatch?.[1]) {
        const rawFormula = decodeXmlEntities(fMatch[1].trim());
        if (rawFormula) {
          out.set(rowNum, rawFormula.startsWith("=") ? rawFormula : `=${rawFormula}`);
        }
      }
    }
  } catch (err) {
    console.warn("[sheets-sync] No se pudieron extraer fórmulas XLSX de col G:", (err as Error)?.message);
  }
  return out;
}

async function fetchExternalSpreadsheetRows(spreadsheetId: string, sheetName: string) {
  const errors: string[] = [];

  // Tier 1: Google Service Account API v4 (si está configurado en secrets)
  if (GOOGLE_SERVICE_ACCOUNT_JSON) {
    try {
      const token = await getGoogleAccessToken();
      const targetSheet = sheetName || "Catálogo Completo";
      const rangeEnc = encodeURIComponent(`'${targetSheet}'!A1:M2500`);
      const colGEnc = encodeURIComponent(`'${targetSheet}'!G1:G2500`);
      const [resVal, resFormula] = await Promise.all([
        fetch(
          `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${rangeEnc}?valueRenderOption=FORMATTED_VALUE`,
          { headers: { Authorization: `Bearer ${token}` } }
        ),
        fetch(
          `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${colGEnc}?valueRenderOption=FORMULA`,
          { headers: { Authorization: `Bearer ${token}` } }
        ),
      ]);
      if (resVal.ok) {
        const json = await resVal.json();
        const rows = ((json.values || []) as string[][]).map((r) => [...r]);
        if (resFormula.ok) {
          const fJson = await resFormula.json();
          const fRows = (fJson.values || []) as string[][];
          for (let i = 0; i < rows.length; i++) {
            const fCell = cleanStr(fRows[i]?.[0]);
            if (fCell && !cleanStr(rows[i]?.[6])) {
              while (rows[i].length < 7) rows[i].push("");
              rows[i][6] = fCell;
            }
          }
        }
        if (rows.length > 1) {
          return {
            ok: true,
            source: "service_account",
            spreadsheetName: "",
            sheetName,
            rows,
          };
        }
      }
      errors.push(`Sheets API v4 HTTP ${resVal.status}`);
    } catch (err) {
      errors.push(`Sheets API v4: ${(err as Error)?.message || String(err)}`);
    }
  }

  // Tier 2: Exportación directa CSV de Google Sheets (/export?format=csv) + fórmulas col G desde XLSX
  let bestPublicRows: string[][] = [];
  let bestPublicSource = "public_csv";
  let sawHtmlRestriction = false;

  try {
    const exportUrl = `https://docs.google.com/spreadsheets/d/${spreadsheetId}/export?format=csv`;
    const [expRes, colGFormulas] = await Promise.all([
      tryFetchCsvUrl(exportUrl),
      extractColumnGFormulasFromXlsx(spreadsheetId),
    ]);
    if (expRes.ok && expRes.rows.length > 1) {
      bestPublicRows = expRes.rows;
      bestPublicSource = "public_csv_export";
      if (colGFormulas.size > 0) {
        for (const [rowNum, formulaVal] of colGFormulas.entries()) {
          const idx = rowNum - 1;
          if (bestPublicRows[idx] && !cleanStr(bestPublicRows[idx][6])) {
            while (bestPublicRows[idx].length < 7) bestPublicRows[idx].push("");
            bestPublicRows[idx][6] = formulaVal;
          }
        }
      }
    } else if (expRes.isHtml || expRes.status === 401 || expRes.status === 403) {
      sawHtmlRestriction = true;
    } else {
      errors.push(`CSV export HTTP ${expRes.status}`);
    }
  } catch (err) {
    errors.push(`CSV export: ${(err as Error)?.message || String(err)}`);
  }

  // Consultar GViz solo si /export no devolvió cabecera de catálogo o devolvió muy pocas filas
  if (bestPublicRows.length <= 2 || !looksLikeCatalogHeader(bestPublicRows[0])) {
    try {
      const gvizUrl = `https://docs.google.com/spreadsheets/d/${spreadsheetId}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(sheetName || "Catálogo Completo")}`;
      const gvizRes = await tryFetchCsvUrl(gvizUrl);
      if (gvizRes.ok && gvizRes.rows.length > bestPublicRows.length) {
        bestPublicRows = gvizRes.rows;
        bestPublicSource = "public_csv_gviz";
      } else if (gvizRes.isHtml || gvizRes.status === 401 || gvizRes.status === 403) {
        sawHtmlRestriction = true;
      }
    } catch (err) {
      errors.push(`GViz CSV: ${(err as Error)?.message || String(err)}`);
    }
  }

  if (bestPublicRows.length > 1) {
    return {
      ok: true,
      source: bestPublicSource,
      spreadsheetName: "",
      sheetName,
      rows: bestPublicRows,
    };
  }

  // Tier 3 (fallback silencioso): Apps Script bridge solo si la hoja es privada y está configurado
  if (APPS_SCRIPT_WEBHOOK_URL) {
    try {
      const res = await fetch(APPS_SCRIPT_WEBHOOK_URL, {
        method: "POST",
        redirect: "follow",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          secret: APPS_SCRIPT_SECRET,
          action: "readExternalSheet",
          spreadsheetId,
          sheetName,
        }),
      });
      const text = await res.text();
      if (res.ok) {
        const parsed = JSON.parse(text);
        if (parsed?.ok && Array.isArray(parsed.rows) && parsed.rows.length > 1) {
          return {
            ok: true,
            source: "apps_script",
            spreadsheetName: parsed.spreadsheetName || "",
            sheetName: parsed.sheetName || sheetName,
            rows: parsed.rows as string[][],
          };
        }
      }
    } catch {
      // Fallback silencioso
    }
  }

  if (sawHtmlRestriction) {
    errors.push("La hoja tiene acceso restringido en Google Drive (requiere permiso de lectura por enlace).");
  }

  return {
    ok: false,
    needsAccess: true,
    errors,
  };
}

// ─── Handler Principal HTTP ──────────────────────────────────────────────────

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { status: 200, headers: corsHeaders });
  }

  let body: {
    mode?: string;
    action?: string;
    limit?: number;
    catalogId?: string;
    spreadsheetId?: string;
    sheetName?: string;
    photoUrl?: string;
    sku?: string;
  } = {};
  try {
    body = await req.json();
  } catch {
    body = { mode: "drain" };
  }

  const effectiveAction = body.action || body.mode || "drain";
  const syncSecretHeader = req.headers.get("x-sync-secret") || "";
  const authHeader = req.headers.get("authorization") || "";
  const apiKeyHeader = req.headers.get("apikey") || "";
  const bachanKeyHeader = req.headers.get("x-bachan-key") || "";
  const isSecretAuthorized =
    (SHEETS_SYNC_SECRET && syncSecretHeader === SHEETS_SYNC_SECRET) ||
    (SUPABASE_SERVICE_ROLE_KEY && authHeader === `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`);

  // Proxy seguro para descargar foto remota y subirla al bucket público 'images/ingredients'
  if (effectiveAction === "upload_external_photo") {
    const hasClientAuth = Boolean(
      isSecretAuthorized || authHeader.startsWith("Bearer ") || apiKeyHeader || bachanKeyHeader
    );
    if (!hasClientAuth) {
      return new Response(JSON.stringify({ ok: false, error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const normalizedPhotoUrl = extractPhotoUrl(body.photoUrl);
    if (!normalizedPhotoUrl) {
      return new Response(
        JSON.stringify({ ok: false, error: "URL de foto inválida" }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    try {
      const imgRes = await fetch(normalizedPhotoUrl, { redirect: "follow" });
      if (!imgRes.ok) {
        return new Response(
          JSON.stringify({ ok: false, fallbackUrl: normalizedPhotoUrl, error: `HTTP ${imgRes.status}` }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const contentType = (imgRes.headers.get("content-type") || "image/jpeg").split(";")[0].trim().toLowerCase();
      if (!contentType.startsWith("image/")) {
        return new Response(
          JSON.stringify({ ok: false, fallbackUrl: normalizedPhotoUrl, error: "El recurso remoto no es una imagen" }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const bytes = new Uint8Array(await imgRes.arrayBuffer());
      if (bytes.byteLength === 0 || bytes.byteLength > 5 * 1024 * 1024) {
        return new Response(
          JSON.stringify({ ok: false, fallbackUrl: normalizedPhotoUrl, error: "Tamaño de imagen no válido" }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const ext = contentType.includes("png")
        ? "png"
        : contentType.includes("webp")
          ? "webp"
          : "jpg";
      const safeSku = String(body.sku || "ext")
        .replace(/[^a-zA-Z0-9_-]/g, "")
        .slice(0, 24) || "ext";
      const filePath = `ingredients/ext-${safeSku}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${ext}`;

      const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
        auth: { persistSession: false },
      });
      const { error: upErr } = await supabase.storage
        .from("images")
        .upload(filePath, bytes, { contentType, upsert: true });

      if (upErr) {
        return new Response(
          JSON.stringify({ ok: false, fallbackUrl: normalizedPhotoUrl, error: upErr.message }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const { data: pubData } = supabase.storage.from("images").getPublicUrl(filePath);
      return new Response(
        JSON.stringify({ ok: true, publicUrl: pubData.publicUrl }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    } catch (err) {
      return new Response(
        JSON.stringify({ ok: false, fallbackUrl: normalizedPhotoUrl, error: (err as Error)?.message || "Error descargando imagen" }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
  }

  // Acción de solo lectura de catálogos externos (solo permite hojas registradas en app_settings)
  if (effectiveAction === "fetch_external_catalog") {
    const hasClientAuth = Boolean(
      isSecretAuthorized || authHeader.startsWith("Bearer ") || apiKeyHeader || bachanKeyHeader
    );
    if (!hasClientAuth) {
      return new Response(JSON.stringify({ ok: false, error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false },
    });

    const { data: settingRow } = await supabase
      .from("app_settings")
      .select("value")
      .eq("key", "external_catalogs_config")
      .maybeSingle();

    const configuredList = Array.isArray(settingRow?.value?.catalogs) && settingRow.value.catalogs.length > 0
      ? settingRow.value.catalogs
      : DEFAULT_EXTERNAL_CATALOGS;

    const targetCatalog =
      configuredList.find((c: { id?: string }) => c.id === body.catalogId) ||
      (body.spreadsheetId
        ? configuredList.find((c: { spreadsheetId?: string }) => c.spreadsheetId === body.spreadsheetId)
        : null) ||
      configuredList[0];

    if (!targetCatalog?.spreadsheetId) {
      return new Response(
        JSON.stringify({ ok: false, error: "Catálogo no configurado en Ajustes (external_catalogs_config)." }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const sheetName = body.sheetName || targetCatalog.sheetName || "Catálogo Completo";
    const fetched = await fetchExternalSpreadsheetRows(targetCatalog.spreadsheetId, sheetName);

    if (!fetched.ok) {
      return new Response(
        JSON.stringify({
          ok: false,
          needsAccess: true,
          catalog: targetCatalog,
          spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${targetCatalog.spreadsheetId}/edit`,
          error:
            "Esta hoja de Google Drive todavía tiene el acceso restringido. Activa «Cualquier persona con el enlace → Lector» en Google Drive y pulsa «Actualizar tarifas», o utiliza «Cargar CSV» como alternativa.",
          diagnostics: fetched.errors,
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const items = mapExternalCatalogRows(fetched.rows || []);
    return new Response(
      JSON.stringify({
        ok: true,
        source: fetched.source,
        catalog: targetCatalog,
        spreadsheetName: fetched.spreadsheetName || targetCatalog.label,
        sheetName: fetched.sheetName || sheetName,
        totalRows: items.length,
        items,
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  if (!isSecretAuthorized) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const mode = effectiveAction;
  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
  });

  try {
    const transport = await resolveTransport();

    if (mode === "ping") {
      const pong = transport.ping ? await transport.ping() : { ok: true };
      return new Response(
        JSON.stringify({ ok: true, mode: "ping", transport: transport.kind, pong }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const formulas = makeFormulas(transport.formulaSep);
    const index = await loadSheetIndex(transport);
    const ts = nowMadridTimestamp();
    const batch: BatchCollector = { raw: [], userEntered: [] };

    if (mode === "allergens_sync") {
      // Sincronización ultrarrápida en 3 bloques contiguos: Insumos!W, Subrecetas_Ref!I y Recetas!R
      const [{ data: ings }, { data: recs }] = await Promise.all([
        supabase.from("ingredients").select("id, allergens"),
        supabase.from("recipes").select("id, allergens"),
      ]);

      const ingMap = new Map<string, string>();
      for (const i of ings || []) ingMap.set(i.id, formatAllergensES(i.allergens));
      const recMap = new Map<string, string>();
      for (const r of recs || []) recMap.set(r.id, formatAllergensES(r.allergens));

      // 1. Insumos!W2:W{maxIns}
      const maxIns = Math.max(2, index.nextInsumoRow - 1);
      const insCol: string[][] = [["Alérgenos"]];
      const insRowToId = new Map<number, string>();
      for (const [id, r] of index.insumosById.entries()) insRowToId.set(r, id);
      for (let r = 3; r <= maxIns; r++) {
        const id = insRowToId.get(r);
        insCol.push([id ? (ingMap.get(id) ?? "") : ""]);
      }
      batch.raw.push({ range: `Insumos!W2:W${maxIns}`, values: insCol });

      // 2. Subrecetas_Ref!I1:I{maxSub}
      const maxSub = Math.max(1, index.nextSubrecetaRow - 1);
      const subCol: string[][] = [["Alérgenos"]];
      const subRowToId = new Map<number, string>();
      for (const [id, r] of index.subrecetasById.entries()) subRowToId.set(r, id);
      for (let r = 2; r <= maxSub; r++) {
        const id = subRowToId.get(r);
        subCol.push([id ? (recMap.get(id) ?? "") : ""]);
      }
      batch.raw.push({ range: `Subrecetas_Ref!I1:I${maxSub}`, values: subCol });

      // 3. Recetas!R5:R{maxHdr}
      const maxHdr = Math.max(5, index.nextRecetaHeaderRow - 1);
      const hdrCol: string[][] = [];
      const hdrRowToId = new Map<number, string>();
      for (const [id, r] of index.recetaHeadersByRecipeId.entries()) hdrRowToId.set(r, id);
      for (let r = 5; r <= maxHdr; r++) {
        const id = hdrRowToId.get(r);
        hdrCol.push([id ? (recMap.get(id) ?? "") : ""]);
      }
      batch.raw.push({ range: `Recetas!R5:R${maxHdr}`, values: hdrCol });

      await transport.batchWrite(batch.raw, []);

      return new Response(
        JSON.stringify({
          ok: true,
          mode: "allergens_sync",
          transport: transport.kind,
          syncedRows: {
            insumos: index.insumosById.size,
            subrecetas: index.subrecetasById.size,
            recetasHeaders: index.recetaHeadersByRecipeId.size,
          },
          timestamp_madrid: ts,
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (mode === "tech_sheet_sync") {
      // Inicializa cabecera Recetas!AD4 ("Tipo de cocción") y sincroniza columna AD + limpia Subrecetas_Ref de bentos
      const { data: recs } = await supabase
        .from("recipes")
        .select("id, recipe_type, cooking_type");

      const recTypeMap = new Map<string, { recipe_type: string; cooking_type: string }>();
      for (const r of recs || []) {
        recTypeMap.set(r.id, { recipe_type: r.recipe_type, cooking_type: formatCookingTypesES(r.cooking_type) });
      }

      const maxHdr = Math.max(5, index.nextRecetaHeaderRow - 1);
      const adCol: string[][] = [["Tipo de cocción"]];
      const hdrRowToId = new Map<number, string>();
      for (const [id, r] of index.recetaHeadersByRecipeId.entries()) hdrRowToId.set(r, id);
      for (let r = 5; r <= maxHdr; r++) {
        const id = hdrRowToId.get(r);
        adCol.push([id ? (recTypeMap.get(id)?.cooking_type ?? "") : ""]);
      }
      batch.raw.push({ range: `Recetas!AD4:AD${maxHdr}`, values: adCol });

      // Retirar de Subrecetas_Ref cualquier registro que ya no sea 'elaboracion'
      let cleanedSub = 0;
      for (const [id, subRow] of index.subrecetasById.entries()) {
        const info = recTypeMap.get(id);
        if (!info || info.recipe_type !== "elaboracion") {
          batch.raw.push({ range: `Subrecetas_Ref!A${subRow}:F${subRow}`, values: [["", "", "", "", "", ""]] });
          batch.raw.push({ range: `Subrecetas_Ref!H${subRow}:I${subRow}`, values: [["", ""]] });
          cleanedSub++;
        }
      }

      await transport.batchWrite(batch.raw, []);

      return new Response(
        JSON.stringify({
          ok: true,
          mode: "tech_sheet_sync",
          transport: transport.kind,
          syncedHeaders: index.recetaHeadersByRecipeId.size,
          cleanedNonElabSubrecetas: cleanedSub,
          timestamp_madrid: ts,
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (mode === "providers_columns_sync") {
      // Reparación retroactiva: crea columnas dinámicas para todos los proveedores en X:AQ,
      // escribe el coste activo de cada insumo en su columna sin borrar otros proveedores,
      // y actualiza la fórmula K3:K1000 para incluir MIN(E:J; X:AQ) y priorizar P>0.
      const [{ data: provs }, { data: ings }] = await Promise.all([
        supabase.from("providers").select("id, name").order("name"),
        supabase
          .from("ingredients")
          .select("id, name, provider, net_cost_per_unit, cost_per_unit, providers:provider_id(name)")
          .order("name"),
      ]);

      const providerColumns: Record<string, string> = {};
      for (const p of provs || []) {
        const pName = cleanStr(p.name);
        if (!pName) continue;
        const col = ensureProviderColumn(index, batch, pName);
        if (col) providerColumns[pName] = col;
      }

      let updatedPriceCells = 0;
      for (const ing of ings || []) {
        const row = index.insumosById.get(ing.id);
        if (!row) continue;
        const provObj = Array.isArray(ing.providers) ? ing.providers[0] : ing.providers;
        const provName = cleanStr(provObj?.name || (ing.provider !== "null" ? ing.provider : ""));
        if (!provName) continue;
        const col = ensureProviderColumn(index, batch, provName);
        if (col) providerColumns[provName] = col;
        const netCost = toNum(ing.net_cost_per_unit ?? ing.cost_per_unit, 0);
        if (col && netCost > 0) {
          batch.userEntered.push({ range: `Insumos!${col}${row}:${col}${row}`, values: [[netCost]] });
          updatedPriceCells++;
        }
      }

      // Actualizar fórmula de K3:K1000 en un único bloque contiguo
      const kFormulas: string[][] = [];
      for (let r = 3; r <= 1000; r++) {
        kFormulas.push([formulas.insumoK(r)]);
      }
      batch.userEntered.push({ range: "Insumos!K3:K1000", values: kFormulas });

      await transport.batchWrite(batch.raw, batch.userEntered);

      return new Response(
        JSON.stringify({
          ok: true,
          mode: "providers_columns_sync",
          transport: transport.kind,
          providerColumns,
          updatedPriceCells,
          updatedFormulaRows: kFormulas.length,
          timestamp_madrid: ts,
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (mode === "serving_cost_sync") {
      // Inicializa cabecera Recetas!AE4 ("Coste Ración Carta (€)") y sincroniza AB (coste_app_ref dual) + AE (numérico)
      const { data: recs } = await supabase
        .from("recipes")
        .select("id, recipe_type, yield_scenario, cost_per_portion, serving_weight_g, net_yield, is_published, sale_price");

      const recMap = new Map<string, Record<string, unknown>>();
      for (const r of recs || []) recMap.set(r.id, r);

      const maxHdr = Math.max(5, index.nextRecetaHeaderRow - 1);
      const abCol: string[][] = [];
      const aeCol: (number | string)[][] = [];
      const hdrRowToId = new Map<number, string>();
      for (const [id, r] of index.recetaHeadersByRecipeId.entries()) hdrRowToId.set(r, id);

      for (let r = 5; r <= maxHdr; r++) {
        const id = hdrRowToId.get(r);
        const rec = id ? recMap.get(id) : undefined;
        abCol.push([rec ? formatRecipeCostRef(rec) : ""]);
        aeCol.push([rec ? computeRecipeSheetSaleCostCell(rec) : ""]);
      }

      batch.raw.push({ range: "Recetas!AE4:AE4", values: [["Coste Ración Carta (€)"]] });
      batch.raw.push({ range: `Recetas!AB5:AB${maxHdr}`, values: abCol });
      batch.userEntered.push({ range: `Recetas!AE5:AE${maxHdr}`, values: aeCol });

      await transport.batchWrite(batch.raw, batch.userEntered);

      return new Response(
        JSON.stringify({
          ok: true,
          mode: "serving_cost_sync",
          transport: transport.kind,
          syncedHeaders: index.recetaHeadersByRecipeId.size,
          timestamp_madrid: ts,
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (mode === "provider_kpis_sync") {
      // Inicializa cabeceras Proveedores!N1:P1 y sincroniza KPIs de todos los proveedores
      const { data: kpis } = await supabase
        .from("v_provider_kpis_summary")
        .select("provider_id, restock_30d_cost, low_stock_count, avg_price_variation_pct");

      const kpiMap = new Map<string, { restock_30d_cost: number; low_stock_count: number; avg_price_variation_pct: number }>();
      for (const k of kpis || []) {
        kpiMap.set(k.provider_id, {
          restock_30d_cost: toNum(k.restock_30d_cost, 0),
          low_stock_count: Math.round(toNum(k.low_stock_count, 0)),
          avg_price_variation_pct: toNum(k.avg_price_variation_pct, 0),
        });
      }

      const maxProv = Math.max(2, index.nextProviderRow - 1);
      const provRowToId = new Map<number, string>();
      for (const [id, r] of index.providersById.entries()) provRowToId.set(r, id);

      const kpiRows: (number | string)[][] = [];
      for (let r = 2; r <= maxProv; r++) {
        const id = provRowToId.get(r);
        const k = id ? kpiMap.get(id) : undefined;
        if (k) {
          kpiRows.push([k.restock_30d_cost, k.low_stock_count, k.avg_price_variation_pct / 100]);
        } else {
          kpiRows.push(["", "", ""]);
        }
      }

      batch.raw.push({
        range: "Proveedores!N1:AB1",
        values: [[
          "Consumo Reposición 30d (€)",
          "Insumos Bajo Mínimo",
          "Variación Precio (%)",
          "Logo URL",
          "Teléfono Fijo",
          "Teléfonos Extra",
          "Correos Adicionales",
          "Razón Social",
          "CIF / NIF",
          "Cód. Cliente",
          "Días Reparto",
          "Plazo Entrega (días)",
          "Forma Pago",
          "Vencimiento (días)",
          "Notas Operativas",
        ]],
      });
      batch.userEntered.push({ range: `Proveedores!N2:P${maxProv}`, values: kpiRows });

      await transport.batchWrite(batch.raw, batch.userEntered);

      return new Response(
        JSON.stringify({
          ok: true,
          mode: "provider_kpis_sync",
          transport: transport.kind,
          syncedProviders: index.providersById.size,
          timestamp_madrid: ts,
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (mode === "stock_minmax_sync") {
      // Empuja las columnas MRP Insumos!AR:AS (Stock Mínimo y Stock Máximo) en un bloque contiguo
      const { data: ings } = await supabase
        .from("ingredients")
        .select("id, min_stock, max_stock");

      const stockMap = new Map<string, [number, number]>();
      for (const i of ings || []) {
        stockMap.set(i.id, [toNum(i.min_stock, 0), toNum(i.max_stock, 0)]);
      }

      let maxIns = 2;
      for (const r of index.insumosById.values()) if (r > maxIns) maxIns = r;
      const rowsByIdx: Array<[number | string, number | string]> = [];
      for (let r = 3; r <= maxIns; r++) rowsByIdx.push(["", ""]);
      for (const [id, r] of index.insumosById.entries()) {
        const pair = stockMap.get(id);
        if (pair) rowsByIdx[r - 3] = pair;
      }

      batch.raw.push({
        range: "Insumos!AR1:AT2",
        values: [
          ["Control MRP", "Control MRP", "Almacén"],
          ["Stock Mínimo", "Stock Máximo", "Ubicación"],
        ],
      });
      if (rowsByIdx.length > 0) {
        batch.userEntered.push({
          range: `Insumos!AR3:AS${maxIns}`,
          values: rowsByIdx,
        });
      }

      await transport.batchWrite(batch.raw, batch.userEntered);

      return new Response(
        JSON.stringify({
          ok: true,
          mode: "stock_minmax_sync",
          transport: transport.kind,
          syncedIngredients: index.insumosById.size,
          timestamp_madrid: ts,
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (mode === "financial_control_sync") {
      await syncFinancialControlSheet(supabase, batch, ts);
      await transport.batchWrite(batch.raw, batch.userEntered);

      return new Response(
        JSON.stringify({
          ok: true,
          mode: "financial_control_sync",
          transport: transport.kind,
          timestamp_madrid: ts,
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (mode === "cash_sessions_sync") {
      await syncCashSessionsSheet(supabase, batch);
      await transport.batchWrite(batch.raw, batch.userEntered);

      return new Response(
        JSON.stringify({
          ok: true,
          mode: "cash_sessions_sync",
          transport: transport.kind,
          timestamp_madrid: ts,
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (mode === "ventas_sync") {
      await syncVentasSheet(supabase, batch);
      await transport.batchWrite(batch.raw, batch.userEntered);

      return new Response(
        JSON.stringify({
          ok: true,
          mode: "ventas_sync",
          transport: transport.kind,
          timestamp_madrid: ts,
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (mode === "full_sync") {
      // Asegurar cabeceras de Alérgenos (Insumos!W2, Subrecetas_Ref!I1), MRP (Insumos!AR1:AS2), Tipo de cocción (Recetas!AD4), Coste Ración Carta (Recetas!AE4) y KPIs Proveedores (Proveedores!N1:P1)
      batch.raw.push({ range: "Insumos!W2:W2", values: [["Alérgenos"]] });
      batch.raw.push({
        range: "Insumos!AR1:AT2",
        values: [
          ["Control MRP", "Control MRP", "Almacén"],
          ["Stock Mínimo", "Stock Máximo", "Ubicación"],
        ],
      });
      batch.raw.push({ range: "Subrecetas_Ref!I1:I1", values: [["Alérgenos"]] });
      batch.raw.push({ range: "Recetas!AD4:AD4", values: [["Tipo de cocción"]] });
      batch.raw.push({ range: "Recetas!AE4:AE4", values: [["Coste Ración Carta (€)"]] });
      batch.raw.push({
        range: "Proveedores!N1:AB1",
        values: [[
          "Consumo Reposición 30d (€)",
          "Insumos Bajo Mínimo",
          "Variación Precio (%)",
          "Logo URL",
          "Teléfono Fijo",
          "Teléfonos Extra",
          "Correos Adicionales",
          "Razón Social",
          "CIF / NIF",
          "Cód. Cliente",
          "Días Reparto",
          "Plazo Entrega (días)",
          "Forma Pago",
          "Vencimiento (días)",
          "Notas Operativas",
        ]],
      });

      const [{ data: provs }, { data: ings }, { data: recs }] = await Promise.all([
        supabase.from("providers").select("id").order("name"),
        supabase.from("ingredients").select("id").order("name"),
        supabase.from("recipes").select("id, recipe_type").order("recipe_type").order("name"),
      ]);

      for (const p of provs || []) {
        await syncProviderEvent(supabase, index, batch, formulas, p.id, "UPSERT", {}, ts);
      }
      for (const i of ings || []) {
        await syncIngredientEvent(supabase, index, batch, formulas, i.id, "UPSERT", ts);
      }
      const orderedRecs = [
        ...(recs || []).filter((r: { recipe_type: string }) => r.recipe_type === "elaboracion"),
        ...(recs || []).filter((r: { recipe_type: string }) => r.recipe_type !== "elaboracion"),
      ];
      for (const r of orderedRecs) {
        await syncRecipeEvent(supabase, index, batch, formulas, r.id, "UPSERT", ts);
      }
      await syncFinancialControlSheet(supabase, batch, ts);
      await syncCashSessionsSheet(supabase, batch);
      await syncVentasSheet(supabase, batch);

      await transport.batchWrite(batch.raw, batch.userEntered);

      return new Response(
        JSON.stringify({
          ok: true,
          mode: "full_sync",
          transport: transport.kind,
          counts: { providers: provs?.length || 0, ingredients: ings?.length || 0, recipes: orderedRecs.length },
          writes: { raw: batch.raw.length, userEntered: batch.userEntered.length },
          timestamp_madrid: ts,
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const { data: jobs, error: claimErr } = await supabase.rpc("claim_sheets_sync_batch", {
      p_limit: body.limit || 25,
    });
    if (claimErr) throw claimErr;

    if (!jobs || jobs.length === 0) {
      return new Response(
        JSON.stringify({ ok: true, mode: "drain", transport: transport.kind, processed: 0 }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const succeededIds: number[] = [];
    // deno-lint-ignore no-explicit-any
    const failedJobs: { job: any; err: string }[] = [];

    for (const job of jobs) {
      try {
        if (job.entity_type === "provider") {
          await syncProviderEvent(supabase, index, batch, formulas, job.entity_id, job.operation, job.payload_meta || {}, ts);
        } else if (job.entity_type === "ingredient") {
          await syncIngredientEvent(supabase, index, batch, formulas, job.entity_id, job.operation, ts);
        } else if (job.entity_type === "recipe") {
          await syncRecipeEvent(supabase, index, batch, formulas, job.entity_id, job.operation, ts);
        } else if (job.entity_type === "financial") {
          await syncFinancialControlSheet(supabase, batch, ts);
        } else if (job.entity_type === "cash_session") {
          await syncCashSessionsSheet(supabase, batch);
        } else if (job.entity_type === "supplier_invoice") {
          await syncSupplierInvoicesSheet(supabase, batch);
        } else if (job.entity_type === "order") {
          await syncVentasSheet(supabase, batch);
        }
        succeededIds.push(job.id);
      } catch (err) {
        failedJobs.push({ job, err: (err as Error).message });
      }
    }

    try {
      await transport.batchWrite(batch.raw, batch.userEntered);
      if (succeededIds.length > 0) {
        await supabase
          .from("sheets_sync_outbox")
          .update({
            status: "done",
            processed_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            last_error: null,
          })
          .in("id", succeededIds);
      }
    } catch (sheetErr) {
      for (const job of jobs) {
        failedJobs.push({ job, err: (sheetErr as Error).message });
      }
      succeededIds.length = 0;
    }

    for (const { job, err } of failedJobs) {
      const nextRetryCount = (job.retry_count || 0) + 1;
      const isDead = nextRetryCount >= 5;
      const backoffMinutes = Math.pow(2, nextRetryCount);
      const nextRetryAt = new Date(Date.now() + backoffMinutes * 60_000).toISOString();

      await supabase
        .from("sheets_sync_outbox")
        .update({
          status: isDead ? "dead_letter" : "retry",
          retry_count: nextRetryCount,
          next_retry_at: nextRetryAt,
          last_error: err.slice(0, 1000),
          updated_at: new Date().toISOString(),
        })
        .eq("id", job.id);
    }

    return new Response(
      JSON.stringify({
        ok: failedJobs.length === 0,
        mode: "drain",
        transport: transport.kind,
        processed: succeededIds.length,
        failed: failedJobs.length,
        writes: { raw: batch.raw.length, userEntered: batch.userEntered.length },
        timestamp_madrid: ts,
      }),
      {
        status: failedJobs.length === 0 ? 200 : 207,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  } catch (err) {
    console.error("[sheets-sync] Error fatal:", err);
    return new Response(
      JSON.stringify({ ok: false, error: (err as Error).message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
