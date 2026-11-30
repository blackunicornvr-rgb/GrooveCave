-- GrooveCave: perfiles públicos de banda (foto y enlaces). Migración aditiva.
ALTER TABLE bands ADD COLUMN photo_key TEXT;
ALTER TABLE bands ADD COLUMN instagram_url TEXT;
ALTER TABLE bands ADD COLUMN youtube_url TEXT;
ALTER TABLE bands ADD COLUMN bandcamp_url TEXT;
ALTER TABLE bands ADD COLUMN website_url TEXT;
ALTER TABLE bands ADD COLUMN updated_at TEXT;
