CREATE TABLE IF NOT EXISTS licenses (
  id TEXT PRIMARY KEY,
  org TEXT NOT NULL,
  tier TEXT NOT NULL,
  max_boards INTEGER NOT NULL DEFAULT 50,
  issued_at TEXT NOT NULL,
  expires_at TEXT,
  offline_only INTEGER NOT NULL DEFAULT 0,
  revoked INTEGER NOT NULL DEFAULT 0,
  revoke_reason TEXT,
  buyer_email TEXT,
  order_ref TEXT UNIQUE,
  token TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS board_activations (
  license_id TEXT NOT NULL,
  board_hash TEXT NOT NULL,
  app_version TEXT,
  first_seen_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  PRIMARY KEY (license_id, board_hash)
);

CREATE INDEX IF NOT EXISTS idx_activations_recent
  ON board_activations (license_id, last_seen_at);

CREATE TABLE IF NOT EXISTS alert_log (
  license_id TEXT NOT NULL,
  alert_key TEXT NOT NULL,
  sent_at INTEGER NOT NULL,
  PRIMARY KEY (license_id, alert_key)
);

CREATE TABLE IF NOT EXISTS site_events (
  day TEXT NOT NULL,
  event TEXT NOT NULL,
  ref TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL DEFAULT '',
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, event, ref, country)
);

CREATE TABLE IF NOT EXISTS leads (
  id TEXT PRIMARY KEY,
  org TEXT NOT NULL,
  tier TEXT NOT NULL,
  boards INTEGER NOT NULL DEFAULT 50,
  contact TEXT NOT NULL,
  payment_method TEXT NOT NULL,
  notes TEXT,
  country TEXT NOT NULL DEFAULT 'XX',
  created_at TEXT NOT NULL
);
