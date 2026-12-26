-- =============================================================================
-- v59_supplier_invoices_drive_links.sql
-- Añade columnas opcionales para guardar el enlace y file ID de Google Drive
-- tras el archivado automático de facturas/albaranes.
-- =============================================================================

ALTER TABLE public.supplier_invoices
  ADD COLUMN IF NOT EXISTS drive_file_id text,
  ADD COLUMN IF NOT EXISTS drive_web_view_link text;
