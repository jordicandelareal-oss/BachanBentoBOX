-- v51: Add logo_url to public.providers + public bucket provider-logos with RLS policies

ALTER TABLE public.providers
ADD COLUMN IF NOT EXISTS logo_url text;

INSERT INTO storage.buckets (id, name, public)
VALUES ('provider-logos', 'provider-logos', true)
ON CONFLICT (id) DO UPDATE SET public = true;

DROP POLICY IF EXISTS "Provider logos select" ON storage.objects;
DROP POLICY IF EXISTS "Provider logos insert" ON storage.objects;
DROP POLICY IF EXISTS "Provider logos update" ON storage.objects;
DROP POLICY IF EXISTS "Provider logos delete" ON storage.objects;

CREATE POLICY "Provider logos select"
  ON storage.objects FOR SELECT
  TO public
  USING (bucket_id = 'provider-logos');

CREATE POLICY "Provider logos insert"
  ON storage.objects FOR INSERT
  TO authenticated, anon
  WITH CHECK (bucket_id = 'provider-logos');

CREATE POLICY "Provider logos update"
  ON storage.objects FOR UPDATE
  TO authenticated, anon
  USING (bucket_id = 'provider-logos')
  WITH CHECK (bucket_id = 'provider-logos');

CREATE POLICY "Provider logos delete"
  ON storage.objects FOR DELETE
  TO authenticated, anon
  USING (bucket_id = 'provider-logos');
