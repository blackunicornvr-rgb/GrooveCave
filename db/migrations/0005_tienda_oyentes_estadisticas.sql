-- GrooveCave: cuentas de oyente, tienda de merchandising y estadísticas. Migración aditiva.

-- Cuentas de oyente (email + contraseña con PBKDF2) y sus sesiones.
CREATE TABLE IF NOT EXISTS listeners (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 60),
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_login_at TEXT
);
CREATE TABLE IF NOT EXISTS listener_sessions (
  token_hash TEXT PRIMARY KEY,
  listener_id INTEGER NOT NULL REFERENCES listeners(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_listener ON listener_sessions(listener_id);
CREATE TABLE IF NOT EXISTS favorites (
  listener_id INTEGER NOT NULL REFERENCES listeners(id) ON DELETE CASCADE,
  track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (listener_id, track_id)
);
CREATE INDEX IF NOT EXISTS idx_favorites_track ON favorites(track_id);
CREATE TABLE IF NOT EXISTS band_follows (
  listener_id INTEGER NOT NULL REFERENCES listeners(id) ON DELETE CASCADE,
  band_id INTEGER NOT NULL REFERENCES bands(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (listener_id, band_id)
);
CREATE INDEX IF NOT EXISTS idx_follows_band ON band_follows(band_id);
CREATE TABLE IF NOT EXISTS playlists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  listener_id INTEGER NOT NULL REFERENCES listeners(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 80),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_playlists_listener ON playlists(listener_id);
CREATE TABLE IF NOT EXISTS playlist_tracks (
  playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
  added_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (playlist_id, track_id)
);
-- Un votante puede estar ligado a una cuenta: así cada cuenta vota una sola vez por entrada.
ALTER TABLE voters ADD COLUMN listener_id INTEGER REFERENCES listeners(id) ON DELETE CASCADE;
CREATE UNIQUE INDEX IF NOT EXISTS idx_voters_listener ON voters(listener_id) WHERE listener_id IS NOT NULL;

-- Tienda: productos de cada banda y pedidos (pagados con Stripe Checkout).
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  band_id INTEGER NOT NULL REFERENCES bands(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 100),
  description TEXT CHECK (description IS NULL OR length(description) <= 1000),
  price_cents INTEGER NOT NULL CHECK (price_cents BETWEEN 100 AND 100000),
  currency TEXT NOT NULL DEFAULT 'eur',
  image_key TEXT,
  external_url TEXT,
  stock INTEGER CHECK (stock IS NULL OR stock >= 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'hidden', 'blocked')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_products_band ON products(band_id, status);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id),
  band_id INTEGER NOT NULL REFERENCES bands(id),
  listener_id INTEGER REFERENCES listeners(id) ON DELETE SET NULL,
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 10),
  amount_cents INTEGER NOT NULL,
  commission_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'eur',
  stripe_session_id TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'shipped', 'cancelled')),
  payout_status TEXT NOT NULL DEFAULT 'pending' CHECK (payout_status IN ('pending', 'paid')),
  buyer_email TEXT,
  buyer_name TEXT,
  shipping_address TEXT,
  tracking TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  paid_at TEXT,
  shipped_at TEXT,
  paid_out_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_orders_band ON orders(band_id, status);

-- Estadísticas agregadas por día. track_id = 0 para visitas al perfil.
CREATE TABLE IF NOT EXISTS stat_daily (
  day TEXT NOT NULL,
  band_id INTEGER NOT NULL,
  track_id INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL CHECK (kind IN ('play', 'view')),
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, band_id, track_id, kind)
);
CREATE INDEX IF NOT EXISTS idx_stat_band ON stat_daily(band_id, kind, day);
-- Evita contar dos veces la misma escucha o visita de una persona en el mismo día.
CREATE TABLE IF NOT EXISTS stat_seen (
  hash TEXT PRIMARY KEY,
  day TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_stat_seen_day ON stat_seen(day);
