-- v50: Allow anon + authenticated upload/update/delete on staff-avatars bucket

INSERT INTO storage.buckets (id, name, public)
VALUES ('staff-avatars', 'staff-avatars', true)
ON CONFLICT (id) DO UPDATE SET public = true;

DROP POLICY IF EXISTS "Public read staff-avatars" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated write staff-avatars" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated update staff-avatars" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated delete staff-avatars" ON storage.objects;
DROP POLICY IF EXISTS "Staff avatars select" ON storage.objects;
DROP POLICY IF EXISTS "Staff avatars insert" ON storage.objects;
DROP POLICY IF EXISTS "Staff avatars update" ON storage.objects;
DROP POLICY IF EXISTS "Staff avatars delete" ON storage.objects;

CREATE POLICY "Staff avatars select"
  ON storage.objects FOR SELECT
  TO public
  USING (bucket_id = 'staff-avatars');

CREATE POLICY "Staff avatars insert"
  ON storage.objects FOR INSERT
  TO authenticated, anon
  WITH CHECK (bucket_id = 'staff-avatars');

CREATE POLICY "Staff avatars update"
  ON storage.objects FOR UPDATE
  TO authenticated, anon
  USING (bucket_id = 'staff-avatars')
  WITH CHECK (bucket_id = 'staff-avatars');

CREATE POLICY "Staff avatars delete"
  ON storage.objects FOR DELETE
  TO authenticated, anon
  USING (bucket_id = 'staff-avatars');
