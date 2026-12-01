import { spotifyArtistId } from "./lib.js";

// Criterio de admisión de GrooveCave:
//   una banda entra si tiene MENOS de 100.000 seguidores
//   O si NO tiene contrato con una multinacional (Universal, Sony, Warner o sus sellos).
// La comprobación es automática con la API pública de Deezer (fans y sello de cada disco)
// y, si hay credenciales con acceso, con Spotify. Lo que la banda declara también cuenta.

export const FOLLOWER_LIMIT = 100_000;
export const RECHECK_DAYS = 30;

// Sellos de las tres multinacionales. Se comparan como palabras completas para no confundir
// "EMI" con "Eminem" o "Epic" con un sello independiente que contenga esa palabra.
const MAJOR_PATTERNS = [
  // Universal Music Group
  /\buniversal music\b/, /\bumg\b/, /\bisland records\b/, /\brepublic records\b/, /\binterscope\b/, /\bdef jam\b/,
  /\bcapitol (records|music)\b/, /\bvirgin (records|music)\b/, /\bemi (records|music)\b/, /\bpolydor\b/, /\bdecca\b/,
  /\bmotown\b/, /\bgeffen\b/, /\bdeutsche grammophon\b/, /\bverve\b/, /\bmercury records\b/, /\bvertigo\b/,
  // Sony Music
  /\bsony music\b/, /\bcolumbia records\b/, /\brca records\b/, /\bepic records\b/, /\barista\b/, /\blegacy recordings\b/,
  /\bmasterworks\b/, /\bsony bmg\b/,
  // Warner Music Group
  /\bwarner (music|records|bros)\b/, /\batlantic records\b/, /\belektra\b/, /\bparlophone\b/, /\breprise records\b/,
  /\brhino (records|entertainment)\b/, /\basylum records\b/, /\bnonesuch\b/, /\bsire records\b/, /\bfueled by ramen\b/,
  /\b300 entertainment\b/
];

const normalize = (text) => String(text || "")
  .normalize("NFD").replace(/[̀-ͯ]/g, "")
  .toLowerCase().replace(/\s+/g, " ").trim();

export const majorLabelOf = (label) => {
  const name = normalize(label);
  return name && MAJOR_PATTERNS.some((pattern) => pattern.test(name)) ? label : null;
};

export const deezerArtistId = (url) => {
  const match = String(url || "").match(/deezer\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?artist\/(\d{1,12})/i);
  return match ? match[1] : null;
};

const getJson = async (url, init = {}) => {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = await response.json();
  if (data?.error) throw new Error(data.error.message || "error de la API");
  return data;
};

// Busca la banda en Deezer (por enlace o, si no hay, por nombre exacto) y devuelve fans y sellos recientes.
export const deezerLookup = async (name, url) => {
  let artistId = deezerArtistId(url);
  let matchedBy = "enlace";
  if (!artistId) {
    const search = await getJson(`https://api.deezer.com/search/artist?limit=10&q=${encodeURIComponent(name)}`);
    const exact = (search.data || []).filter((artist) => normalize(artist.name) === normalize(name));
    if (!exact.length) return null;
    // Si hay varias con el mismo nombre nos quedamos con la más grande: es la que podría quedar fuera.
    artistId = String(exact.sort((a, b) => (b.nb_fan || 0) - (a.nb_fan || 0))[0].id);
    matchedBy = "nombre";
  }
  const artist = await getJson(`https://api.deezer.com/artist/${artistId}`);
  const albums = await getJson(`https://api.deezer.com/artist/${artistId}/albums?limit=50`);
  const recent = (albums.data || [])
    .sort((a, b) => String(b.release_date || "").localeCompare(String(a.release_date || "")))
    .slice(0, 6);
  const details = await Promise.all(recent.map((album) =>
    getJson(`https://api.deezer.com/album/${album.id}`).catch(() => null)));
  const labels = [...new Set(details.filter(Boolean).map((album) => album.label).filter(Boolean))];
  return {
    source: "deezer",
    matchedBy,
    artistId,
    url: artist.link || `https://www.deezer.com/artist/${artistId}`,
    name: artist.name,
    fans: Number.isInteger(artist.nb_fan) ? artist.nb_fan : null,
    labels
  };
};

// Spotify solo devuelve seguidores a apps con acceso ampliado; en modo desarrollo el dato ya no existe.
export const spotifyLookup = async (env, artistId) => {
  if (!artistId || !env.SPOTIFY_CLIENT_ID || !env.SPOTIFY_CLIENT_SECRET) return null;
  const token = await getJson("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: {
      Authorization: `Basic ${btoa(`${env.SPOTIFY_CLIENT_ID}:${env.SPOTIFY_CLIENT_SECRET}`)}`,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: "grant_type=client_credentials"
  });
  const artist = await getJson(`https://api.spotify.com/v1/artists/${artistId}`, {
    headers: { Authorization: `Bearer ${token.access_token}` }
  });
  const followers = artist?.followers?.total;
  return Number.isInteger(followers) ? { source: "spotify", followers } : null;
};

// Regla de admisión. `confirmed` indica que los datos externos vienen de un enlace de la propia banda
// (no de una coincidencia por nombre), y por tanto pueden rechazar automáticamente.
export const decide = ({ followers, majorLabel, declaredStatus, confirmed }) => {
  const isEmerging = followers < FOLLOWER_LIMIT;
  const isMajor = Boolean(majorLabel) || declaredStatus === "multinacional";
  if (isEmerging) {
    return { eligibility: "emergente", eligible: true, reason: `Menos de ${FOLLOWER_LIMIT.toLocaleString("es-ES")} seguidores.` };
  }
  if (!isMajor) {
    return { eligibility: "independiente", eligible: true, reason: "Más de 100.000 seguidores, pero sin contrato con una multinacional." };
  }
  const why = majorLabel ? `publica con ${majorLabel}` : "declara contrato con una multinacional";
  return {
    eligibility: "no_elegible",
    eligible: false,
    autoReject: confirmed || declaredStatus === "multinacional",
    reason: `Más de 100.000 seguidores y ${why}.`
  };
};

// Verificación completa. Nunca lanza por un fallo externo: si Deezer o Spotify no responden,
// se decide con lo declarado y el informe lo indica para que el equipo lo revise.
export const verifyBand = async (env, { name, deezerUrl, spotifyId, declaredFollowers, declaredStatus, declaredLabel }) => {
  const report = { checkedAt: new Date().toISOString(), sources: [], notes: [] };
  let followers = Number(declaredFollowers) || 0;
  let source = "declarado";
  let confirmed = false;

  let deezer = null;
  try {
    deezer = await deezerLookup(name, deezerUrl);
    if (deezer) report.sources.push(deezer);
    else report.notes.push("No se encontró la banda en Deezer.");
  } catch (error) {
    report.notes.push(`Deezer no respondió (${error.message}).`);
  }
  if (deezer?.fans != null) {
    if (deezer.matchedBy === "enlace") {
      confirmed = true;
      if (deezer.fans > followers) { followers = deezer.fans; source = "deezer"; }
    } else {
      report.notes.push(`Encontrada en Deezer solo por nombre (${deezer.fans.toLocaleString("es-ES")} fans): puede ser otra banda con el mismo nombre.`);
    }
  }

  try {
    const spotify = await spotifyLookup(env, spotifyId);
    if (spotify) {
      report.sources.push(spotify);
      confirmed = true;
      if (spotify.followers > followers) { followers = spotify.followers; source = "spotify"; }
    }
  } catch (error) {
    report.notes.push(`Spotify no respondió (${error.message}).`);
  }

  const declaredMajor = majorLabelOf(declaredLabel);
  const detectedMajor = deezer?.matchedBy === "enlace" ? (deezer.labels.map(majorLabelOf).find(Boolean) || null) : null;
  if (deezer?.matchedBy === "nombre") {
    const nameMajor = deezer.labels.map(majorLabelOf).find(Boolean);
    if (nameMajor) report.notes.push(`La banda homónima de Deezer publica con ${nameMajor}.`);
  }
  const majorLabel = detectedMajor || declaredMajor;
  const decision = decide({ followers, majorLabel, declaredStatus, confirmed });
  return { followers, source, majorLabel, report: { ...report, majorLabel, followers, decision: decision.reason }, ...decision };
};

export const needsRecheck = (band) => {
  if (!band.verified_at) return true;
  const last = new Date(`${String(band.verified_at).replace(" ", "T")}Z`).getTime();
  return Number.isNaN(last) || Date.now() - last > RECHECK_DAYS * 86_400_000;
};

// Vuelve a verificar una banda ya registrada y guarda el resultado.
export const reverifyBand = async (env, band) => {
  const result = await verifyBand(env, {
    name: band.name,
    deezerUrl: band.deezer_url,
    spotifyId: spotifyArtistId(band.spotify_url),
    declaredFollowers: band.followers_declared ?? band.followers_count,
    declaredStatus: band.label_status,
    declaredLabel: band.label_name
  });
  await env.GROOVECAVE_DB.prepare(`
    UPDATE bands SET followers_count = ?, followers_source = ?, eligibility = ?, verification = ?,
      verified_at = datetime('now'), followers_checked_at = datetime('now')
    WHERE id = ?
  `).bind(result.followers, result.source, result.eligibility, JSON.stringify(result.report), band.id).run();
  return result;
};
