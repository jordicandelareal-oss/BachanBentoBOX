-- v33: Completar políticas RLS del bucket público 'images' en Supabase Storage
-- Añade UPDATE (para upsert seguro) y DELETE (para limpieza de fotos sustituidas o descartadas)
-- manteniendo compatibilidad con dispositivos autenticados y llave de transición.

DROP POLICY IF EXISTS "Permitir actualizar imagenes" ON storage.objects;
CREATE POLICY "Permitir actualizar imagenes"
  ON storage.objects
  FOR UPDATE
  TO public
  USING (bucket_id = 'images')
  WITH CHECK (bucket_id = 'images');

DROP POLICY IF EXISTS "Permitir eliminar imagenes" ON storage.objects;
CREATE POLICY "Permitir eliminar imagenes"
  ON storage.objects
  FOR DELETE
  TO public
  USING (bucket_id = 'images');
