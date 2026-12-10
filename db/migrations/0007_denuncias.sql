-- GrooveCave: denuncias de contenido (botón «Denunciar»). Migración aditiva.
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  target_type TEXT NOT NULL CHECK (target_type IN ('track', 'band', 'product', 'ai_song')),
  target_id INTEGER NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('copyright', 'offensive', 'spam', 'impersonation', 'illegal', 'other')),
  details TEXT,
  reporter_name TEXT,
  reporter_email TEXT,
  listener_id INTEGER REFERENCES listeners(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'hidden', 'dismissed')),
  resolution_note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status, created_at);
CREATE INDEX IF NOT EXISTS idx_reports_target ON reports(target_type, target_id);
