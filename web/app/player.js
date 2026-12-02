// Reproductor de GrooveCave: un único <audio> que sigue sonando al navegar.
// Cola, aleatorio, repetir, pantalla completa, Media Session (pantalla de bloqueo), atajos y estado guardado.
import { $, h, icon, coverEl, fmtTime, setBandColor, toast, navigate, cached } from "./core.js";

const audio = $("#audio");
const L = () => window.GrooveListener;
const STORE = "gc-player-v2";

const state = {
  queue: [],       // [{ id, title, band, band_slug, genre, audioUrl, photoUrl, demo? }]
  index: -1,
  context: "",     // «Novedades», «Cables Rojos»…
  shuffle: false,
  repeat: "off",   // off | all | one
  order: [],       // orden de reproducción cuando hay aleatorio
  volume: 1
};
const listeners = new Set();
export const onPlayerChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const emit = () => listeners.forEach((fn) => fn(current(), !audio.paused));

export const current = () => state.queue[state.index] || null;
export const isPlaying = () => !audio.paused;
export const isCurrent = (track) => Boolean(track && current() && trackKey(current()) === trackKey(track));
const trackKey = (t) => `${t.demo ? "d" : "t"}${t.id}`;

// ---------- Pistas de demostración (sólo si aún no hay música real) ----------
const synthWav = (notes, seconds) => {
  const rate = 16000, n = rate * seconds, bytes = new ArrayBuffer(44 + n * 2), v = new DataView(bytes);
  const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); w(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true);
  v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true);
  v.setUint16(34, 16, true); w(36, "data"); v.setUint32(40, n * 2, true);
  const len = Math.floor(rate * 0.42);
  for (let i = 0; i < n; i++) {
    const t = (i % len) / rate, note = notes[Math.floor(i / len) % notes.length];
    const env = Math.min(1, t * 40) * Math.exp(-t * 3.6);
    const s = (Math.sin(2 * Math.PI * note * t) + 0.35 * Math.sin(4 * Math.PI * note * t)) * env * 0.28;
    v.setInt16(44 + i * 2, s * 32767, true);
  }
  return URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
};
export const DEMO_TRACKS = [
  { id: 1, title: "Groove de la cueva", band: "Demo GrooveCave", genre: "Funk", notes: [196, 246.94, 293.66, 392, 293.66], seconds: 26 },
  { id: 2, title: "Ámbar", band: "Demo GrooveCave", genre: "Soul", notes: [220, 277.18, 329.63, 277.18], seconds: 24 },
  { id: 3, title: "Calle de piedra", band: "Demo GrooveCave", genre: "Folk", notes: [261.63, 329.63, 392, 329.63, 293.66], seconds: 28 },
  { id: 4, title: "Luz de sala", band: "Demo GrooveCave", genre: "Jazz", notes: [174.61, 220, 261.63, 329.63], seconds: 22 }
].map((t) => ({ ...t, demo: true, band_slug: null }));
const urlFor = (track) => track.audioUrl || (track.demo ? (track._url ||= synthWav(track.notes, track.seconds)) : "");

// ---------- Estado guardado ----------
const save = () => {
  try {
    const t = current();
    localStorage.setItem(STORE, JSON.stringify({
      queue: state.queue.filter(isReal).slice(0, 200), index: isReal(t) ? state.queue.filter(isReal).indexOf(t) : -1,
      time: audio.currentTime || 0, context: state.context, shuffle: state.shuffle, repeat: state.repeat, volume: state.volume
    }));
  } catch { /* almacenamiento no disponible */ }
};
const restore = () => {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) || "null");
    if (!saved) return;
    state.shuffle = Boolean(saved.shuffle);
    state.repeat = ["off", "all", "one"].includes(saved.repeat) ? saved.repeat : "off";
    state.volume = Number.isFinite(saved.volume) ? Math.min(1, Math.max(0, saved.volume)) : 1;
    audio.volume = state.volume;
    if (Array.isArray(saved.queue) && saved.queue.length && saved.index >= 0) {
      state.queue = saved.queue;
      state.context = saved.context || "";
      buildOrder();
      load(saved.index, { autoplay: false, at: saved.time || 0 });
    }
  } catch { /* estado corrupto: se ignora */ }
};

const buildOrder = () => {
  const indices = state.queue.map((_, i) => i);
  if (state.shuffle) {
    for (let i = indices.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [indices[i], indices[j]] = [indices[j], indices[i]]; }
    // La que suena va primero.
    if (state.index >= 0) { indices.splice(indices.indexOf(state.index), 1); indices.unshift(state.index); }
  }
  state.order = indices;
};

// ---------- Reproducción ----------
const load = (index, { autoplay = true, at = 0 } = {}) => {
  const track = state.queue[index];
  if (!track) return;
  state.index = index;
  audio.src = urlFor(track);
  if (at) audio.addEventListener("loadedmetadata", () => { audio.currentTime = Math.min(at, (audio.duration || at) - 1); }, { once: true });
  if (autoplay) audio.play().catch(() => toast("Pulsa ▶ para empezar a escuchar."));
  setBandColor({ photoUrl: track.photoUrl, band: track.band });
  updateMediaSession();
  paint();
  emit();
  save();
};

export const playList = (tracks, startIndex = 0, context = "") => {
  if (!tracks?.length) return;
  const startTrack = tracks[startIndex];
  if (isCurrent(startTrack) && state.queue.length === tracks.length) { toggle(); return; }
  state.queue = tracks.slice();
  state.context = context;
  state.index = startIndex;
  buildOrder();
  load(startIndex);
};
export const playTrack = (track, context = "") => playList([track], 0, context);
export const addToQueue = (track) => {
  if (!state.queue.length) { playTrack(track); return; }
  state.queue.splice(state.index + 1, 0, track);
  buildOrder();
  paintQueue();
  toast(`«${track.title}» se reproducirá a continuación.`);
  save();
};
export const toggle = () => {
  if (!current()) return;
  if (audio.paused) audio.play().catch(() => {}); else audio.pause();
};
const step = (dir) => {
  if (!state.queue.length) return;
  if (dir < 0 && audio.currentTime > 3) { audio.currentTime = 0; return; }
  const pos = state.order.indexOf(state.index);
  let next = pos + dir;
  if (next >= state.order.length) { if (state.repeat === "all") next = 0; else { audio.pause(); audio.currentTime = 0; return; } }
  if (next < 0) next = state.repeat === "all" ? state.order.length - 1 : 0;
  load(state.order[next]);
};
export const next = () => step(1);
export const prev = () => step(-1);

audio.addEventListener("ended", () => {
  if (state.repeat === "one") { audio.currentTime = 0; audio.play(); return; }
  step(1);
});
audio.addEventListener("play", () => { paint(); emit(); });
audio.addEventListener("pause", () => { paint(); emit(); save(); });
audio.addEventListener("error", () => {
  if (current()) toast("No se pudo cargar esta canción. Pasamos a la siguiente.");
  setTimeout(() => step(1), 800);
});
let lastSave = 0;
audio.addEventListener("timeupdate", () => {
  paintProgress();
  if (Date.now() - lastSave > 5000) { lastSave = Date.now(); save(); }
  if ("setPositionState" in (navigator.mediaSession || {}) && Number.isFinite(audio.duration)) {
    try { navigator.mediaSession.setPositionState({ duration: audio.duration, position: audio.currentTime, playbackRate: 1 }); } catch { /* nada */ }
  }
});
audio.addEventListener("loadedmetadata", () => paintProgress());

// ---------- Media Session: controles en la pantalla de bloqueo y auriculares ----------
const updateMediaSession = () => {
  const t = current();
  if (!t || !("mediaSession" in navigator)) return;
  navigator.mediaSession.metadata = new MediaMetadata({
    title: t.title, artist: t.band, album: state.context || "GrooveCave",
    artwork: t.photoUrl ? [{ src: new URL(t.photoUrl, location.href).href, sizes: "512x512" }] : [{ src: "/assets/og-groovecave.png", sizes: "1200x630", type: "image/png" }]
  });
};
if ("mediaSession" in navigator) {
  const set = (action, fn) => { try { navigator.mediaSession.setActionHandler(action, fn); } catch { /* no soportado */ } };
  set("play", () => audio.play());
  set("pause", () => audio.pause());
  set("previoustrack", prev);
  set("nexttrack", next);
  set("seekto", (e) => { if (Number.isFinite(e.seekTime)) audio.currentTime = e.seekTime; });
  set("seekbackward", () => { audio.currentTime = Math.max(0, audio.currentTime - 10); });
  set("seekforward", () => { audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + 10); });
}

// ---------- Favoritos ----------
const isReal = (t) => Boolean(t && !t.demo && !t.contestEntry);
export const isFavorite = (track) => Boolean(isReal(track) && L()?.me?.favorites.includes(Number(track.id)));
export const toggleFavorite = async (track) => {
  if (!track) return;
  if (!isReal(track)) { toast(track.demo ? "Las pistas de demostración no se pueden guardar." : "Las canciones de concurso no se pueden guardar en favoritos."); return; }
  try { await L().setFavorite(Number(track.id), !isFavorite(track)); } catch (error) { toast(error.message); }
  paint();
  emit();
};

// ---------- Interfaz ----------
const els = {
  player: $("#player"), cover: $("#pCover"), title: $("#pTitle"), artist: $("#pArtist"), fav: $("#pFav"),
  play: $("#pPlay"), prev: $("#pPrev"), next: $("#pNext"), shuffle: $("#pShuffle"), repeat: $("#pRepeat"),
  seek: $("#pSeek"), cur: $("#pCur"), dur: $("#pDur"), mute: $("#pMute"), volume: $("#pVolume"), expand: $("#pExpand"), queueBtn: $("#pQueue"),
  mini: $("#mini"), mCover: $("#mCover"), mTitle: $("#mTitle"), mArtist: $("#mArtist"), mPlay: $("#mPlay"), mFav: $("#mFav"), mOpen: $("#mOpen"), mProgress: $("#mProgress"),
  np: $("#np"), npArt: $("#npArt"), npTitle: $("#npTitle"), npArtist: $("#npArtist"), npPlay: $("#npPlay"), npPrev: $("#npPrev"), npNext: $("#npNext"),
  npShuffle: $("#npShuffle"), npRepeat: $("#npRepeat"), npSeek: $("#npSeek"), npCur: $("#npCur"), npDur: $("#npDur"), npFav: $("#npFav"),
  npClose: $("#npClose"), npContext: $("#npContext"), npShare: $("#npShare"), npAdd: $("#npAdd"), npQueueBtn: $("#npQueueBtn"), npQueue: $("#npQueue"),
  npQueueList: $("#npQueueList"), npSupport: $("#npSupport")
};

const setIcon = (button, name) => { const use = button.querySelector("use"); if (use) use.setAttribute("href", `#i-${name}`); };
const artistLink = (t) => (t.band_slug ? `/bandas/${encodeURIComponent(t.band_slug)}` : "/");

const paint = () => {
  const t = current();
  const playing = !audio.paused;
  els.player.classList.toggle("is-idle", !t);
  [els.play, els.mPlay, els.npPlay].forEach((b) => { setIcon(b, playing ? "pause" : "play"); b.setAttribute("aria-label", playing ? "Pausar" : "Reproducir"); });
  els.np.classList.toggle("is-paused", !playing);
  [els.shuffle, els.npShuffle].forEach((b) => b.setAttribute("aria-pressed", String(state.shuffle)));
  [els.repeat, els.npRepeat].forEach((b) => {
    b.setAttribute("aria-pressed", String(state.repeat !== "off"));
    b.setAttribute("aria-label", { off: "Repetir: no", all: "Repetir: todo", one: "Repetir: esta canción" }[state.repeat]);
    b.dataset.mode = state.repeat;
  });
  const fav = isFavorite(t);
  [els.fav, els.mFav, els.npFav].forEach((b) => { setIcon(b, fav ? "heart-fill" : "heart"); b.classList.toggle("is-on", fav); b.setAttribute("aria-pressed", String(fav)); });
  if (!t) { els.mini.hidden = true; return; }
  els.mini.hidden = false;
  els.title.textContent = t.title; els.mTitle.textContent = t.title; els.npTitle.textContent = t.title;
  els.artist.replaceChildren(t.band_slug ? h("a", { href: artistLink(t), "data-link": true, text: t.band }) : t.band);
  els.mArtist.textContent = t.band;
  els.npArtist.textContent = t.band; els.npArtist.href = artistLink(t);
  els.npContext.textContent = state.context ? `Desde ${state.context}` : "Reproduciendo";
  const key = trackKey(t);
  if (els.cover.dataset.key !== key) {
    els.cover.dataset.key = key;
    [els.cover, els.mCover, els.npArt].forEach((box) => box.replaceChildren(...coverEl(t, { label: box === els.npArt ? t.title : "" }).childNodes));
  }
  document.title = `${playing ? "▶ " : ""}${t.title} · ${t.band}`;
  paintQueue();
  paintSupport(t);
};

const paintProgress = () => {
  const d = Number.isFinite(audio.duration) ? audio.duration : 0;
  const c = audio.currentTime || 0;
  const pct = d ? `${(c / d) * 100}%` : "0%";
  [[els.seek, els.cur, els.dur], [els.npSeek, els.npCur, els.npDur]].forEach(([seek, cur, dur]) => {
    if (document.activeElement !== seek) { seek.max = String(d || 0); seek.value = String(c); }
    seek.style.setProperty("--pct", pct);
    cur.textContent = fmtTime(c);
    dur.textContent = fmtTime(d);
  });
  els.mProgress.style.width = pct;
};

const paintQueue = () => {
  const upcoming = state.order.slice(state.order.indexOf(state.index) + 1).map((i) => state.queue[i]).filter(Boolean).slice(0, 50);
  els.npQueueList.replaceChildren(...(upcoming.length ? upcoming.map((t) => h("li", { class: "track-row", onclick: () => load(state.queue.indexOf(t)) },
    h("span", { class: "num" }), coverEl(t), h("div", { class: "meta" }, h("strong", { text: t.title }), h("span", { text: t.band })), h("span")))
    : [h("li", { class: "dim", text: "No hay más canciones en la cola." })]));
};

// «Apoya a la banda»: si la banda que suena vende merchandising, se muestra en el reproductor.
let supportFor = null;
const paintSupport = async (t) => {
  if (!t.band_slug || t.demo) { els.npSupport.hidden = true; return; }
  if (supportFor === t.band_slug) return;
  supportFor = t.band_slug;
  els.npSupport.hidden = true;
  try {
    const { products } = await cached(`/api/shop?band=${encodeURIComponent(t.band_slug)}`, 300_000);
    if (supportFor !== t.band_slug || !products.length) return;
    const p = products[0];
    els.npSupport.href = `/bandas/${encodeURIComponent(t.band_slug)}#merch`;
    els.npSupport.replaceChildren(coverEl(p), h("div", {}, h("strong", { text: `Apoya a ${t.band}` }), h("span", { class: "muted", text: `${p.title} y ${products.length > 1 ? `${products.length - 1} más` : "su merch"}` })), icon("right", "i"));
    els.npSupport.hidden = false;
  } catch { /* sin tienda */ }
};

const openNow = () => { if (!current()) return; els.np.classList.add("is-open"); els.np.setAttribute("aria-hidden", "false"); els.npClose.focus(); };
const closeNow = () => { els.np.classList.remove("is-open"); els.np.setAttribute("aria-hidden", "true"); els.npQueue.classList.remove("is-open"); };
export const openNowPlaying = openNow;

const seekFrom = (input) => () => { audio.currentTime = Number(input.value); paintProgress(); };
const cycleRepeat = () => { state.repeat = { off: "all", all: "one", one: "off" }[state.repeat]; paint(); save(); toast({ off: "Repetición desactivada", all: "Repetir toda la cola", one: "Repetir esta canción" }[state.repeat]); };
const toggleShuffle = () => { state.shuffle = !state.shuffle; buildOrder(); paint(); save(); };

[els.play, els.mPlay, els.npPlay].forEach((b) => b.addEventListener("click", toggle));
[els.prev, els.npPrev].forEach((b) => b.addEventListener("click", prev));
[els.next, els.npNext].forEach((b) => b.addEventListener("click", next));
[els.shuffle, els.npShuffle].forEach((b) => b.addEventListener("click", toggleShuffle));
[els.repeat, els.npRepeat].forEach((b) => b.addEventListener("click", cycleRepeat));
[els.fav, els.mFav, els.npFav].forEach((b) => b.addEventListener("click", () => toggleFavorite(current())));
[els.seek, els.npSeek].forEach((s) => { s.addEventListener("input", seekFrom(s)); });
[els.cover, els.expand, els.mCover, els.mOpen].forEach((b) => b.addEventListener("click", openNow));
els.npClose.addEventListener("click", closeNow);
els.npArtist.addEventListener("click", closeNow);
els.npSupport.addEventListener("click", closeNow);
els.queueBtn.addEventListener("click", () => { openNow(); els.npQueue.classList.add("is-open"); });
els.npQueueBtn.addEventListener("click", () => els.npQueue.classList.toggle("is-open"));
els.npAdd.addEventListener("click", (e) => {
  const t = current();
  if (!isReal(t)) { delete els.npAdd.dataset.add; toast("Esta canción no se puede añadir a listas."); return; }
  els.npAdd.dataset.add = t.id;
  // listener.js abre el menú de listas a partir de data-add
}, true);
els.npShare.addEventListener("click", async () => {
  const t = current();
  if (!t) return;
  const url = t.band_slug ? new URL(`/bandas/${t.band_slug}`, location.href).href : location.origin;
  try {
    if (navigator.share) await navigator.share({ title: `${t.title} · ${t.band}`, text: `Escucha «${t.title}» de ${t.band} en GrooveCave`, url });
    else { await navigator.clipboard.writeText(url); toast("Enlace copiado."); }
  } catch { /* cancelado */ }
});
els.volume.addEventListener("input", () => { state.volume = Number(els.volume.value); audio.volume = state.volume; audio.muted = false; paintVolume(); save(); });
els.mute.addEventListener("click", () => { audio.muted = !audio.muted; paintVolume(); });
const paintVolume = () => {
  els.volume.value = String(audio.muted ? 0 : state.volume);
  els.volume.style.setProperty("--pct", `${(audio.muted ? 0 : state.volume) * 100}%`);
  setIcon(els.mute, audio.muted || state.volume === 0 ? "mute" : "volume");
};

// Gesto: deslizar hacia abajo cierra la pantalla completa en el móvil.
let touchY = null;
els.np.addEventListener("touchstart", (e) => { if (!els.npQueue.contains(e.target)) touchY = e.touches[0].clientY; }, { passive: true });
els.np.addEventListener("touchend", (e) => { if (touchY !== null && e.changedTouches[0].clientY - touchY > 90) closeNow(); touchY = null; });

// Atajos de teclado
document.addEventListener("keydown", (e) => {
  const typing = /input|textarea|select/i.test(document.activeElement?.tagName || "") || document.activeElement?.isContentEditable;
  if (e.key === "Escape" && els.np.classList.contains("is-open")) { closeNow(); return; }
  if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.code === "Space") { e.preventDefault(); toggle(); }
  else if (e.key === "ArrowRight" && e.shiftKey) next();
  else if (e.key === "ArrowLeft" && e.shiftKey) prev();
  else if (e.key === "ArrowRight") audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + 5);
  else if (e.key === "ArrowLeft") audio.currentTime = Math.max(0, audio.currentTime - 5);
  else if (e.key.toLowerCase() === "l") toggleFavorite(current());
  else if (e.key === "/") { e.preventDefault(); navigate("/buscar"); setTimeout(() => $("#searchInput")?.focus(), 50); }
});

export const initPlayer = () => {
  restore();
  paintVolume();
  paint();
  L()?.trackPlays(audio, () => { const t = current(); return isReal(t) ? Number(t.id) : null; });
  L()?.onChange(() => { paint(); emit(); });
};
