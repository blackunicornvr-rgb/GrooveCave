// Reproductor de GrooveCave: un único <audio> que sigue sonando al navegar.
// Cola editable (a continuación, al final, quitar, reordenar), historial, radio al acabar la cola,
// aleatorio, repetir, precarga de la siguiente canción, pantalla completa, Media Session
// (pantalla de bloqueo), gestos en el móvil, atajos de teclado y estado guardado.
import { $, h, icon, coverEl, fmtTime, setBandColor, toast, navigate, cached } from "./core.js";

const audio = $("#audio");
const L = () => window.GrooveListener;
const STORE = "gc-player-v3";

const state = {
  queue: [],       // canciones conocidas: [{ id, title, band, band_slug, genre, audioUrl, photoUrl, demo?, radio? }]
  order: [],       // índices de `queue` en el orden en que suenan (lo ya escuchado, la actual y lo que viene)
  pos: -1,         // posición de la canción actual dentro de `order`
  context: "",     // «Novedades», «Cables Rojos»…
  shuffle: false,
  repeat: "off",   // off | all | one
  autoplay: true,  // radio: al acabar la cola sigue con música parecida
  volume: 1
};
const listeners = new Set();
export const onPlayerChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const emit = () => listeners.forEach((fn) => fn(current(), !audio.paused));

const indexAt = (p) => state.order[p];
export const current = () => state.queue[indexAt(state.pos)] || null;
export const isPlaying = () => !audio.paused;
export const isCurrent = (track) => Boolean(track && current() && trackKey(current()) === trackKey(track));
const trackKey = (t) => `${t.demo ? "d" : "t"}${t.id}`;
const upcoming = () => state.order.slice(state.pos + 1);
const isReal = (t) => Boolean(t && !t.demo && !t.contestEntry);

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
    // Se guarda la cola tal y como suena (con las ediciones), sin demos ni canciones de concurso.
    const list = state.order.map((i) => state.queue[i]).filter(isReal);
    const t = current();
    let pos = isReal(t) ? list.indexOf(t) : -1;
    const start = Math.max(0, pos - 50);
    pos = pos >= 0 ? pos - start : -1;
    localStorage.setItem(STORE, JSON.stringify({
      queue: list.slice(start, start + 200).map(({ _url, ...track }) => track), pos,
      time: audio.currentTime || 0, context: state.context, shuffle: state.shuffle, repeat: state.repeat,
      autoplay: state.autoplay, volume: state.volume
    }));
  } catch { /* almacenamiento no disponible */ }
};
const restore = () => {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) || "null");
    if (!saved) return;
    state.shuffle = Boolean(saved.shuffle);
    state.repeat = ["off", "all", "one"].includes(saved.repeat) ? saved.repeat : "off";
    state.autoplay = saved.autoplay !== false;
    state.volume = Number.isFinite(saved.volume) ? Math.min(1, Math.max(0, saved.volume)) : 1;
    audio.volume = state.volume;
    if (Array.isArray(saved.queue) && saved.queue.length && saved.pos >= 0 && saved.pos < saved.queue.length) {
      state.queue = saved.queue;
      state.order = saved.queue.map((_, i) => i);
      state.context = saved.context || "";
      load(saved.pos, { autoplay: false, at: saved.time || 0 });
    }
  } catch { /* estado corrupto: se ignora */ }
};

const shuffled = (list) => {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};

// ---------- Reproducción ----------
let errorsInARow = 0;
const load = (pos, { autoplay = true, at = 0 } = {}) => {
  const track = state.queue[indexAt(pos)];
  if (!track) return;
  state.pos = pos;
  audio.src = urlFor(track);
  if (at) audio.addEventListener("loadedmetadata", () => { audio.currentTime = Math.min(at, (audio.duration || at) - 1); }, { once: true });
  if (autoplay) {
    setLoading(true);
    audio.play().catch(() => { setLoading(false); toast("Pulsa ▶ para empezar a escuchar."); });
  }
  setBandColor({ photoUrl: track.photoUrl, band: track.band }, document.documentElement, els.np, els.mini);
  updateMediaSession();
  paint();
  emit();
  save();
  ensureRadio();
};

export const playList = (tracks, startIndex = 0, context = "") => {
  if (!tracks?.length) return;
  const startTrack = tracks[startIndex];
  if (isCurrent(startTrack) && state.context === context && state.queue.length >= tracks.length) { toggle(); return; }
  state.queue = tracks.slice();
  state.context = context;
  const indices = state.queue.map((_, i) => i);
  if (state.shuffle) {
    // En aleatorio la elegida suena primero y el resto se baraja.
    state.order = [startIndex, ...shuffled(indices.filter((i) => i !== startIndex))];
    load(0);
  } else {
    state.order = indices;
    load(startIndex);
  }
};
export const playTrack = (track, context = "") => playList([track], 0, context);

// Cola: «a continuación» va justo detrás de la actual; «al final» va antes de las sugerencias de la radio.
const enqueue = (track, where) => {
  if (!current()) { playTrack(track); return; }
  state.queue.push({ ...track, radio: false });
  const qi = state.queue.length - 1;
  let at = state.pos + 1;
  if (where === "end") {
    const firstRadio = upcoming().findIndex((i) => state.queue[i].radio);
    at = firstRadio >= 0 ? state.pos + 1 + firstRadio : state.order.length;
  }
  state.order.splice(at, 0, qi);
  paintQueue();
  preloadNext();
  save();
};
export const playNext = (track) => { enqueue(track, "next"); toast(`«${track.title}» sonará a continuación.`); };
export const addToQueue = (track) => { enqueue(track, "end"); toast(`«${track.title}» añadida a la cola.`); };
const removeAt = (p) => {
  if (p <= state.pos || p >= state.order.length) return;
  state.order.splice(p, 1);
  paintQueue();
  preloadNext();
  save();
  ensureRadio();
};
const moveUpcoming = (newUpcoming) => {
  state.order = [...state.order.slice(0, state.pos + 1), ...newUpcoming];
  paintQueue();
  preloadNext();
  save();
};
const jumpTo = (p) => { if (p >= 0 && p < state.order.length) load(p); };

export const toggle = () => {
  if (!current()) return;
  if (audio.paused) audio.play().catch(() => {}); else audio.pause();
};
const step = (dir) => {
  if (!state.order.length) return;
  if (dir < 0 && audio.currentTime > 3) { audio.currentTime = 0; return; }
  let p = state.pos + dir;
  if (p >= state.order.length) {
    if (state.repeat === "all") p = 0;
    else if (radioLoading) { radioLoading.then(() => { if (state.pos + 1 < state.order.length) load(state.pos + 1); else stopAtEnd(); }); return; }
    else { stopAtEnd(); return; }
  }
  if (p < 0) p = state.repeat === "all" ? state.order.length - 1 : 0;
  load(p);
};
const stopAtEnd = () => { audio.pause(); audio.currentTime = 0; };
export const next = () => step(1);
export const prev = () => step(-1);

// ---------- Radio: al acabar la cola sigue con canciones del mismo género de otras bandas ----------
let radioLoading = null;
const ensureRadio = () => {
  const t = current();
  if (!state.autoplay || state.repeat !== "off" || radioLoading || !t || t.demo) return;
  if (upcoming().length > 1) return;
  radioLoading = (async () => {
    try {
      const { tracks = [] } = await cached("/api/tracks", 300_000);
      const known = new Set(state.queue.filter(isReal).map((x) => Number(x.id)));
      const fresh = tracks.filter((x) => !known.has(Number(x.id)));
      const sameGenre = shuffled(fresh.filter((x) => x.genre && x.genre === t.genre));
      // Primero otras bandas del mismo género (para descubrir), luego el resto del catálogo.
      const picks = [...sameGenre.filter((x) => x.band_slug !== t.band_slug), ...sameGenre.filter((x) => x.band_slug === t.band_slug)];
      if (picks.length < 6) picks.push(...shuffled(fresh.filter((x) => !picks.includes(x))));
      const chosen = picks.slice(0, 10);
      if (!chosen.length) return;
      chosen.forEach((x) => { state.queue.push({ ...x, radio: true }); state.order.push(state.queue.length - 1); });
      paintQueue();
      save();
    } catch { /* sin conexión: la cola simplemente termina */ } finally { radioLoading = null; }
  })();
};
const setAutoplay = (on) => {
  state.autoplay = on;
  if (!on) {
    // Quita las sugerencias que aún no han sonado.
    state.order = [...state.order.slice(0, state.pos + 1), ...upcoming().filter((i) => !state.queue[i].radio)];
  }
  paintQueue();
  save();
  ensureRadio();
};

// ---------- Precarga de la siguiente canción (arranque instantáneo al cambiar) ----------
const preloader = new Audio();
preloader.preload = "auto";
preloader.muted = true;
let preloadedKey = "";
const nextTrack = () => {
  if (state.repeat === "one") return null;
  const p = state.pos + 1 < state.order.length ? state.pos + 1 : (state.repeat === "all" ? 0 : -1);
  return p >= 0 ? state.queue[indexAt(p)] : null;
};
// Se precarga cuando quedan menos de 45 s de la actual (o si la cola cambia en ese tramo).
const preloadNext = () => {
  const t = nextTrack();
  if (!t || t.demo || navigator.connection?.saveData) return;
  if (!Number.isFinite(audio.duration) || audio.duration - audio.currentTime > 45) return;
  const key = trackKey(t);
  if (key === preloadedKey) return;
  preloadedKey = key;
  preloader.src = urlFor(t);
  preloader.load();
};

// ---------- Estado de carga (indicador en el botón de reproducir) ----------
let loadingTimer = 0;
const setLoading = (on) => {
  clearTimeout(loadingTimer);
  if (on) loadingTimer = setTimeout(() => document.body.classList.add("gc-buffering"), 250);
  else document.body.classList.remove("gc-buffering");
};

audio.addEventListener("ended", () => {
  if (state.repeat === "one") { audio.currentTime = 0; audio.play(); return; }
  step(1);
});
audio.addEventListener("play", () => { paint(); emit(); });
audio.addEventListener("playing", () => { errorsInARow = 0; setLoading(false); });
audio.addEventListener("waiting", () => { if (!audio.paused) setLoading(true); });
audio.addEventListener("canplay", () => setLoading(false));
audio.addEventListener("pause", () => { setLoading(false); paint(); emit(); save(); });
audio.addEventListener("error", () => {
  setLoading(false);
  if (!current() || !audio.getAttribute("src")) return;
  errorsInARow += 1;
  if (errorsInARow >= 3) { toast("No conseguimos cargar las canciones. Revisa tu conexión y vuelve a intentarlo."); return; }
  toast("No se pudo cargar esta canción. Pasamos a la siguiente.");
  setTimeout(() => step(1), 800);
});
let lastSave = 0;
audio.addEventListener("timeupdate", () => {
  paintProgress();
  preloadNext();
  if (Date.now() - lastSave > 5000) { lastSave = Date.now(); save(); }
  if ("setPositionState" in (navigator.mediaSession || {}) && Number.isFinite(audio.duration)) {
    try { navigator.mediaSession.setPositionState({ duration: audio.duration, position: Math.min(audio.currentTime, audio.duration), playbackRate: 1 }); } catch { /* nada */ }
  }
});
audio.addEventListener("progress", () => paintProgress());
audio.addEventListener("loadedmetadata", () => paintProgress());

// ---------- Media Session: controles en la pantalla de bloqueo y auriculares ----------
const updateMediaSession = () => {
  const t = current();
  if (!t || !("mediaSession" in navigator)) return;
  const art = t.photoUrl ? new URL(t.photoUrl, location.href).href : null;
  navigator.mediaSession.metadata = new MediaMetadata({
    title: t.title, artist: t.band, album: state.context || "GrooveCave",
    artwork: art
      ? ["96x96", "256x256", "512x512"].map((sizes) => ({ src: art, sizes }))
      : [{ src: new URL("/assets/og-groovecave.png", location.href).href, sizes: "1200x630", type: "image/png" }]
  });
};
if ("mediaSession" in navigator) {
  const set = (action, fn) => { try { navigator.mediaSession.setActionHandler(action, fn); } catch { /* no soportado */ } };
  set("play", () => audio.play());
  set("pause", () => audio.pause());
  set("stop", () => { audio.pause(); audio.currentTime = 0; });
  set("previoustrack", prev);
  set("nexttrack", next);
  set("seekto", (e) => { if (Number.isFinite(e.seekTime)) audio.currentTime = e.seekTime; });
  set("seekbackward", (e) => { audio.currentTime = Math.max(0, audio.currentTime - (e.seekOffset || 10)); });
  set("seekforward", (e) => { audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + (e.seekOffset || 10)); });
}

// ---------- Favoritos ----------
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
  np: $("#np"), npArt: $("#npArt"), npGlow: $("#npGlow"), npTitle: $("#npTitle"), npArtist: $("#npArtist"), npPlay: $("#npPlay"), npPrev: $("#npPrev"), npNext: $("#npNext"),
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
  if ("mediaSession" in navigator) navigator.mediaSession.playbackState = t ? (playing ? "playing" : "paused") : "none";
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
  els.npContext.textContent = t.radio ? `Radio · ${t.genre || "GrooveCave"}` : (state.context ? `Desde ${state.context}` : "Reproduciendo");
  const key = trackKey(t);
  if (els.cover.dataset.key !== key) {
    els.cover.dataset.key = key;
    [els.cover, els.mCover, els.npArt, els.npGlow].forEach((box) => box.replaceChildren(...coverEl(t, { label: box === els.npArt ? t.title : "" }).childNodes));
  }
  document.title = `${playing ? "▶ " : ""}${t.title} · ${t.band}`;
  paintQueue();
  paintSupport(t);
};

const bufferedEnd = () => {
  const b = audio.buffered, c = audio.currentTime || 0;
  for (let i = 0; i < b.length; i++) if (b.start(i) <= c + 0.5 && b.end(i) >= c) return b.end(i);
  return c;
};
const paintProgress = () => {
  const d = Number.isFinite(audio.duration) ? audio.duration : 0;
  const c = audio.currentTime || 0;
  const pct = d ? `${(c / d) * 100}%` : "0%";
  const buf = d ? `${Math.min(100, (bufferedEnd() / d) * 100)}%` : "0%";
  [[els.seek, els.cur, els.dur], [els.npSeek, els.npCur, els.npDur]].forEach(([seek, cur, dur]) => {
    if (document.activeElement !== seek) { seek.max = String(d || 0); seek.value = String(c); }
    seek.style.setProperty("--pct", pct);
    seek.style.setProperty("--buf", buf);
    seek.setAttribute("aria-valuetext", `${fmtTime(c)} de ${fmtTime(d)}`);
    cur.textContent = fmtTime(c);
    dur.textContent = fmtTime(d);
  });
  els.mProgress.style.width = pct;
};

// ---------- Panel de la cola: actual, a continuación (con arrastrar y quitar), radio e historial ----------
const queueRow = (t, p, { editable = false, playedLabel = "" } = {}) => {
  const row = h("li", { class: `track-row q-row${p === state.pos ? " is-current" : ""}${t.radio ? " is-radio" : ""}`, "data-p": p, tabindex: "0",
    onclick: (e) => { if (!e.target.closest("button")) jumpTo(p); },
    onkeydown: (e) => { if (e.key === "Enter" && e.target === row) jumpTo(p); }
  },
  editable ? h("button", { class: "icon-btn q-grip", type: "button", "aria-label": `Mover «${t.title}». Usa las flechas arriba y abajo`, title: "Arrastra para reordenar" }, icon("grip")) : h("span", { class: "q-grip" }),
  coverEl(t),
  h("div", { class: "meta" }, h("strong", { text: t.title }), h("span", { text: [t.band, t.radio ? "Radio" : playedLabel].filter(Boolean).join(" · ") })),
  editable ? h("button", { class: "icon-btn q-remove", type: "button", "aria-label": `Quitar «${t.title}» de la cola`, onclick: () => removeAt(p) }, icon("x")) : h("span"));
  return row;
};

let dragging = false, repaintAfterDrag = false;
const paintQueue = () => {
  if (dragging) { repaintAfterDrag = true; return; }
  const list = els.npQueueList;
  const t = current();
  const parts = [];
  if (t) parts.push(h("li", { class: "q-head", text: "Sonando ahora" }), queueRow(t, state.pos));
  const next = upcoming();
  parts.push(h("li", { class: "q-head" }, h("span", { text: next.length ? "A continuación" : "No hay más canciones en la cola" }),
    h("label", { class: "q-auto", title: "Al acabar la cola sigue con música parecida de otras bandas" },
      h("input", { type: "checkbox", checked: state.autoplay, onchange: (e) => setAutoplay(e.target.checked) }), "Radio automática")));
  const upList = h("ol", { class: "tracklist q-upcoming" }, next.slice(0, 80).map((qi, k) => queueRow(state.queue[qi], state.pos + 1 + k, { editable: true })));
  parts.push(h("li", { class: "q-wrap" }, upList));
  const played = state.order.slice(Math.max(0, state.pos - 15), Math.max(0, state.pos)).map((qi, k, arr) => ({ qi, p: state.pos - arr.length + k })).reverse();
  if (played.length) parts.push(h("li", { class: "q-head", text: "Escuchadas" }), ...played.map(({ qi, p }) => queueRow(state.queue[qi], p, { playedLabel: "Escuchada" })));
  list.replaceChildren(...parts);
  enableDrag(upList);
};

// Reordenar arrastrando el asa (ratón y dedo) o con las flechas del teclado sobre el asa.
const enableDrag = (ol) => {
  const commit = () => moveUpcoming([...ol.children].map((li) => indexAt(Number(li.dataset.p))));
  ol.querySelectorAll(".q-grip").forEach((grip) => {
    grip.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      e.preventDefault();
      const li = grip.closest("li");
      const sibling = e.key === "ArrowUp" ? li.previousElementSibling : li.nextElementSibling;
      if (!sibling) return;
      const qi = indexAt(Number(li.dataset.p));
      if (e.key === "ArrowUp") sibling.before(li); else sibling.after(li);
      commit();
      const moved = [...els.npQueueList.querySelectorAll(".q-upcoming li")].find((x) => indexAt(Number(x.dataset.p)) === qi);
      moved?.querySelector(".q-grip")?.focus();
    });
    grip.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      const li = grip.closest("li");
      li.classList.add("is-dragging");
      dragging = true;
      const move = (ev) => {
        const rows = [...ol.children].filter((x) => x !== li);
        const after = rows.find((x) => { const r = x.getBoundingClientRect(); return ev.clientY < r.top + r.height / 2; });
        if (after) after.before(li); else ol.append(li);
        const box = els.npQueue.getBoundingClientRect();
        if (ev.clientY < box.top + 40) els.npQueue.scrollTop -= 12; else if (ev.clientY > box.bottom - 40) els.npQueue.scrollTop += 12;
      };
      // Se escucha en window: mover la fila en el DOM anula la captura del puntero.
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
        li.classList.remove("is-dragging");
        dragging = false;
        repaintAfterDrag = false;
        commit();
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
    });
  });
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
const openQueue = () => { openNow(); els.npQueue.classList.add("is-open"); els.npQueue.querySelector(".q-upcoming li, .q-row")?.scrollIntoView({ block: "nearest" }); };

const seekFrom = (input) => () => { audio.currentTime = Number(input.value); paintProgress(); };
const cycleRepeat = () => { state.repeat = { off: "all", all: "one", one: "off" }[state.repeat]; paint(); save(); ensureRadio(); toast({ off: "Repetición desactivada", all: "Repetir toda la cola", one: "Repetir esta canción" }[state.repeat]); };
const toggleShuffle = () => {
  state.shuffle = !state.shuffle;
  // Solo cambia lo que queda por sonar; lo escuchado y la actual no se tocan.
  const rest = upcoming();
  const manual = rest.filter((i) => !state.queue[i].radio);
  const radio = rest.filter((i) => state.queue[i].radio);
  moveUpcoming(state.shuffle ? [...shuffled(manual), ...radio] : [...manual.sort((a, b) => a - b), ...radio]);
  paint();
};

[els.play, els.mPlay, els.npPlay].forEach((b) => b.addEventListener("click", toggle));
[els.prev, els.npPrev].forEach((b) => b.addEventListener("click", prev));
[els.next, els.npNext].forEach((b) => b.addEventListener("click", next));
[els.shuffle, els.npShuffle].forEach((b) => b.addEventListener("click", toggleShuffle));
[els.repeat, els.npRepeat].forEach((b) => b.addEventListener("click", cycleRepeat));
[els.fav, els.mFav, els.npFav].forEach((b) => b.addEventListener("click", () => toggleFavorite(current())));
[els.seek, els.npSeek].forEach((s) => { s.addEventListener("input", seekFrom(s)); });
[els.cover, els.expand, els.mCover].forEach((b) => b.addEventListener("click", openNow));
els.mOpen.addEventListener("click", () => { if (!swiped) openNow(); });
els.npClose.addEventListener("click", closeNow);
els.npArtist.addEventListener("click", closeNow);
els.npSupport.addEventListener("click", closeNow);
els.queueBtn.addEventListener("click", () => (els.np.classList.contains("is-open") && els.npQueue.classList.contains("is-open") ? closeNow() : openQueue()));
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

// Minuto exacto al pasar el ratón o el dedo por la barra de progreso.
[els.seek, els.npSeek].forEach((seek) => {
  const tip = h("span", { class: "seek-tip", "aria-hidden": "true" });
  seek.parentElement.classList.add("has-tip");
  seek.parentElement.append(tip);
  const show = (e) => {
    const d = Number.isFinite(audio.duration) ? audio.duration : 0;
    if (!d) return;
    const r = seek.getBoundingClientRect();
    const x = Math.min(r.width, Math.max(0, e.clientX - r.left));
    tip.textContent = fmtTime((x / r.width) * d);
    tip.style.left = `${seek.offsetLeft + x}px`;
    tip.classList.add("is-on");
  };
  seek.addEventListener("pointermove", show);
  seek.addEventListener("pointerdown", show);
  ["pointerleave", "pointerup", "pointercancel"].forEach((ev) => seek.addEventListener(ev, () => tip.classList.remove("is-on")));
});

// Gestos en el móvil: deslizar el mini reproductor o la carátula a los lados cambia de canción;
// deslizar hacia abajo cierra la pantalla completa.
let swiped = false;
const swipeable = (el, { onDown, xOnly } = {}) => {
  let x0 = null, y0 = null, dx = 0, axis = "";
  el.addEventListener("touchstart", (e) => {
    if (els.npQueue.contains(e.target) || e.target.closest("input, .q-grip")) { x0 = null; return; }
    x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; dx = 0; axis = ""; swiped = false;
  }, { passive: true });
  el.addEventListener("touchmove", (e) => {
    if (x0 === null) return;
    dx = e.touches[0].clientX - x0;
    const dy = e.touches[0].clientY - y0;
    if (!axis && Math.hypot(dx, dy) > 10) axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
    if (axis === "x" && (!xOnly || xOnly.contains(e.target))) el.style.setProperty("--swipe", `${dx}px`);
  }, { passive: true });
  el.addEventListener("touchend", (e) => {
    if (x0 === null) return;
    const dy = e.changedTouches[0].clientY - y0;
    el.style.removeProperty("--swipe");
    if (axis === "x" && Math.abs(dx) > 60 && (!xOnly || xOnly.contains(e.target))) { swiped = true; setTimeout(() => { swiped = false; }, 300); if (dx < 0) next(); else prev(); }
    else if (axis === "y" && dy > 90 && onDown) onDown();
    x0 = null;
  });
};
swipeable(els.mini);
swipeable(els.np, { onDown: closeNow, xOnly: els.npArt.parentElement });

// Atajos de teclado
document.addEventListener("keydown", (e) => {
  const typing = /input|textarea|select/i.test(document.activeElement?.tagName || "") || document.activeElement?.isContentEditable;
  if (e.key === "Escape" && els.np.classList.contains("is-open")) { closeNow(); return; }
  if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.target.closest?.(".q-grip") && (e.key === "ArrowUp" || e.key === "ArrowDown")) return;
  if (e.code === "Space") { e.preventDefault(); toggle(); }
  else if (e.key === "ArrowRight" && e.shiftKey) next();
  else if (e.key === "ArrowLeft" && e.shiftKey) prev();
  else if (e.key === "ArrowRight") audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + 5);
  else if (e.key === "ArrowLeft") audio.currentTime = Math.max(0, audio.currentTime - 5);
  else if (e.key.toLowerCase() === "l") toggleFavorite(current());
  else if (e.key.toLowerCase() === "q") openQueue();
  else if (e.key.toLowerCase() === "s") toggleShuffle();
  else if (e.key.toLowerCase() === "r") cycleRepeat();
  else if (e.key.toLowerCase() === "m") { audio.muted = !audio.muted; paintVolume(); }
  else if (e.key === "/") { e.preventDefault(); navigate("/buscar"); setTimeout(() => $("#searchInput")?.focus(), 50); }
});

export const initPlayer = () => {
  restore();
  paintVolume();
  paint();
  L()?.trackPlays(audio, () => { const t = current(); return isReal(t) ? Number(t.id) : null; });
  L()?.onChange(() => { paint(); emit(); });
};
