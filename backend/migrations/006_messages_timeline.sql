-- GeoMatch: keep every customer message, and a step-by-step timeline per request.
--   customer_messages: every message a customer sends, whatever it turned out to be
--                      (new request, duplicate, status update, or not a help request)
--   request_events:    what happened to a request, in order (received, read by AI, located,
--                      duplicate check, assigned, completed, ...). Shown as the workflow card.
--
-- Rollback (by hand):
--   DROP TABLE IF EXISTS request_events, customer_messages;

CREATE TABLE customer_messages (
    id SERIAL PRIMARY KEY,
    customer_id UUID REFERENCES users(id) ON DELETE SET NULL,
    raw_message TEXT NOT NULL,
    outcome VARCHAR(20) NOT NULL CHECK (outcome IN ('request', 'duplicate', 'update', 'ignored')),
    request_id INTEGER REFERENCES help_requests(id) ON DELETE SET NULL,   -- the request it created / joined / updates
    update_id INTEGER REFERENCES request_updates(id) ON DELETE SET NULL,
    parsed JSONB,                 -- what the AI (or keyword fallback) read from it
    ai_error TEXT,
    is_sample BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX idx_customer_messages_customer ON customer_messages (customer_id, created_at DESC);
CREATE INDEX idx_customer_messages_created ON customer_messages (created_at DESC);
CREATE INDEX idx_customer_messages_request ON customer_messages (request_id);

CREATE TABLE request_events (
    id BIGSERIAL PRIMARY KEY,
    request_id INTEGER NOT NULL REFERENCES help_requests(id) ON DELETE CASCADE,
    message_id INTEGER REFERENCES customer_messages(id) ON DELETE SET NULL,
    event VARCHAR(30) NOT NULL,   -- received, parsed, located, duplicate_check, merged, auto_assigned, ...
    detail JSONB NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ DEFAULT clock_timestamp()   -- real time of each step, even inside one transaction
);
CREATE INDEX idx_request_events_request ON request_events (request_id, id);
