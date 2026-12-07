-- Discovery Carnival Student Registration Schema (PostgreSQL)
-- Sri Sai Saraswathi Vidyaniketan School, Yousufguda, Hyderabad

CREATE TABLE IF NOT EXISTS registrations (
  id UUID PRIMARY KEY,
  registration_code VARCHAR(32) NOT NULL UNIQUE,
  participant_name VARCHAR(100) NOT NULL,
  age SMALLINT NOT NULL DEFAULT 0,
  class_grade VARCHAR(40) NOT NULL,
  father_name VARCHAR(100) NOT NULL,
  contact_number VARCHAR(16) NOT NULL,
  normalized_phone VARCHAR(10) NOT NULL,
  normalized_name VARCHAR(100) NOT NULL,
  school_name VARCHAR(140) NOT NULL,
  checked_in BOOLEAN NOT NULL DEFAULT FALSE,
  checked_in_at TIMESTAMPTZ NULL,
  checked_in_by VARCHAR(64) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  client_ip_hash VARCHAR(64) NULL,
  CONSTRAINT uq_participant_phone UNIQUE (normalized_name, normalized_phone)
);

ALTER TABLE registrations
  ADD COLUMN IF NOT EXISTS age SMALLINT NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_registrations_created_at
  ON registrations (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_registrations_code
  ON registrations (registration_code);

CREATE INDEX IF NOT EXISTS idx_registrations_phone
  ON registrations (normalized_phone);

CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY,
  event_type VARCHAR(48) NOT NULL,
  actor VARCHAR(64) NOT NULL,
  target_id VARCHAR(64) NULL,
  detail TEXT NOT NULL,
  ip_hash VARCHAR(64) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at
  ON audit_logs (created_at DESC);

CREATE TABLE IF NOT EXISTS admin_credentials (
  id SMALLINT PRIMARY KEY CHECK (id = 1),
  password_hash TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket_key VARCHAR(128) PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0,
  window_start BIGINT NOT NULL,
  locked_until BIGINT NOT NULL DEFAULT 0
);
