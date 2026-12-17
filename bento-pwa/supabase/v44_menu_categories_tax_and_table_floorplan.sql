-- v44: Default tax category on menu_categories + floorplan coordinates & seats fix on restaurant_tables

ALTER TABLE public.menu_categories
ADD COLUMN IF NOT EXISTS default_tax_category text NULL;

ALTER TABLE public.restaurant_tables
ADD COLUMN IF NOT EXISTS pos_x numeric(5,2),
ADD COLUMN IF NOT EXISTS pos_y numeric(5,2);

-- Fix M4 and M5 capacity to 4 seats (M1-M5 = 4 seats, M6-M7 = 2 seats)
UPDATE public.restaurant_tables
SET seats = 4, updated_at = now()
WHERE code IN ('M4', 'M5');

-- Initialize floorplan coordinates where NULL
UPDATE public.restaurant_tables SET pos_x = 24.00, pos_y = 8.00  WHERE code = 'T1' AND pos_x IS NULL;
UPDATE public.restaurant_tables SET pos_x = 50.00, pos_y = 8.00  WHERE code = 'T2' AND pos_x IS NULL;
UPDATE public.restaurant_tables SET pos_x = 76.00, pos_y = 8.00  WHERE code = 'T3' AND pos_x IS NULL;

UPDATE public.restaurant_tables SET pos_x = 22.00, pos_y = 26.00 WHERE code = 'B1' AND pos_x IS NULL;
UPDATE public.restaurant_tables SET pos_x = 22.00, pos_y = 36.00 WHERE code = 'B2' AND pos_x IS NULL;
UPDATE public.restaurant_tables SET pos_x = 22.00, pos_y = 46.00 WHERE code = 'B3' AND pos_x IS NULL;

UPDATE public.restaurant_tables SET pos_x = 80.00, pos_y = 24.00 WHERE code = 'M1' AND pos_x IS NULL;
UPDATE public.restaurant_tables SET pos_x = 80.00, pos_y = 37.00 WHERE code = 'M2' AND pos_x IS NULL;
UPDATE public.restaurant_tables SET pos_x = 80.00, pos_y = 50.00 WHERE code = 'M3' AND pos_x IS NULL;
UPDATE public.restaurant_tables SET pos_x = 80.00, pos_y = 63.00 WHERE code = 'M4' AND pos_x IS NULL;
UPDATE public.restaurant_tables SET pos_x = 80.00, pos_y = 76.00 WHERE code = 'M5' AND pos_x IS NULL;

UPDATE public.restaurant_tables SET pos_x = 46.00, pos_y = 36.00 WHERE code = 'M6' AND pos_x IS NULL;
UPDATE public.restaurant_tables SET pos_x = 46.00, pos_y = 66.00 WHERE code = 'M7' AND pos_x IS NULL;
