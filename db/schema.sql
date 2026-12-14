CREATE TABLE IF NOT EXISTS waitlist (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  email TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (length(email) <= 254),
  role TEXT NOT NULL CHECK (role IN ('artista', 'oyente', 'promotor')),
  message TEXT CHECK (message IS NULL OR length(message) <= 2000),
  consent INTEGER NOT NULL CHECK (consent = 1),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_waitlist_created_at ON waitlist(created_at);

CREATE TABLE IF NOT EXISTS rate_limits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ip TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_lookup ON rate_limits(ip, endpoint, created_at);

-- ---- Plataforma (ver db/migrations/0002_plataforma.sql) ----
-- GrooveCave: catálogo de bandas emergentes, concursos y canciones IA.
-- Migración aditiva: no modifica las tablas waitlist ni rate_limits.

CREATE TABLE IF NOT EXISTS bands (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  genre TEXT NOT NULL,
  city TEXT,
  bio TEXT CHECK (bio IS NULL OR length(bio) <= 1500),
  contact_email TEXT NOT NULL COLLATE NOCASE,
  spotify_url TEXT,
  deezer_url TEXT,
  other_url TEXT,
  instagram_url TEXT,
  youtube_url TEXT,
  bandcamp_url TEXT,
  website_url TEXT,
  photo_key TEXT,
  -- Seguidores: el mayor entre lo declarado y lo comprobado (Deezer/Spotify).
  followers_count INTEGER NOT NULL CHECK (followers_count >= 0),
  followers_declared INTEGER NOT NULL DEFAULT 0 CHECK (followers_declared >= 0),
  followers_source TEXT NOT NULL CHECK (followers_source IN ('declarado', 'spotify', 'deezer', 'admin')),
  followers_checked_at TEXT NOT NULL DEFAULT (datetime('now')),
  -- Situación discográfica declarada y sello, si lo hay.
  label_status TEXT NOT NULL DEFAULT 'autogestion' CHECK (label_status IN ('autogestion', 'indie', 'multinacional')),
  label_name TEXT,
  -- Resultado de la verificación automática: emergente (<100.000), independiente (sin multinacional) o no_elegible.
  eligibility TEXT NOT NULL DEFAULT 'emergente' CHECK (eligibility IN ('emergente', 'independiente', 'no_elegible')),
  verification TEXT,
  verified_at TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  key_hash TEXT UNIQUE,
  consent INTEGER NOT NULL CHECK (consent = 1),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT,
  reviewed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_bands_status ON bands(status, genre);

CREATE TABLE IF NOT EXISTS tracks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  band_id INTEGER NOT NULL REFERENCES bands(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  genre TEXT NOT NULL,
  r2_key TEXT NOT NULL UNIQUE,
  rights_confirmed INTEGER NOT NULL CHECK (rights_confirmed = 1),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  reviewed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_tracks_status ON tracks(status, band_id);

-- type: 'band_month' (Banda del Mes) o 'ai_song' (canción IA de un género).
CREATE TABLE IF NOT EXISTS contests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL CHECK (type IN ('band_month', 'ai_song')),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  genre TEXT,
  description TEXT CHECK (description IS NULL OR length(description) <= 2000),
  opens_at TEXT NOT NULL,
  closes_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  winner_entry_id INTEGER,
  closed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (closes_at > opens_at),
  CHECK (type = 'band_month' OR genre IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_contests_type ON contests(type, status, closes_at);

CREATE TABLE IF NOT EXISTS ai_songs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contest_id INTEGER NOT NULL REFERENCES contests(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  creator_name TEXT NOT NULL CHECK (length(creator_name) BETWEEN 1 AND 100),
  creator_email TEXT NOT NULL COLLATE NOCASE,
  ai_tool TEXT NOT NULL CHECK (length(ai_tool) BETWEEN 1 AND 80),
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 2000),
  r2_key TEXT NOT NULL UNIQUE,
  rights_confirmed INTEGER NOT NULL CHECK (rights_confirmed = 1),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  reviewed_at TEXT,
  UNIQUE (contest_id, creator_email)
);
CREATE INDEX IF NOT EXISTS idx_ai_songs_status ON ai_songs(status, contest_id);

-- Una entrada es una canción de banda (Banda del Mes) o una canción IA aprobada.
CREATE TABLE IF NOT EXISTS contest_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contest_id INTEGER NOT NULL REFERENCES contests(id) ON DELETE CASCADE,
  genre TEXT NOT NULL,
  band_id INTEGER REFERENCES bands(id) ON DELETE CASCADE,
  track_id INTEGER REFERENCES tracks(id) ON DELETE CASCADE,
  ai_song_id INTEGER REFERENCES ai_songs(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'withdrawn')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK ((track_id IS NOT NULL AND band_id IS NOT NULL AND ai_song_id IS NULL) OR (ai_song_id IS NOT NULL AND track_id IS NULL)),
  UNIQUE (contest_id, band_id),
  UNIQUE (contest_id, ai_song_id)
);
CREATE INDEX IF NOT EXISTS idx_entries_contest ON contest_entries(contest_id, status);

-- Votantes anónimos: se crean tras superar Turnstile y se identifican con una cookie firmada.
CREATE TABLE IF NOT EXISTS voters (
  id TEXT PRIMARY KEY,
  ip_hash TEXT NOT NULL,
  listener_id INTEGER REFERENCES listeners(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_voters_ip ON voters(ip_hash, created_at);

CREATE TABLE IF NOT EXISTS votes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contest_id INTEGER NOT NULL REFERENCES contests(id) ON DELETE CASCADE,
  entry_id INTEGER NOT NULL REFERENCES contest_entries(id) ON DELETE CASCADE,
  voter_id TEXT NOT NULL REFERENCES voters(id) ON DELETE CASCADE,
  score INTEGER NOT NULL CHECK (score BETWEEN 1 AND 5),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (entry_id, voter_id)
);
CREATE INDEX IF NOT EXISTS idx_votes_entry ON votes(entry_id);

-- Bandas que se ofrecen a tocar en directo la canción IA ganadora.
CREATE TABLE IF NOT EXISTS performance_applications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contest_id INTEGER NOT NULL REFERENCES contests(id) ON DELETE CASCADE,
  band_id INTEGER NOT NULL REFERENCES bands(id) ON DELETE CASCADE,
  message TEXT CHECK (message IS NULL OR length(message) <= 1000),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (contest_id, band_id)
);

-- Banda asignada para tocar en directo la canción IA ganadora de un concurso.
CREATE TABLE IF NOT EXISTS performances (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contest_id INTEGER NOT NULL UNIQUE REFERENCES contests(id) ON DELETE CASCADE,
  band_id INTEGER NOT NULL REFERENCES bands(id),
  event_date TEXT,
  venue TEXT CHECK (venue IS NULL OR length(venue) <= 160),
  video_url TEXT,
  status TEXT NOT NULL DEFAULT 'assigned' CHECK (status IN ('assigned', 'done', 'cancelled')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);


-- ---- Tienda, oyentes y estadísticas (ver db/migrations/0005_tienda_oyentes_estadisticas.sql) ----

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

CREATE TABLE IF NOT EXISTS stat_daily (
  day TEXT NOT NULL,
  band_id INTEGER NOT NULL,
  track_id INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL CHECK (kind IN ('play', 'view')),
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, band_id, track_id, kind)
);
CREATE INDEX IF NOT EXISTS idx_stat_band ON stat_daily(band_id, kind, day);
CREATE TABLE IF NOT EXISTS stat_seen (
  hash TEXT PRIMARY KEY,
  day TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_stat_seen_day ON stat_seen(day);
CREATE UNIQUE INDEX IF NOT EXISTS idx_voters_listener ON voters(listener_id) WHERE listener_id IS NOT NULL;

-- ---- Recuperar contraseña (ver db/migrations/0006_recuperar_contrasena.sql) ----
CREATE TABLE IF NOT EXISTS password_resets (
  token_hash TEXT PRIMARY KEY,
  listener_id INTEGER NOT NULL REFERENCES listeners(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_resets_listener ON password_resets(listener_id);

-- ---- Denuncias (ver db/migrations/0007_denuncias.sql) ----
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

-- ---- Entradas para conciertos (ver db/migrations/0008_entradas.sql) ----
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  band_id INTEGER NOT NULL REFERENCES bands(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  description TEXT CHECK (description IS NULL OR length(description) <= 2000),
  venue TEXT NOT NULL CHECK (length(venue) BETWEEN 1 AND 120),
  city TEXT NOT NULL CHECK (length(city) BETWEEN 1 AND 80),
  address TEXT CHECK (address IS NULL OR length(address) <= 200),
  starts_at TEXT NOT NULL,
  price_cents INTEGER NOT NULL CHECK (price_cents BETWEEN 100 AND 50000),
  currency TEXT NOT NULL DEFAULT 'eur',
  capacity INTEGER NOT NULL CHECK (capacity BETWEEN 1 AND 5000),
  external_url TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'hidden', 'cancelled', 'blocked')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_events_band ON events(band_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_events_upcoming ON events(status, starts_at);

CREATE TABLE IF NOT EXISTS ticket_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL REFERENCES events(id),
  band_id INTEGER NOT NULL REFERENCES bands(id),
  listener_id INTEGER REFERENCES listeners(id) ON DELETE SET NULL,
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 6),
  amount_cents INTEGER NOT NULL,
  commission_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'eur',
  stripe_session_id TEXT UNIQUE,
  payment_intent TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'cancelled', 'refunded')),
  payout_status TEXT NOT NULL DEFAULT 'pending' CHECK (payout_status IN ('pending', 'paid')),
  buyer_email TEXT,
  buyer_name TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  paid_at TEXT,
  refunded_at TEXT,
  paid_out_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_ticket_orders_event ON ticket_orders(event_id, status);
CREATE INDEX IF NOT EXISTS idx_ticket_orders_band ON ticket_orders(band_id, status);
CREATE INDEX IF NOT EXISTS idx_ticket_orders_listener ON ticket_orders(listener_id);
CREATE INDEX IF NOT EXISTS idx_ticket_orders_email ON ticket_orders(buyer_email);

CREATE TABLE IF NOT EXISTS tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES ticket_orders(id) ON DELETE CASCADE,
  event_id INTEGER NOT NULL REFERENCES events(id),
  code TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'valid' CHECK (status IN ('valid', 'used', 'void')),
  checked_in_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_tickets_order ON tickets(order_id);
CREATE INDEX IF NOT EXISTS idx_tickets_event ON tickets(event_id, status);
