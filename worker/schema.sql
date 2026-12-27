-- Cloudflare D1 Schema for Village Household Data Management

CREATE TABLE IF NOT EXISTS villages (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  district TEXT NOT NULL,
  mandal TEXT NOT NULL,
  panchayat TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);

CREATE TABLE IF NOT EXISTS members (
  id TEXT PRIMARY KEY,
  village_id TEXT NOT NULL,
  family_id TEXT NOT NULL,
  name_en TEXT NOT NULL,
  name_te TEXT DEFAULT '',
  gender TEXT DEFAULT '',
  relation TEXT DEFAULT '',
  dob TEXT DEFAULT '',
  caste TEXT DEFAULT '',
  subcaste TEXT DEFAULT '',
  rice_card TEXT DEFAULT '',
  aadhaar TEXT DEFAULT '',
  job_card TEXT DEFAULT '',
  bank_acc TEXT DEFAULT '',
  ifsc TEXT DEFAULT '',
  mobile TEXT DEFAULT '',
  education TEXT DEFAULT '',
  remarks TEXT DEFAULT '',
  custom_fields TEXT DEFAULT '{}',
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  FOREIGN KEY (village_id) REFERENCES villages(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_members_village ON members(village_id);
CREATE INDEX IF NOT EXISTS idx_members_family ON members(family_id);

CREATE TABLE IF NOT EXISTS custom_columns (
  id TEXT PRIMARY KEY,
  name_en TEXT NOT NULL,
  name_te TEXT DEFAULT '',
  hidden INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS operators (
  id TEXT PRIMARY KEY,
  village_id TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  can_edit_family INTEGER NOT NULL DEFAULT 0,
  paused INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  FOREIGN KEY (village_id) REFERENCES villages(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  role TEXT NOT NULL, -- 'admin' | 'operator'
  operator_id TEXT,
  village_id TEXT,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_role TEXT NOT NULL,
  actor_id TEXT,
  action TEXT NOT NULL,
  target_store TEXT,
  target_id TEXT,
  ip_address TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);
