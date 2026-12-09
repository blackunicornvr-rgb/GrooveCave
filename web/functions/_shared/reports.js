// Denuncias de contenido: tipos, motivos y acciones de moderación compartidas por la API pública y el panel.

export const REPORT_TARGETS = {
  track: { label: "Canción", lookup: "SELECT t.id, t.title AS name, b.name AS band, b.slug FROM tracks t JOIN bands b ON b.id = t.band_id WHERE t.id = ? AND t.status = 'approved' AND b.status = 'approved'" },
  band: { label: "Banda", lookup: "SELECT id, name, name AS band, slug FROM bands WHERE id = ? AND status = 'approved'" },
  product: { label: "Producto", lookup: "SELECT p.id, p.title AS name, b.name AS band, b.slug FROM products p JOIN bands b ON b.id = p.band_id WHERE p.id = ? AND p.status = 'active'" },
  ai_song: { label: "Canción IA", lookup: "SELECT id, title AS name, creator_name AS band, NULL AS slug FROM ai_songs WHERE id = ? AND status = 'approved'" }
};

export const REPORT_REASONS = {
  copyright: "Infringe derechos de autor",
  offensive: "Contenido ofensivo, odio o acoso",
  spam: "Spam o engaño",
  impersonation: "Suplanta a otra persona o banda",
  illegal: "Otro contenido ilegal",
  other: "Otro motivo"
};

// Retira el contenido denunciado. Devuelve el número de filas cambiadas.
export const hideTarget = async (env, type, id) => {
  const db = env.GROOVECAVE_DB;
  if (type === "track") return (await db.prepare("UPDATE tracks SET status = 'rejected', reviewed_at = datetime('now') WHERE id = ?").bind(id).run()).meta?.changes || 0;
  if (type === "product") return (await db.prepare("UPDATE products SET status = 'blocked', updated_at = datetime('now') WHERE id = ?").bind(id).run()).meta?.changes || 0;
  if (type === "band") return (await db.prepare("UPDATE bands SET status = 'rejected', key_hash = NULL, reviewed_at = datetime('now') WHERE id = ?").bind(id).run()).meta?.changes || 0;
  if (type === "ai_song") {
    const [res] = await db.batch([
      db.prepare("UPDATE ai_songs SET status = 'rejected', reviewed_at = datetime('now') WHERE id = ?").bind(id),
      db.prepare("UPDATE contest_entries SET status = 'withdrawn' WHERE ai_song_id = ?").bind(id)
    ]);
    return res.meta?.changes || 0;
  }
  return 0;
};
