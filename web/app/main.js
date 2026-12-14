// Arranque de la app: rutas, reproductor y estado del oyente.
import { route, render, enableLinks, invalidate, $ } from "./core.js";
import { initPlayer } from "./player.js";
import {
  homeView, searchView, genreView, bandView, libraryView, contestsView, shopView, eventsView, forBandsView, updateAccountChip
} from "./views.js";

// Datos del perfil ya renderizados por el servidor (al abrir /bandas/<nombre> directamente).
let initial = null;
try { initial = JSON.parse($("#gc-initial")?.textContent || "null"); } catch { initial = null; }

route("/", homeView);
route("/buscar", searchView);
route("/genero/:genre", genreView);
route("/bandas/:slug", (view, params) => {
  const data = initial && initial.band?.slug === params.slug ? initial : null;
  initial = null;
  return bandView(view, params, data);
});
route("/biblioteca", libraryView);
route("/concursos", contestsView);
route("/tienda", shopView);
route("/conciertos", eventsView);
route("/para-bandas", forBandsView);

enableLinks();
initPlayer();
render();
window.GrooveListener?.ready.then(updateAccountChip);
window.GrooveListener?.onChange(() => updateAccountChip());
window.addEventListener("gc:library-changed", () => { invalidate("/api/me"); import("./views.js").then((m) => m.paintSideLibrary()); });
