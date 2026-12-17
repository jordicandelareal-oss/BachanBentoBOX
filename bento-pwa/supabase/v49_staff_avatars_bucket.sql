-- v49: Ensure public bucket staff-avatars exists with public read and authenticated write policies

INSERT INTO storage.buckets (id, name, public)
VALUES ('staff-avatars', 'staff-avatars', true)
ON CONFLICT (id) DO UPDATE SET public = true;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Public read staff-avatars'
  ) THEN
    CREATE POLICY "Public read staff-avatars"
      ON storage.objects FOR SELECT
      USING (bucket_id = 'staff-avatars');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Authenticated write staff-avatars'
  ) THEN
    CREATE POLICY "Authenticated write staff-avatars"
      ON storage.objects FOR INSERT
      TO authenticated
      WITH CHECK (bucket_id = 'staff-avatars');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Authenticated update staff-avatars'
  ) THEN
    CREATE POLICY "Authenticated update staff-avatars"
      ON storage.objects FOR UPDATE
      TO authenticated
      USING (bucket_id = 'staff-avatars');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Authenticated delete staff-avatars'
  ) THEN
    CREATE POLICY "Authenticated delete staff-avatars"
      ON storage.objects FOR DELETE
      TO authenticated
      USING (bucket_id = 'staff-avatars');
  END IF;
END $$;
