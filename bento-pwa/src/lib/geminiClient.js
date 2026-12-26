import { supabase } from './supabaseClient';

async function invokeNana(payload) {
  const { data, error } = await supabase.functions.invoke('nana-chat', {
    body: payload,
  });

  if (error) {
    let detailedMsg = '';
    try {
      const ctx = error.context;
      if (ctx && typeof ctx.json === 'function') {
        const errJson = await ctx.clone().json();
        if (errJson?.error) detailedMsg = String(errJson.error);
      } else if (ctx && typeof ctx.text === 'function') {
        const errTxt = await ctx.clone().text();
        if (errTxt) detailedMsg = errTxt.slice(0, 300);
      }
    } catch {
      // ignore context parsing error
    }
    const msg = detailedMsg || error.message || 'Error al conectar con Nana IA.';
    throw new Error(msg);
  }
  if (data?.error) {
    throw new Error(data.error);
  }
  return data;
}

/**
 * Nana Chat & Vision (restringido a Admin y Jefe de Cocina en servidor).
 */
export async function processCommand({
  message,
  staffId,
  lang = 'es',
  imageBase64 = null,
  imagesBase64 = null,
}) {
  try {
    const json = await invokeNana({
      mode: 'chat',
      staffId,
      lang,
      prompt: message,
      imageBase64: imageBase64 || null,
      imagesBase64: Array.isArray(imagesBase64) ? imagesBase64 : null,
    });

    return {
      message: json?.message || '',
      pendingActions: Array.isArray(json?.pendingActions) ? json.pendingActions : [],
      model: json?.model || 'gemini-3.5-flash-lite',
    };
  } catch (err) {
    console.error('Error en Nana Chat:', err);
    return {
      message:
        lang === 'ja'
          ? `エラーが発生しました: ${err.message || '接続を確認してください。'}`
          : `No pude completar la consulta: ${err.message || 'revisa la conexión.'}`,
      pendingActions: [],
      error: err.message,
    };
  }
}

/**
 * Nana Scan v2: Extrae ficha bilingüe ES/JA, alérgenos, ubicación y detecta duplicados.
 */
export async function scanProductWithNana({ staffId, lang = 'es', imagesBase64 = [] }) {
  return await invokeNana({
    mode: 'scan_product',
    staffId,
    lang,
    imagesBase64,
  });
}

/**
 * Escáner de Albaranes: Extrae líneas de recepción y las cruza con public.ingredients.
 */
export async function scanDeliveryNoteWithNana({ staffId, lang = 'es', imagesBase64 = [] }) {
  return await invokeNana({
    mode: 'scan_delivery_note',
    staffId,
    lang,
    imagesBase64,
  });
}

/**
 * Ejecuta una acción previamente confirmada por el usuario en la tarjeta de vista previa.
 */
export async function executeNanaAction({ staffId, action }) {
  return await invokeNana({
    mode: 'execute_action',
    staffId,
    action,
  });
}

/**
 * Motor Híbrido Universal de Facturas y Albaranes con Nana IA (PDF o imagen).
 * Si se pasa `storagePath` (p. ej. PDFs escaneados > 2,5 MB), la Edge Function
 * descarga el archivo directamente desde el bucket privado `supplier-invoices`.
 */
export async function parseInvoiceHybridWithNana({
  staffId,
  fileBase64 = null,
  storagePath = null,
  mimeType = 'application/pdf',
}) {
  const payload = {
    mode: 'parse_invoice_hybrid',
    staffId,
    mimeType,
  };
  if (storagePath) {
    payload.storagePath = storagePath;
  } else if (fileBase64) {
    payload.fileBase64 = fileBase64;
  }
  return await invokeNana(payload);
}

/**
 * Traduce nombre y notas de una receta/plato al japonés culinario real.
 */
export async function translateRecipeToJapanese({ staffId, name, notes = '' }) {
  return await invokeNana({
    mode: 'translate_recipe_ja',
    staffId,
    name,
    notes,
  });
}

/**
 * Lee una factura o albarán (imagen o PDF) con Gemini 2.5 Flash para autocompletar el formulario.
 */
export async function scanSupplierInvoiceWithNana({ staffId, fileBase64, mimeType = 'image/jpeg' }) {
  return await invokeNana({
    mode: 'scan_supplier_invoice',
    staffId,
    fileBase64,
    mimeType,
  });
}

/**
 * Archiva automáticamente una factura o albarán en Google Drive ({Raíz}/{Año}/{Proveedor}/{Archivo}).
 * Nunca lanza excepción para no bloquear el guardado contable y de stock en Supabase.
 */
export async function archiveInvoiceToDrive({
  staffId,
  invoiceId,
  storagePath,
  providerName,
  issueDate,
  invoiceNumber = '',
  documentType = 'factura',
}) {
  try {
    const { data, error } = await supabase.functions.invoke('nana-chat', {
      body: {
        action: 'archive_invoice_to_drive',
        staffId,
        invoice_id: invoiceId,
        storage_path: storagePath,
        provider_name: providerName,
        issue_date: issueDate,
        invoice_number: invoiceNumber,
        document_type: documentType,
      },
    });
    if (error) {
      return {
        ok: false,
        warning: error.message || 'No se pudo conectar con el servicio de archivado en Drive.',
      };
    }
    return data || { ok: false, warning: 'Respuesta vacía al archivar en Google Drive.' };
  } catch (err) {
    return {
      ok: false,
      warning: err?.message || 'Error inesperado al archivar en Google Drive.',
    };
  }
}
