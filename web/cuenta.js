// Página «Mi cuenta»: acceso, registro y biblioteca del oyente (favoritos, listas y bandas seguidas).
(() => {
  const L = window.GrooveListener;
  const $ = (id) => document.getElementById(id);
  const el = (tag, props = {}, ...children) => {
    const node = document.createElement(tag);
    Object.entries(props).forEach(([k, v]) => {
      if (v === undefined || v === null || v === false) return;
      if (k === "text") node.textContent = v;
      else if (k === "class") node.className = v;
      else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v);
    });
    children.flat().forEach((c) => c != null && node.append(c));
    return node;
  };

  // Reproductor con cola para la biblioteca.
  const audio = $("libraryAudio");
  let queue = [];
  let position = -1;
  const play = (list, index) => {
    queue = list;
    position = index;
    const track = queue[position];
    if (!track) return;
    $("libraryPlayer").hidden = false;
    $("nowPlaying").textContent = `Sonando: ${track.title} · ${track.band}`;
    audio.src = track.audioUrl;
    audio.play().catch(() => {});
  };
  audio.addEventListener("ended", () => { if (position + 1 < queue.length) play(queue, position + 1); });
  L.trackPlays(audio, () => queue[position]?.id ?? null);

  const trackRow = (list, index, extra) => {
    const track = list[index];
    return el("li", { class: "lib-track" },
      el("button", { type: "button", class: "lib-play", "aria-label": `Reproducir ${track.title}`, text: "▶", onclick: () => play(list, index) }),
      el("span", { class: "lib-track-text" }, el("strong", { text: track.title }), el("a", { href: `/bandas/${encodeURIComponent(track.band_slug)}`, text: track.band })),
      extra);
  };

  const render = async () => {
    const data = await L.request("/api/me/library");
    $("hello").textContent = `Hola, ${data.listener.displayName}`;
    $("accountEmail").textContent = `Sesión iniciada como ${data.listener.email}`;

    $("favList").replaceChildren(...(data.favorites.length
      ? data.favorites.map((_, i) => trackRow(data.favorites, i, el("button", { type: "button", class: "track-fav is-on", "data-fav": data.favorites[i].id, "aria-pressed": "true", text: "♥" })))
      : [el("li", { class: "arena-empty", text: "Pulsa ♡ en cualquier canción para guardarla aquí." })]));

    $("playlists").replaceChildren(...(data.playlists.length ? data.playlists.map((playlist) => {
      const body = el("ul", { class: "lib-tracks" }, ...(playlist.tracks.length
        ? playlist.tracks.map((_, i) => trackRow(playlist.tracks, i, el("button", {
            type: "button", class: "track-add", "aria-label": "Quitar de la lista", text: "✕",
            onclick: async () => { await L.request(`/api/me/playlists/${playlist.id}`, { action: "remove", trackId: playlist.tracks[i].id }); render(); }
          })))
        : [el("li", { class: "arena-empty", text: "Añade canciones con el botón ＋ desde el perfil de una banda." })]));
      return el("details", { class: "lib-playlist", open: data.playlists.length === 1 },
        el("summary", {}, el("strong", { text: playlist.title }), el("span", { text: ` · ${playlist.tracks.length} ${playlist.tracks.length === 1 ? "canción" : "canciones"}` })),
        el("div", { class: "portal-actions" },
          playlist.tracks.length ? el("button", { type: "button", class: "button button-small button-primary", text: "▶ Reproducir", onclick: () => play(playlist.tracks, 0) }) : null,
          el("button", { type: "button", class: "button button-small button-dark", text: "Renombrar", onclick: async () => {
            const title = prompt("Nuevo nombre de la lista", playlist.title);
            if (title && title.trim()) { await L.request(`/api/me/playlists/${playlist.id}`, { action: "rename", title: title.trim() }); render(); }
          } }),
          el("button", { type: "button", class: "button button-small button-dark", text: "Borrar", onclick: async () => {
            if (confirm(`¿Borrar la lista «${playlist.title}»?`)) { await L.request(`/api/me/playlists/${playlist.id}`, { action: "delete" }); render(); }
          } })),
        body);
    }) : [el("p", { class: "arena-empty", text: "Todavía no tienes listas." })]));

    $("followList").replaceChildren(...(data.follows.length ? data.follows.map((band) => el("article", { class: "band-card" },
      el("a", { class: "band-card-head", href: `/bandas/${encodeURIComponent(band.slug)}` },
        band.photoUrl ? el("img", { class: "band-thumb", src: band.photoUrl, alt: "" }) : el("span", { class: "band-thumb band-thumb-empty", text: band.name[0].toUpperCase() }),
        el("h3", { text: band.name })),
      el("p", { class: "meta", text: [band.genre, band.city].filter(Boolean).join(" · ") })))
      : [el("p", { class: "arena-empty", text: "Pulsa «Seguir» en el perfil de una banda para tenerla aquí." })]));
    L.sync();
  };

  const showMember = async () => {
    $("guest").hidden = true;
    $("member").hidden = false;
    await render();
  };

  // Enlace de recuperación: cuenta.html?reset=<token>
  const resetToken = new URLSearchParams(location.search).get("reset");
  if (resetToken) {
    $("resetPanel").hidden = false;
    $("guest").hidden = true;
    $("resetForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!event.target.reportValidity()) return;
      try {
        await L.request("/api/me/reset", { token: resetToken, password: event.target.elements.password.value });
        history.replaceState(null, "", "cuenta.html");
        $("resetPanel").hidden = true;
        await L.load();
        await showMember();
        L.toast("Contraseña cambiada. Se han cerrado tus otras sesiones.");
      } catch (error) {
        $("resetMessage").textContent = error.message;
      }
    });
  } else {
    L.ready.then((me) => { if (me) showMember(); });
  }

  $("forgotForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!event.target.reportValidity()) return;
    try {
      const result = await L.request("/api/me/forgot", { email: event.target.elements.email.value });
      $("forgotMessage").textContent = result.emailEnabled
        ? "Si hay una cuenta con ese email, te hemos enviado un enlace (revisa también el spam)."
        : "Escríbenos al email de contacto que aparece en el aviso legal y te ayudaremos a recuperar tu cuenta.";
    } catch (error) {
      $("forgotMessage").textContent = error.message;
    }
  });
  // Solo se vuelve a pintar cuando cambia la biblioteca (no en cada sincronización, que provocaría un bucle).
  window.addEventListener("gc:library-changed", () => { if (!$("member").hidden) render().catch(() => {}); });

  const submit = (form, path, messageId, build) => form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      await L.request(path, build(new FormData(form)));
      await L.load();
      await showMember();
    } catch (error) {
      $(messageId).textContent = error.message;
      if (window.turnstile && form.querySelector(".cf-turnstile")) window.turnstile.reset(form.querySelector(".cf-turnstile"));
    } finally {
      button.disabled = false;
    }
  });
  submit($("loginForm"), "/api/me/login", "loginMessage", (d) => ({ email: d.get("email"), password: d.get("password") }));
  submit($("registerForm"), "/api/me/register", "registerMessage", (d) => ({
    displayName: d.get("displayName"), email: d.get("email"), password: d.get("password"),
    consent: d.get("consent") === "on", turnstileToken: d.get("cf-turnstile-response") || ""
  }));

  $("newPlaylist").addEventListener("submit", async (event) => {
    event.preventDefault();
    const title = event.target.elements.title.value.trim();
    if (!title) return;
    try { await L.request("/api/me/playlists", { title }); event.target.reset(); await L.load(); await render(); }
    catch (error) { L.toast(error.message); }
  });
  $("logout").addEventListener("click", async () => { await L.request("/api/me/logout", {}); location.reload(); });
  $("deleteForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!confirm("¿Seguro? Se borrará tu cuenta y toda tu biblioteca.")) return;
    try { await L.request("/api/me/delete", { password: event.target.elements.password.value }); location.href = "index.html"; }
    catch (error) { $("accountMessage").textContent = error.message; }
  });
})();
