-- v46: Refine floorplan coordinates (no overlap on SALA INTERIOR, bar stools outside bar, 5-seat terrace ready)

UPDATE public.restaurant_tables SET pos_x = 18.00, pos_y = 10.50, updated_at = now() WHERE code = 'T1';
UPDATE public.restaurant_tables SET pos_x = 48.00, pos_y = 10.50, updated_at = now() WHERE code = 'T2';
UPDATE public.restaurant_tables SET pos_x = 78.00, pos_y = 10.50, updated_at = now() WHERE code = 'T3';
UPDATE public.restaurant_tables SET pos_x = 69.00, pos_y = 10.50, updated_at = now() WHERE code = 'T4';
UPDATE public.restaurant_tables SET pos_x = 88.00, pos_y = 10.50, updated_at = now() WHERE code = 'T5';

UPDATE public.restaurant_tables SET pos_x = 16.00, pos_y = 30.00, updated_at = now() WHERE code = 'M1';
UPDATE public.restaurant_tables SET pos_x = 16.00, pos_y = 41.00, updated_at = now() WHERE code = 'M2';
UPDATE public.restaurant_tables SET pos_x = 16.00, pos_y = 52.00, updated_at = now() WHERE code = 'M3';
UPDATE public.restaurant_tables SET pos_x = 16.00, pos_y = 63.00, updated_at = now() WHERE code = 'M4';
UPDATE public.restaurant_tables SET pos_x = 16.00, pos_y = 74.00, updated_at = now() WHERE code = 'M5';

UPDATE public.restaurant_tables SET pos_x = 46.00, pos_y = 37.00, updated_at = now() WHERE code = 'M6';
UPDATE public.restaurant_tables SET pos_x = 46.00, pos_y = 66.00, updated_at = now() WHERE code = 'M7';

UPDATE public.restaurant_tables SET pos_x = 63.50, pos_y = 27.00, updated_at = now() WHERE code = 'B1';
UPDATE public.restaurant_tables SET pos_x = 63.50, pos_y = 36.50, updated_at = now() WHERE code = 'B2';
UPDATE public.restaurant_tables SET pos_x = 63.50, pos_y = 46.00, updated_at = now() WHERE code = 'B3';
