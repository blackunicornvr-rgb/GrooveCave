// Cuenta de oyente en el navegador: sesión, favoritos, seguir bandas, listas, compras y conteo de escuchas.
// Se conecta solo a los botones con data-fav, data-add, data-follow y data-buy de cualquier página.
window.GrooveListener = (() => {
  let me = null;
  const listeners = new Set();

  const request = async (path, body) => {
    const response = await fetch(path, body === undefined
      ? { credentials: "same-origin" }
      : { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data.error || "No se pudo completar la acción.");
      error.status = response.status;
      throw error;
    }
    return data;
  };

  // Aviso breve en pantalla.
  let toastTimer;
  const toast = (text, link) => {
    let box = document.getElementById("gcToast");
    if (!box) {
      box = document.createElement("div");
      box.id = "gcToast";
      box.className = "gc-toast";
      box.setAttribute("role", "status");
      document.body.append(box);
    }
    box.replaceChildren(document.createTextNode(text));
    if (link) {
      const a = document.createElement("a");
      a.href = link.href;
      a.textContent = link.text;
      box.append(" ", a);
    }
    box.classList.add("is-visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => box.classList.remove("is-visible"), 4000);
  };

  const needLogin = () => toast("Crea una cuenta gratis o inicia sesión para guardar tu música.", { href: "/cuenta.html", text: "Entrar" });

  const sync = () => {
    document.querySelectorAll("[data-fav]").forEach((button) => {
      const on = Boolean(me?.favorites.includes(Number(button.dataset.fav)));
      button.setAttribute("aria-pressed", String(on));
      button.textContent = on ? "♥" : "♡";
      button.classList.toggle("is-on", on);
    });
    document.querySelectorAll("[data-follow]").forEach((button) => {
      const on = Boolean(me?.follows.includes(Number(button.dataset.follow)));
      button.setAttribute("aria-pressed", String(on));
      button.textContent = on ? "✓ Siguiendo" : "Seguir";
    });
    document.querySelectorAll("[data-account-link]").forEach((link) => {
      link.textContent = me?.listener ? me.listener.displayName.split(" ")[0] : "Mi cuenta";
    });
    listeners.forEach((fn) => fn(me));
  };

  const load = async () => {
    try {
      const data = await request("/api/me");
      me = data.listener ? data : null;
    } catch {
      me = null;
    }
    sync();
    return me;
  };
  const ready = load();

  const setFavorite = async (trackId, on) => {
    if (!me) { needLogin(); return false; }
    await request("/api/me/favorite", { trackId, on });
    me.favorites = on ? [...new Set([...me.favorites, trackId])] : me.favorites.filter((id) => id !== trackId);
    sync();
    window.dispatchEvent(new CustomEvent("gc:library-changed"));
    toast(on ? "Añadida a tus favoritos." : "Quitada de tus favoritos.");
    return true;
  };

  const setFollow = async (bandId, on) => {
    if (!me) { needLogin(); return; }
    const result = await request("/api/me/follow", { bandId, on });
    me.follows = on ? [...new Set([...me.follows, bandId])] : me.follows.filter((id) => id !== bandId);
    document.querySelectorAll("[data-groove-followers]").forEach((el) => { el.textContent = result.followers; });
    sync();
    window.dispatchEvent(new CustomEvent("gc:library-changed"));
  };

  // Menú para elegir lista (o crear una nueva) al pulsar «＋».
  const addToPlaylist = async (trackId, anchor) => {
    if (!me) { needLogin(); return; }
    document.getElementById("gcPlaylistMenu")?.remove();
    const menu = document.createElement("div");
    menu.id = "gcPlaylistMenu";
    menu.className = "gc-menu";
    menu.setAttribute("role", "dialog");
    menu.setAttribute("aria-label", "Añadir a una lista");
    const title = document.createElement("p");
    title.textContent = "Añadir a…";
    menu.append(title);
    me.playlists.forEach((playlist) => {
      const button = document.createElement("button");
      button.type = "button";
      const inside = playlist.tracks.includes(trackId);
      button.textContent = `${inside ? "✓ " : ""}${playlist.title}`;
      button.disabled = inside;
      button.addEventListener("click", async () => {
        await request(`/api/me/playlists/${playlist.id}`, { action: "add", trackId });
        playlist.tracks.push(trackId);
        menu.remove();
        toast(`Añadida a «${playlist.title}».`);
      });
      menu.append(button);
    });
    const form = document.createElement("form");
    const input = document.createElement("input");
    input.placeholder = "Nueva lista…";
    input.maxLength = 80;
    input.setAttribute("aria-label", "Nombre de la nueva lista");
    const create = document.createElement("button");
    create.type = "submit";
    create.textContent = "Crear";
    form.append(input, create);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!input.value.trim()) return;
      try {
        const result = await request("/api/me/playlists", { title: input.value.trim(), trackId });
        me.playlists.unshift({ id: result.id, title: input.value.trim(), tracks: [trackId] });
        menu.remove();
        toast(`Lista «${input.value.trim()}» creada.`);
      } catch (error) { toast(error.message); }
    });
    menu.append(form);
    document.body.append(menu);
    const rect = anchor.getBoundingClientRect();
    menu.style.top = `${Math.min(window.scrollY + rect.bottom + 6, window.scrollY + window.innerHeight - menu.offsetHeight - 12)}px`;
    menu.style.left = `${Math.max(12, Math.min(rect.right - menu.offsetWidth, window.innerWidth - menu.offsetWidth - 12))}px`;
    setTimeout(() => document.addEventListener("click", function close(event) {
      if (!menu.contains(event.target)) { menu.remove(); document.removeEventListener("click", close); }
    }), 0);
    input.focus();
  };

  const buy = async (productId, button) => {
    if (button) button.disabled = true;
    try {
      const result = await request("/api/shop/checkout", { productId, quantity: 1 });
      if (result.external) window.open(result.url, "_blank", "noopener");
      else window.location.href = result.url;
    } catch (error) {
      toast(error.message);
    } finally {
      if (button) button.disabled = false;
    }
  };

  // Cuenta una escucha tras 30 segundos (o al terminar si la canción es más corta). Una vez por carga de canción.
  const trackPlays = (audio, currentTrackId) => {
    let counted = null;
    const send = () => {
      const id = currentTrackId();
      if (!id || counted === audio.currentSrc) return;
      counted = audio.currentSrc;
      request("/api/stats/play", { trackId: id }).catch(() => {});
    };
    audio.addEventListener("timeupdate", () => { if (audio.currentTime >= 30) send(); });
    audio.addEventListener("ended", send);
  };

  document.addEventListener("click", (event) => {
    const fav = event.target.closest("[data-fav]");
    if (fav) { setFavorite(Number(fav.dataset.fav), fav.getAttribute("aria-pressed") !== "true").catch((e) => toast(e.message)); return; }
    const add = event.target.closest("[data-add]");
    if (add) { event.stopPropagation(); addToPlaylist(Number(add.dataset.add), add).catch((e) => toast(e.message)); return; }
    const follow = event.target.closest("[data-follow]");
    if (follow) { setFollow(Number(follow.dataset.follow), follow.getAttribute("aria-pressed") !== "true").catch((e) => toast(e.message)); return; }
    const buyButton = event.target.closest("[data-buy]");
    if (buyButton) buy(Number(buyButton.dataset.buy), buyButton);
  });

  return {
    ready, load, request, toast, sync, setFavorite, setFollow, buy, trackPlays,
    get me() { return me; },
    onChange: (fn) => { listeners.add(fn); fn(me); }
  };
})();
