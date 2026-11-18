-- Sample drivers for the live-drivers map (Chennai): 8 hand-placed + one per remaining Chennai area (47 total).
-- Made-up people, plates and phone numbers. Run after chennai_areas is loaded.
INSERT INTO users (email, password_hash, full_name, phone, role) VALUES
('driver1@example.com', 'password123', 'Ravi Kumar', '+91111111111', 'driver'),
('driver2@example.com', 'password123', 'Priya Sharma', '+91222222222', 'driver'),
('driver3@example.com', 'password123', 'Amit Patel', '+91333333333', 'driver'),
('driver4@example.com', 'password123', 'Sneha Iyer', '+91444444444', 'driver'),
('driver5@example.com', 'password123', 'Vikram Singh', '+91555555555', 'driver'),
('driver6@example.com', 'password123', 'Ananya Das', '+91666666666', 'driver'),
('driver7@example.com', 'password123', 'Arjun Reddy', '+91777777777', 'driver'),
('driver8@example.com', 'password123', 'Kavya Nair', '+91888888888', 'driver')
ON CONFLICT (email) DO NOTHING;

INSERT INTO driver_profiles (user_id, license_number, vehicle_type, vehicle_plate, vehicle_color, current_location, is_available, rating)
SELECT u.id,
  'LN' || (row_number() OVER (ORDER BY u.email)),
  v.vehicle_type, v.plate, v.color,
  ST_SetSRID(ST_MakePoint(v.lng, v.lat), 4326)::geography,
  v.available, v.rating
FROM users u
JOIN (VALUES
  -- Chennai: each driver ~200-300 m from an area centre (OpenStreetMap Nominatim)
  ('driver1@example.com', 80.2350::float8, 13.0400::float8, 'TN-09-AB-1234', 'sedan', 'white', true, 4.8),      -- T. Nagar
  ('driver2@example.com', 80.2230::float8, 12.9790::float8, 'TN-22-CD-5678', 'hatchback', 'red', true, 4.6),     -- Velachery
  ('driver3@example.com', 80.2090::float8, 13.0870::float8, 'TN-02-EF-9012', 'suv', 'black', true, 4.9),         -- Anna Nagar
  ('driver4@example.com', 80.2560::float8, 13.0080::float8, 'TN-07-GH-3456', 'sedan', 'blue', false, 4.5),       -- Adyar
  ('driver5@example.com', 80.2150::float8, 13.0100::float8, 'TN-09-IJ-7890', 'bike', 'yellow', true, 4.7),       -- Guindy
  ('driver6@example.com', 80.1200::float8, 12.9240::float8, 'TN-11-KL-1122', 'hatchback', 'grey', true, 4.4),    -- Tambaram
  ('driver7@example.com', 80.2680::float8, 13.0330::float8, 'TN-06-MN-3344', 'suv', 'silver', true, 4.9),        -- Mylapore
  ('driver8@example.com', 80.1600::float8, 13.0340::float8, 'TN-05-OP-5566', 'sedan', 'green', false, 4.3)       -- Porur
) AS v(email, lng, lat, plate, vehicle_type, color, available, rating)
  ON v.email = u.email
WHERE u.role = 'driver'
ON CONFLICT (user_id) DO UPDATE SET
  current_location = EXCLUDED.current_location,
  is_available = EXCLUDED.is_available,
  vehicle_plate = EXCLUDED.vehicle_plate,
  vehicle_type = EXCLUDED.vehicle_type,
  vehicle_color = EXCLUDED.vehicle_color,
  rating = EXCLUDED.rating,
  updated_at = NOW();

-- ------------------------------------------------------------------
-- More drivers: one in every other Chennai area (chennai_areas), placed 150-400 m
-- from the area centre. Needs chennai_areas loaded first. Values are deterministic
-- (from the row number), so every run gives the same drivers. Made-up names and phones.
-- ------------------------------------------------------------------
WITH names(n, full_name) AS (VALUES
  (1,'Karthik Raman'),(2,'Lakshmi Narayanan'),(3,'Senthil Kumar'),(4,'Divya Subramanian'),(5,'Murugan Pillai'),
  (6,'Revathi Sundar'),(7,'Prakash Venkatesh'),(8,'Anitha Krishnan'),(9,'Saravanan Mani'),(10,'Meenakshi Rajan'),
  (11,'Gopal Swamy'),(12,'Kalaivani Selvam'),(13,'Arun Prakash'),(14,'Deepa Ramesh'),(15,'Balaji Srinivasan'),
  (16,'Nithya Shankar'),(17,'Ganesh Babu'),(18,'Priyanka Mohan'),(19,'Rajesh Kannan'),(20,'Sangeetha Vel'),
  (21,'Vignesh Kumar'),(22,'Janani Ravi'),(23,'Suresh Natarajan'),(24,'Keerthana Bala'),(25,'Manikandan Sekar'),
  (26,'Pavithra Ganesan'),(27,'Dinesh Arumugam'),(28,'Shalini Raghavan'),(29,'Harish Elango'),(30,'Gayathri Murali'),
  (31,'Ashok Pandian'),(32,'Bhuvana Sekar'),(33,'Sathish Ilango'),(34,'Kavitha Durai'),(35,'Naveen Sivakumar'),
  (36,'Uma Maheswari'),(37,'Raghu Ramachandran'),(38,'Swathi Kumaravel'),(39,'Elango Thangaraj')
),
areas AS (
  SELECT a.name, a.location, row_number() OVER (ORDER BY a.name)::int AS n
  FROM chennai_areas a
  WHERE a.name NOT IN ('T. Nagar', 'Velachery', 'Anna Nagar', 'Adyar', 'Guindy', 'Tambaram', 'Mylapore', 'Porur')
)
INSERT INTO users (email, password_hash, full_name, phone, role)
SELECT 'driver' || (8 + a.n) || '@example.com', 'password123', nm.full_name,
       '+91 90000 1' || lpad(a.n::text, 4, '0'), 'driver'
FROM areas a JOIN names nm ON nm.n = a.n
ON CONFLICT (email) DO NOTHING;

WITH areas AS (
  SELECT a.name, a.location, row_number() OVER (ORDER BY a.name)::int AS n
  FROM chennai_areas a
  WHERE a.name NOT IN ('T. Nagar', 'Velachery', 'Anna Nagar', 'Adyar', 'Guindy', 'Tambaram', 'Mylapore', 'Porur')
),
vehicles(k, vehicle_type, color) AS (VALUES
  (0,'auto','yellow-green'),(1,'sedan','white'),(2,'hatchback','silver'),(3,'bike','black'),
  (4,'suv','grey'),(5,'auto','yellow-green'),(6,'van','white'),(7,'hatchback','red')
)
INSERT INTO driver_profiles (user_id, license_number, vehicle_type, vehicle_plate, vehicle_color,
                             current_location, is_available, rating, total_trips)
SELECT u.id,
       'TN-DL-' || lpad((8 + a.n)::text, 4, '0'),
       v.vehicle_type,
       'TN-' || lpad((1 + (a.n * 7) % 22)::text, 2, '0') || '-' ||
         chr(65 + (a.n % 26)) || chr(65 + ((a.n * 3) % 26)) || '-' || lpad(((a.n * 997) % 10000)::text, 4, '0'),
       v.color,
       ST_Project(a.location, 150 + (a.n * 37) % 250, radians((a.n * 67) % 360))::geography,
       (a.n % 4) <> 0,                                  -- about 3 in 4 available
       ROUND((4.0 + ((a.n * 13) % 11) / 10.0)::numeric, 2),  -- 4.0 - 5.0
       (a.n * 41) % 900
FROM areas a
JOIN users u ON u.email = 'driver' || (8 + a.n) || '@example.com'
JOIN vehicles v ON v.k = a.n % 8
ON CONFLICT (user_id) DO UPDATE SET
  current_location = EXCLUDED.current_location,
  is_available = EXCLUDED.is_available,
  vehicle_plate = EXCLUDED.vehicle_plate,
  vehicle_type = EXCLUDED.vehicle_type,
  vehicle_color = EXCLUDED.vehicle_color,
  rating = EXCLUDED.rating,
  total_trips = EXCLUDED.total_trips,
  updated_at = NOW();

SELECT u.full_name, dp.vehicle_type, dp.is_available,
  ST_Y(dp.current_location::geometry) AS lat,
  ST_X(dp.current_location::geometry) AS lng
FROM driver_profiles dp
JOIN users u ON u.id = dp.user_id
ORDER BY u.full_name;
