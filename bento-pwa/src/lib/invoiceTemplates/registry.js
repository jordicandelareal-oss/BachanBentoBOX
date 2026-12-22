import { go99Template } from './templates/go99.js';

/**
 * Registro extensible de plantillas deterministas de facturas PDF.
 * Para añadir un nuevo proveedor en el futuro basta crear su archivo
 * en ./templates/<proveedor>.js y añadirlo a este array.
 */
export const INVOICE_TEMPLATES = [go99Template];

/**
 * Detecta si un texto extraído de PDF coincide con alguna plantilla registrada.
 * @param {string} text
 * @returns {object|null}
 */
export function detectInvoiceTemplate(text) {
  if (!text || typeof text !== 'string') return null;
  return INVOICE_TEMPLATES.find((tpl) => {
    try {
      return tpl.matches(text);
    } catch {
      return false;
    }
  }) || null;
}

/**
 * Ejecuta la detección y el parseo determinista de una factura PDF.
 * @param {string} text
 * @returns {object|null}
 */
export function parseInvoiceWithTemplate(text) {
  const tpl = detectInvoiceTemplate(text);
  if (!tpl) return null;
  return tpl.parse(text);
}
