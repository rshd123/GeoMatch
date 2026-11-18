-- GeoMatch: login roles for disaster relief.
--   manager  = relief coordinator: sees everything, assigns volunteers
--   customer = person asking for help: sends messages, sees only their own requests
-- ('admin' is kept and treated like manager; 'driver' is for the live-drivers map.)
--
-- Rollback (by hand):
--   ALTER TABLE request_updates DROP COLUMN customer_id;
--   ALTER TABLE help_requests DROP COLUMN customer_id;
--   ALTER TABLE users DROP CONSTRAINT users_role_check;
--   ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('driver', 'customer', 'admin'));

ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
    CHECK (role IN ('driver', 'customer', 'admin', 'manager'));

-- who sent the message (NULL for sample / demo messages)
ALTER TABLE help_requests ADD COLUMN customer_id UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE request_updates ADD COLUMN customer_id UUID REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX idx_help_requests_customer ON help_requests (customer_id, created_at DESC) WHERE customer_id IS NOT NULL;
CREATE INDEX idx_users_email_lower ON users (lower(email));
