-- SAMPLE DATA: volunteers, relief centres and their stock.
-- All names and phone numbers are made up (phones use the reserved-looking 90000 0000x pattern).
-- Every row is marked is_sample = true.
--
-- Placement is deliberate for the demo:
--   * most volunteers sit in the south, where 2015 flooding was heaviest
--   * nobody is near Vyasarpadi / Tondiarpet, so north Chennai shows up as a coverage gap
--   * Deepa is unavailable, to show availability filtering
--   * the Perambur centre is low on stock, to show the low-stock warning
--
-- Each point = centre of a chennai_areas row, moved by offset_m in direction bearing_deg.

-- ---------- volunteers ----------
INSERT INTO volunteers (name, phone, team_type, location, is_available, max_people, is_sample)
SELECT v.name, v.phone, v.team_type,
       ST_Project(a.location, v.offset_m, radians(v.bearing_deg))::geography,
       v.available, v.max_people, true
FROM (VALUES
  ('Ravi''s Boat Team',            '+91 90000 00001', 'community',  'Velachery',     400,  45, true,  8),
  ('Kotturpuram Fishermen Group',  '+91 90000 00002', 'community',  'Kotturpuram',   300, 120, true, 10),
  ('Tambaram Rescue Unit',         '+91 90000 00003', 'govt',       'Tambaram',      500, 300, true, 12),
  ('Priya (nurse)',                '+91 90000 00004', 'individual', 'Adyar',         350, 200, true,  2),
  ('Arun',                         '+91 90000 00005', 'individual', 'Saidapet',      250,  10, true,  4),
  ('Mudichur Youth Group',         '+91 90000 00006', 'community',  'Mudichur',      300,  80, true,  6),
  ('Kumar',                        '+91 90000 00007', 'individual', 'Madipakkam',    200, 270, true,  4),
  ('Sneha',                        '+91 90000 00008', 'individual', 'T. Nagar',      300, 150, true,  3),
  ('Velachery Residents Welfare',  '+91 90000 00009', 'community',  'Velachery',     700, 230, true,  5),
  ('Karthik',                      '+91 90000 00010', 'individual', 'Perungudi',     250,  60, true,  4),
  ('Meena (Pallikaranai NGO)',     '+91 90000 00011', 'ngo',        'Pallikaranai',  300, 330, true,  6),
  ('Vijay',                        '+91 90000 00012', 'individual', 'Anna Nagar',    400, 100, true,  4),
  ('Deepa',                        '+91 90000 00013', 'individual', 'Ashok Nagar',   200,  20, false, 3)
) AS v(name, phone, team_type, area, offset_m, bearing_deg, available, max_people)
JOIN chennai_areas a ON a.name = v.area;

-- ---------- relief centres ----------
INSERT INTO relief_centres (name, location, capacity_people, is_sample)
SELECT c.name, ST_Project(a.location, c.offset_m, radians(c.bearing_deg))::geography, c.capacity, true
FROM (VALUES
  ('Relief Centre - Guindy (sample)',   'Guindy',   300,  90, 400),
  ('Relief Centre - Tambaram (sample)', 'Tambaram', 400, 200, 500),
  ('Relief Centre - Mylapore (sample)', 'Mylapore', 250, 300, 300),
  ('Relief Centre - Perambur (sample)', 'Perambur', 300,  45, 250)
) AS c(name, area, offset_m, bearing_deg, capacity)
JOIN chennai_areas a ON a.name = c.area;

-- ---------- resources held by volunteers ----------
INSERT INTO resources (resource_type, quantity_total, volunteer_id)
SELECT r.resource_type, r.qty, v.id
FROM (VALUES
  ('Ravi''s Boat Team',           'boat',           1),
  ('Ravi''s Boat Team',           'medical_kit',    2),
  ('Kotturpuram Fishermen Group', 'boat',           2),
  ('Kotturpuram Fishermen Group', 'drinking_water', 50),
  ('Tambaram Rescue Unit',        'boat',           2),
  ('Tambaram Rescue Unit',        'medical_kit',    5),
  ('Priya (nurse)',               'medical_kit',    4),
  ('Arun',                        'vehicle',        1),
  ('Arun',                        'food_packets',   40),
  ('Mudichur Youth Group',        'boat',           1),
  ('Mudichur Youth Group',        'food_packets',   80),
  ('Kumar',                       'vehicle',        1),
  ('Sneha',                       'food_packets',   100),
  ('Sneha',                       'drinking_water', 60),
  ('Velachery Residents Welfare', 'food_packets',   150),
  ('Karthik',                     'boat',           1),
  ('Meena (Pallikaranai NGO)',    'medical_kit',    6),
  ('Meena (Pallikaranai NGO)',    'drinking_water', 80),
  ('Vijay',                       'vehicle',        1),
  ('Deepa',                       'food_packets',   30)
) AS r(volunteer, resource_type, qty)
JOIN volunteers v ON v.name = r.volunteer AND v.is_sample;

-- ---------- resources held by relief centres ----------
INSERT INTO resources (resource_type, quantity_total, centre_id)
SELECT r.resource_type, r.qty, c.id
FROM (VALUES
  ('Relief Centre - Guindy (sample)',   'food_packets',   500),
  ('Relief Centre - Guindy (sample)',   'drinking_water', 400),
  ('Relief Centre - Guindy (sample)',   'medical_kit',    30),
  ('Relief Centre - Tambaram (sample)', 'food_packets',   600),
  ('Relief Centre - Tambaram (sample)', 'drinking_water', 500),
  ('Relief Centre - Tambaram (sample)', 'medical_kit',    25),
  ('Relief Centre - Mylapore (sample)', 'food_packets',   300),
  ('Relief Centre - Mylapore (sample)', 'drinking_water', 250),
  ('Relief Centre - Perambur (sample)', 'food_packets',   20),
  ('Relief Centre - Perambur (sample)', 'drinking_water', 15),
  ('Relief Centre - Perambur (sample)', 'medical_kit',    2)
) AS r(centre, resource_type, qty)
JOIN relief_centres c ON c.name = r.centre AND c.is_sample;
