-- GrooveCave: venta de entradas para conciertos de las bandas. Migración aditiva.
-- Aplicar en Cloudflare: npx wrangler d1 execute groovecave --remote --file=db/migrations/0008_entradas.sql

-- Conciertos que publica cada banda. Las fechas se guardan en UTC ('AAAA-MM-DD HH:MM:SS').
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

-- Compras de entradas (pagadas con Stripe Checkout). Un pedido pendiente reserva plaza 31 minutos.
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

-- Una fila por entrada: su código (va en el QR) y si ya se ha usado en la puerta.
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
