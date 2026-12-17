-- v45: Mirror interior floorplan (Sala left, Barra & Cocina right)

UPDATE public.restaurant_tables SET pos_x = 20.00, pos_y = 11.00, updated_at = now() WHERE code = 'T1';
UPDATE public.restaurant_tables SET pos_x = 45.00, pos_y = 11.00, updated_at = now() WHERE code = 'T2';
UPDATE public.restaurant_tables SET pos_x = 70.00, pos_y = 11.00, updated_at = now() WHERE code = 'T3';

UPDATE public.restaurant_tables SET pos_x = 15.00, pos_y = 27.00, updated_at = now() WHERE code = 'M1';
UPDATE public.restaurant_tables SET pos_x = 15.00, pos_y = 39.00, updated_at = now() WHERE code = 'M2';
UPDATE public.restaurant_tables SET pos_x = 15.00, pos_y = 51.00, updated_at = now() WHERE code = 'M3';
UPDATE public.restaurant_tables SET pos_x = 15.00, pos_y = 63.00, updated_at = now() WHERE code = 'M4';
UPDATE public.restaurant_tables SET pos_x = 15.00, pos_y = 75.00, updated_at = now() WHERE code = 'M5';

UPDATE public.restaurant_tables SET pos_x = 47.00, pos_y = 36.00, updated_at = now() WHERE code = 'M6';
UPDATE public.restaurant_tables SET pos_x = 47.00, pos_y = 66.00, updated_at = now() WHERE code = 'M7';

UPDATE public.restaurant_tables SET pos_x = 72.00, pos_y = 28.00, updated_at = now() WHERE code = 'B1';
UPDATE public.restaurant_tables SET pos_x = 72.00, pos_y = 37.00, updated_at = now() WHERE code = 'B2';
UPDATE public.restaurant_tables SET pos_x = 72.00, pos_y = 46.00, updated_at = now() WHERE code = 'B3';
