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
  ('driver1@example.com', 77.5946::float8, 12.9716::float8, 'KA-01-AB-1234', 'sedan', 'white', true, 4.8),
  ('driver2@example.com', 77.6000::float8, 12.9800::float8, 'KA-02-CD-5678', 'hatchback', 'red', true, 4.6),
  ('driver3@example.com', 77.5800::float8, 12.9600::float8, 'KA-03-EF-9012', 'suv', 'black', true, 4.9),
  ('driver4@example.com', 77.6200::float8, 12.9700::float8, 'KA-04-GH-3456', 'sedan', 'blue', false, 4.5),
  ('driver5@example.com', 77.5700::float8, 12.9900::float8, 'KA-05-IJ-7890', 'bike', 'yellow', true, 4.7),
  ('driver6@example.com', 77.6100::float8, 12.9500::float8, 'KA-06-KL-1122', 'hatchback', 'grey', true, 4.4),
  ('driver7@example.com', 77.6300::float8, 12.9850::float8, 'KA-07-MN-3344', 'suv', 'silver', true, 4.9),
  ('driver8@example.com', 77.5850::float8, 12.9450::float8, 'KA-08-OP-5566', 'sedan', 'green', false, 4.3)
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

SELECT u.full_name, dp.vehicle_type, dp.is_available,
  ST_Y(dp.current_location::geometry) AS lat,
  ST_X(dp.current_location::geometry) AS lng
FROM driver_profiles dp
JOIN users u ON u.id = dp.user_id
ORDER BY u.full_name;
