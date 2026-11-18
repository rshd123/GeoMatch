-- GeoMatch: "Simulate heavy rain" switch.
--   Rain OFF: customer messages are saved as 'pending' and NOT processed.
--   Rain ON : pending messages are processed in arrival order (AI -> duplicates -> auto-assign),
--             then new messages are processed as they arrive.
-- The switch lives in the database so every admin sees the same state and it survives restarts.
--
-- Rollback (by hand):
--   DROP TABLE app_settings;
--   ALTER TABLE customer_messages DROP COLUMN processed_at;
--   (and restore the outcome check without 'pending')

CREATE TABLE app_settings (
    key VARCHAR(50) PRIMARY KEY,
    value JSONB NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);
INSERT INTO app_settings (key, value) VALUES ('rain_active', 'false') ON CONFLICT (key) DO NOTHING;

ALTER TABLE customer_messages DROP CONSTRAINT customer_messages_outcome_check;
ALTER TABLE customer_messages ADD CONSTRAINT customer_messages_outcome_check
    CHECK (outcome IN ('pending', 'request', 'duplicate', 'update', 'ignored'));
ALTER TABLE customer_messages ADD COLUMN processed_at TIMESTAMPTZ;
UPDATE customer_messages SET processed_at = created_at WHERE processed_at IS NULL;  -- existing rows were processed

-- the queue: oldest pending first
CREATE INDEX idx_customer_messages_pending ON customer_messages (created_at) WHERE outcome = 'pending';
