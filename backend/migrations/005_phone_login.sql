-- GeoMatch: log in with name + phone number (no email, no password).
--   phone_norm = the 10-digit Indian number (country code / leading 0 removed), one account per number
--   for customers and admins. Drivers are seed data and do not log in.
--
-- Rollback (by hand):
--   DROP INDEX IF EXISTS uq_users_login_phone;
--   ALTER TABLE users DROP COLUMN phone_norm;
--   (email / password_hash NOT NULL can only be restored once every row has values)

ALTER TABLE users ALTER COLUMN email DROP NOT NULL;
ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;
ALTER TABLE users ADD COLUMN phone_norm VARCHAR(10);

-- demo admin had no phone: give it the demo number
UPDATE users SET phone = '+91 90000 88888'
WHERE email = 'manager@geomatch.local' AND phone IS NULL;

-- last 10 digits of every phone with at least 10 digits
UPDATE users
SET phone_norm = right(regexp_replace(phone, '\D', '', 'g'), 10)
WHERE phone IS NOT NULL AND length(regexp_replace(phone, '\D', '', 'g')) >= 10;

-- one login per phone number (drivers excluded: they are seed data)
CREATE UNIQUE INDEX uq_users_login_phone ON users (phone_norm)
    WHERE role IN ('customer', 'manager', 'admin') AND phone_norm IS NOT NULL;
