-- v52: Extend public.providers with landline, multi-phone, multi-email, fiscal, logistics and payment fields

ALTER TABLE public.providers
  ADD COLUMN IF NOT EXISTS landline_phone text,
  ADD COLUMN IF NOT EXISTS phones jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS emails jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS tax_id text,
  ADD COLUMN IF NOT EXISTS legal_name text,
  ADD COLUMN IF NOT EXISTS customer_code text,
  ADD COLUMN IF NOT EXISTS delivery_days text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS lead_time_days integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS payment_method text,
  ADD COLUMN IF NOT EXISTS payment_terms_days integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS notes text;

-- Migrate existing email values (including multiple separated by ';' or ',') into emails jsonb
UPDATE public.providers p
SET emails = sub.arr
FROM (
  SELECT
    id,
    jsonb_agg(
      jsonb_build_object(
        'label', CASE WHEN rn = 1 THEN 'Pedidos' ELSE 'General' END,
        'email', trim(addr)
      ) ORDER BY rn
    ) AS arr
  FROM (
    SELECT
      id,
      addr,
      row_number() OVER (PARTITION BY id ORDER BY ord) AS rn
    FROM public.providers,
         LATERAL regexp_split_to_table(COALESCE(email, ''), '[;,]+') WITH ORDINALITY AS t(addr, ord)
    WHERE trim(addr) <> ''
  ) s
  GROUP BY id
) sub
WHERE p.id = sub.id
  AND (p.emails IS NULL OR jsonb_array_length(p.emails) = 0);

-- Keep primary email synchronized with first entry when email contains multiple addresses
UPDATE public.providers
SET email = trim((regexp_split_to_array(email, '[;,]+'))[1])
WHERE email IS NOT NULL
  AND (email LIKE '%;%' OR email LIKE '%,%');
