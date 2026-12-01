// Registro de bandas (emergentes con < 100.000 seguidores o independientes sin multinacional) y directorio.
(() => {
  const { el, api } = window.GrooveArena || {};
  if (!el) return;

  const form = document.getElementById("bandSignupForm");
  const message = document.getElementById("bandSignupMessage");
  const directory = document.getElementById("bandDirectory");
  const filter = document.getElementById("bandGenreFilter");

  const loadDirectory = async () => {
    if (!directory) return;
    try {
      const genre = filter?.value;
      const { bands } = await api(`/api/bands${genre ? `?genre=${encodeURIComponent(genre)}` : ""}`);
      if (!bands.length) {
        directory.replaceChildren(el("p", { class: "arena-empty", text: genre ? "Aún no hay bandas de este género." : "Las primeras bandas aparecerán aquí en cuanto las aprobemos." }));
        return;
      }
      directory.replaceChildren(...bands.map((band) => el("article", { class: "band-card" },
        el("a", { class: "band-card-head", href: `/bandas/${encodeURIComponent(band.slug)}` },
          band.photoUrl
            ? el("img", { class: "band-thumb", src: band.photoUrl, alt: "", loading: "lazy", width: "56", height: "56" })
            : el("span", { class: "band-thumb band-thumb-empty", "aria-hidden": "true", text: band.name.slice(0, 1).toUpperCase() }),
          el("h3", { text: band.name })),
        el("p", { class: "meta", text: [band.genre, band.city].filter(Boolean).join(" · ") }),
        band.bio ? el("p", { class: "band-bio", text: band.bio }) : null,
        el("p", { class: "band-followers", text: `${band.eligibility === "independiente" ? "Independiente · " : ""}${band.followers_count.toLocaleString("es-ES")} seguidores${["spotify", "deezer"].includes(band.followers_source) ? " · verificado" : ""}` }),
        el("div", { class: "band-links" },
          el("a", { href: `/bandas/${encodeURIComponent(band.slug)}`, text: "Ver perfil" }),
          band.spotify_url ? el("a", { href: band.spotify_url, target: "_blank", rel: "noopener", text: "Spotify" }) : null,
          band.other_url ? el("a", { href: band.other_url, target: "_blank", rel: "noopener", text: "Más música" }) : null)
      )));
    } catch (error) {
      directory.replaceChildren(el("p", { class: "arena-empty", text: error.status === 503 ? "El directorio se activará muy pronto." : error.message }));
    }
  };
  filter?.addEventListener("change", loadDirectory);

  // Pista en vivo del criterio mientras se rellena el formulario.
  const status = document.getElementById("labelStatus");
  const labelWrap = document.getElementById("labelNameWrap");
  const hint = document.getElementById("eligibilityHint");
  const updateHint = () => {
    if (!form || !status) return;
    labelWrap.hidden = status.value === "autogestion";
    const followers = Number(form.elements.followers.value || 0);
    if (followers >= 100000 && status.value === "multinacional") hint.textContent = "Con más de 100.000 seguidores y contrato con una multinacional no podéis entrar en GrooveCave.";
    else if (followers >= 100000) hint.textContent = "Tenéis más de 100.000 seguidores: podéis entrar como banda independiente. Verificaremos que vuestros discos no salen con una multinacional.";
    else hint.textContent = "";
  };
  status?.addEventListener("change", updateHint);
  form?.elements.followers?.addEventListener("input", updateHint);
  updateHint();
  loadDirectory();

  form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const data = new FormData(form);
    const payload = {
      name: String(data.get("name") || "").trim(),
      genre: String(data.get("genre") || ""),
      city: String(data.get("city") || "").trim(),
      bio: String(data.get("bio") || "").trim(),
      email: String(data.get("email") || "").trim(),
      spotifyUrl: String(data.get("spotifyUrl") || "").trim(),
      deezerUrl: String(data.get("deezerUrl") || "").trim(),
      labelStatus: String(data.get("labelStatus") || ""),
      labelName: String(data.get("labelName") || "").trim(),
      otherUrl: String(data.get("otherUrl") || "").trim(),
      followers: Number(data.get("followers")),
      consent: data.get("consent") === "on",
      turnstileToken: String(data.get("cf-turnstile-response") || ""),
      website: String(data.get("website") || "")
    };
    if (payload.followers >= 100000 && payload.labelStatus === "multinacional") {
      message.textContent = "Con más de 100.000 seguidores solo pueden entrar bandas sin contrato con una multinacional.";
      return;
    }
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    button.textContent = "Enviando…";
    message.textContent = "";
    try {
      const result = await window.GrooveArena.postJson("/api/bands", payload);
      form.reset();
      const how = { deezer: " Hemos verificado vuestros datos en Deezer.", spotify: " Hemos verificado vuestros seguidores en Spotify." }[result.verifiedWith] || "";
      message.textContent = `¡Solicitud recibida!${how} Te escribiremos con tu clave de banda cuando la aprobemos.`;
    } catch (error) {
      message.textContent = error.message;
    } finally {
      window.turnstile?.reset(form.querySelector(".cf-turnstile"));
      button.disabled = false;
      button.textContent = "Enviar solicitud";
    }
  });
})();
