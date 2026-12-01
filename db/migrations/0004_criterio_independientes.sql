-- GrooveCave: nuevo criterio de admisión.
-- Entra una banda si tiene menos de 100.000 seguidores O si no tiene contrato con una multinacional.
-- Se rehace la tabla bands para quitar el CHECK followers_count <= 100000.
--
-- ATENCIÓN: en SQLite/D1, DROP TABLE dispara los ON DELETE CASCADE de las tablas hijas
-- (tracks, contest_entries…). Se aplicó en producción el 2026-12-01 con la tabla bands vacía.
-- Si ya hubiera bandas, haz antes una copia (wrangler d1 export) y migra en una ventana de mantenimiento.
PRAGMA defer_foreign_keys = true;

CREATE TABLE bands_new (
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
  followers_count INTEGER NOT NULL CHECK (followers_count >= 0),
  followers_declared INTEGER NOT NULL DEFAULT 0 CHECK (followers_declared >= 0),
  followers_source TEXT NOT NULL CHECK (followers_source IN ('declarado', 'spotify', 'deezer', 'admin')),
  followers_checked_at TEXT NOT NULL DEFAULT (datetime('now')),
  label_status TEXT NOT NULL DEFAULT 'autogestion' CHECK (label_status IN ('autogestion', 'indie', 'multinacional')),
  label_name TEXT,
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

INSERT INTO bands_new (id, slug, name, genre, city, bio, contact_email, spotify_url, other_url, instagram_url, youtube_url,
  bandcamp_url, website_url, photo_key, followers_count, followers_declared, followers_source, followers_checked_at,
  status, key_hash, consent, created_at, updated_at, reviewed_at)
SELECT id, slug, name, genre, city, bio, contact_email, spotify_url, other_url, instagram_url, youtube_url,
  bandcamp_url, website_url, photo_key, followers_count, followers_count, followers_source, followers_checked_at,
  status, key_hash, consent, created_at, updated_at, reviewed_at
FROM bands;

DROP TABLE bands;
ALTER TABLE bands_new RENAME TO bands;
CREATE INDEX IF NOT EXISTS idx_bands_status ON bands(status, genre);
