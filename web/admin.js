// Panel de administración de GrooveCave. Todas las llamadas usan el token en la cabecera Authorization.
(() => {
  const { el, fmtDate } = window.GrooveArena;
  const STORAGE = "gc-admin-token";
  const $ = (id) => document.getElementById(id);
  let token = "";

  const request = async (method, path, body) => {
    const response = await fetch(`/api/admin/${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) { const error = new Error(data.error || "Error"); error.status = response.status; throw error; }
    return data;
  };
  const toUtc = (value) => (value ? new Date(value).toISOString().slice(0, 16) : null);
  const say = (text) => { $("adminMessage").textContent = text; };
  const act = (method, path, body, done = "Hecho.") => async () => {
    try {
      const result = await request(method, path, body);
      say(result.reason ? `${done} ${result.reason}` : done);
      if (result.bandKey) {
        $("newKey").hidden = false;
        $("newKeyFor").textContent = result.emailed
          ? `Enviada automáticamente por email a ${result.contactEmail}. Te la mostramos por si acaso.`
          : `Para: ${result.contactEmail}. El email automático no está configurado: envíasela tú.`;
        $("newKeyValue").textContent = result.bandKey;
        $("newKey").scrollIntoView({ behavior: "smooth" });
      }
      await load();
    } catch (error) { say(error.message); }
  };

  // El audio pendiente solo se sirve con el token, así que se descarga como blob para escucharlo.
  const preview = (url) => {
    const audio = el("audio", { controls: true, class: "entry-audio" });
    const button = el("button", { type: "button", class: "button button-small button-dark", text: "▶ Escuchar", onclick: async () => {
      button.disabled = true;
      try {
        const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
        if (!response.ok) throw new Error("No se pudo cargar el audio.");
        audio.src = URL.createObjectURL(await response.blob());
        button.replaceWith(audio);
        audio.play().catch(() => {});
      } catch (error) { say(error.message); button.disabled = false; }
    } });
    return button;
  };
  const reviewButtons = (path, extra = {}) => el("div", { class: "portal-actions" },
    el("button", { type: "button", class: "button button-small button-primary", text: "Aprobar", onclick: () => act("POST", path, { action: "approve", ...extra() }, "Aprobado.")() }),
    el("button", { type: "button", class: "button button-small button-dark", text: "Rechazar", onclick: act("POST", path, { action: "reject" }, "Rechazado.") }));
  const empty = (text) => el("li", { class: "arena-empty", text });

  const renderPending = (data) => {
    const ELIGIBILITY = { emergente: ["approved", "Emergente (<100.000)"], independiente: ["approved", "Independiente (sin multinacional)"], no_elegible: ["rejected", "No cumple el criterio"] };
    const LABEL_STATUS = { autogestion: "Autogestionada", indie: "Sello independiente", multinacional: "Multinacional" };
    const verificationView = (band) => {
      let report = {};
      try { report = JSON.parse(band.verification || "{}"); } catch { /* informe ilegible */ }
      const lines = [];
      (report.sources || []).forEach((source) => {
        if (source.source === "deezer") lines.push(`Deezer (${source.matchedBy === "enlace" ? "por su enlace" : "por nombre"}): ${Number(source.fans || 0).toLocaleString("es-ES")} fans · sellos: ${source.labels?.length ? source.labels.join(", ") : "sin datos"}`);
        if (source.source === "spotify") lines.push(`Spotify: ${Number(source.followers).toLocaleString("es-ES")} seguidores`);
      });
      (report.notes || []).forEach((note) => lines.push(`⚠️ ${note}`));
      if (report.decision) lines.push(`Resultado: ${report.decision}`);
      return el("div", { class: "verification" }, lines.map((line) => el("p", { text: line })));
    };
    $("pendingBands").replaceChildren(...(data.bands.length ? data.bands.map((band) => {
      const followers = el("input", { type: "number", min: "0", value: band.followers_count, "aria-label": "Seguidores comprobados" });
      const [pillClass, pillText] = ELIGIBILITY[band.eligibility] || ["pending", band.eligibility];
      return el("li", { class: "portal-item" },
        el("header", {}, el("strong", { text: `${band.name} · ${band.genre}` }), el("span", { class: `pill ${pillClass}`, text: pillText })),
        el("p", { text: `${band.followers_count.toLocaleString("es-ES")} seguidores (${band.followers_source}; declarados: ${Number(band.followers_declared || 0).toLocaleString("es-ES")}) · ${LABEL_STATUS[band.label_status] || band.label_status}${band.label_name ? `: ${band.label_name}` : ""}` }),
        verificationView(band),
        el("div", { class: "portal-actions" }, el("button", { type: "button", class: "button button-small button-dark", text: "↻ Volver a verificar", onclick: act("POST", `bands/${band.id}`, { action: "reverify" }, "Verificación actualizada.") })),
        el("p", { text: [band.city, band.contact_email, fmtDate(band.created_at)].filter(Boolean).join(" · ") }),
        band.bio ? el("p", { text: band.bio }) : null,
        el("p", {}, band.spotify_url ? el("a", { href: band.spotify_url, target: "_blank", rel: "noopener", class: "inline-link", text: "Spotify" }) : null, " ",
          band.deezer_url ? el("a", { href: band.deezer_url, target: "_blank", rel: "noopener", class: "inline-link", text: "Deezer" }) : null, " ", band.other_url ? el("a", { href: band.other_url, target: "_blank", rel: "noopener", class: "inline-link", text: "Otro enlace" }) : null),
        el("label", { class: "portal-actions" }, "Seguidores comprobados: ", followers),
        reviewButtons(`bands/${band.id}`, () => ({ followers: followers.value })));
    }) : [empty("No hay bandas pendientes.")]));

    $("pendingTracks").replaceChildren(...(data.tracks.length ? data.tracks.map((track) => el("li", { class: "portal-item" },
      el("header", {}, el("strong", { text: `${track.title} — ${track.band}` }), el("span", { class: "pill", text: track.genre })),
      preview(track.audioUrl), reviewButtons(`tracks/${track.id}`, () => ({})))) : [empty("No hay canciones pendientes.")]));

    $("pendingAi").replaceChildren(...(data.aiSongs.length ? data.aiSongs.map((song) => el("li", { class: "portal-item" },
      el("header", {}, el("strong", { text: `${song.title} — ${song.creator_name}` }), el("span", { class: "pill", text: `${song.contest} · ${song.genre}` })),
      el("p", { text: `${song.ai_tool} · ${song.creator_email}` }), song.notes ? el("p", { text: song.notes }) : null,
      preview(song.audioUrl), reviewButtons(`ai-songs/${song.id}`, () => ({})))) : [empty("No hay canciones IA pendientes.")]));

    $("applications").replaceChildren(...(data.applications.length ? data.applications.map((app) => {
      const date = el("input", { type: "datetime-local", "aria-label": "Fecha del directo" });
      const venue = el("input", { type: "text", maxlength: "160", placeholder: "Sala y ciudad", "aria-label": "Lugar" });
      return el("li", { class: "portal-item" },
        el("header", {}, el("strong", { text: `${app.band} (${app.genre})` }), el("span", { class: "pill", text: app.contest })),
        app.message ? el("p", { text: app.message }) : null,
        el("div", { class: "portal-actions" }, date, venue,
          el("button", { type: "button", class: "button button-small button-primary", text: "Asignar directo", onclick: () => act("POST", `contests/${app.contest_id}/performance`, { bandId: app.band_id, eventDate: toUtc(date.value), venue: venue.value }, "Banda asignada.")() })));
    }) : [empty("No hay solicitudes.")]));
  };

  const renderContests = ({ contests }) => {
    $("contestList").replaceChildren(...(contests.length ? contests.map((contest) => el("li", { class: "portal-item" },
      el("header", {}, el("strong", { text: `${contest.title}${contest.genre ? ` · ${contest.genre}` : ""}` }), el("span", { class: `pill ${contest.status === "closed" ? "approved" : "pending"}`, text: contest.status === "closed" ? "Cerrado" : "Abierto" })),
      el("p", { text: `${contest.type === "ai_song" ? "Canción IA" : "Banda del Mes"} · ${contest.entries} entradas · ${fmtDate(contest.opens_at)} → ${fmtDate(contest.closes_at)}` }),
      contest.status !== "closed" ? el("div", { class: "portal-actions" }, el("button", { type: "button", class: "button button-small button-primary", text: "Cerrar y calcular ganadoras", onclick: () => {
        if (confirm(`¿Cerrar «${contest.title}»? No se podrá reabrir.`)) act("POST", `contests/${contest.id}/close`, undefined, "Concurso cerrado.")();
      } })) : null)) : [empty("Aún no hay concursos.")]));
  };

  const renderWaitlist = ({ waitlist }) => {
    $("waitlist").replaceChildren(...(waitlist.length ? waitlist.map((row) => el("li", { class: "portal-item" },
      el("header", {}, el("strong", { text: `${row.name} · ${row.email}` }), el("span", { class: "pill", text: row.role })),
      row.message ? el("p", { text: row.message }) : null, el("p", { text: fmtDate(row.created_at) }))) : [empty("Sin solicitudes todavía.")]));
  };

  const euros = (cents) => new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" }).format((cents || 0) / 100);
  const renderShop = (shop) => {
    $("shopStatus").textContent = shop.checkout
      ? "Pagos con Stripe activos. Paga a cada banda por transferencia y márcalo aquí."
      : "Stripe no está configurado: los botones «Comprar» usan el enlace externo de cada banda.";
    $("owedList").replaceChildren(...(shop.owed.length ? shop.owed.map((row) => el("li", { class: "portal-item" },
      el("header", {}, el("strong", { text: row.name }), el("span", { class: "pill pending", text: euros(row.owed_cents) })),
      el("p", { text: `${row.orders} pedidos · comisión GrooveCave ${euros(row.commission_cents)} · ${row.contact_email}` }))) : [empty("No se debe nada.")]));
    $("ordersList").replaceChildren(...(shop.orders.length ? shop.orders.map((order) => el("li", { class: "portal-item" },
      el("header", {}, el("strong", { text: `#${order.id} · ${order.quantity} × ${order.product} (${order.band})` }), el("span", { class: `pill ${order.payout_status === "paid" ? "approved" : "pending"}`, text: order.payout_status === "paid" ? "Banda pagada" : "Banda por pagar" })),
      el("p", { text: `${euros(order.amount_cents)} · para la banda ${euros(order.amount_cents - order.commission_cents)} · ${order.status === "shipped" ? `enviado${order.tracking ? ` (${order.tracking})` : ""}` : "sin enviar"} · ${order.buyer_email || ""} · ${fmtDate(order.paid_at)}` }),
      order.payout_status === "pending" ? el("div", { class: "portal-actions" }, el("button", { type: "button", class: "button button-small button-primary", text: "Marcar pagado a la banda", onclick: act("POST", `orders/${order.id}`, { action: "payout" }, "Pago registrado.") })) : null)) : [empty("Sin pedidos todavía.")]));
    $("productsAdmin").replaceChildren(...(shop.products.length ? shop.products.map((product) => el("li", { class: "portal-item" },
      el("header", {}, el("strong", { text: `${product.title} · ${euros(product.price_cents)} (${product.band})` }), el("span", { class: `pill ${product.status === "active" ? "approved" : product.status === "blocked" ? "rejected" : "pending"}`, text: product.status })),
      product.imageUrl ? el("img", { class: "product-thumb", src: product.imageUrl, alt: "" }) : null,
      el("div", { class: "portal-actions" }, product.status === "blocked"
        ? el("button", { type: "button", class: "button button-small button-dark", text: "Desbloquear", onclick: act("POST", `products/${product.id}`, { action: "unblock" }, "Desbloqueado (queda oculto).") })
        : el("button", { type: "button", class: "button button-small button-dark", text: "Retirar de la tienda", onclick: act("POST", `products/${product.id}`, { action: "block" }, "Producto retirado.") })))) : [empty("Ninguna banda vende nada aún.")]));
  };

  const fmtWhen = (sql) => sql ? new Date(`${sql.replace(" ", "T")}Z`).toLocaleString("es-ES", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
  const renderTickets = (data) => {
    if (!data) { $("ticketsStatus").textContent = "No se pudieron cargar las entradas. ¿Has aplicado la migración db/migrations/0008_entradas.sql en D1?"; return; }
    $("ticketsStatus").textContent = data.checkout
      ? `Venta con Stripe activa. Comisión de entradas: ${data.commissionPercent}% (la paga la banda). Paga a cada banda después del concierto y márcalo aquí.`
      : "Stripe no está configurado: «Comprar entradas» usa el enlace externo de cada concierto.";
    $("ticketsOwed").replaceChildren(...(data.owed.length ? data.owed.map((row) => el("li", { class: "portal-item" },
      el("header", {}, el("strong", { text: row.name }), el("span", { class: "pill pending", text: euros(row.owed_cents) })),
      el("p", { text: `${row.orders} pedidos · comisión GrooveCave ${euros(row.commission_cents)} · ${row.contact_email}` }))) : [empty("No se debe nada.")]));
    const STATUS = { active: "approved", hidden: "pending", cancelled: "rejected", blocked: "rejected" };
    $("eventsAdmin").replaceChildren(...(data.events.length ? data.events.map((e) => el("li", { class: "portal-item" },
      el("header", {}, el("strong", { text: `${e.band} · ${e.title}` }), el("span", { class: `pill ${STATUS[e.status]}`, text: e.status })),
      el("p", { text: `${fmtWhen(e.starts_at)} · ${e.venue}, ${e.city} · ${euros(e.price_cents)} · ${e.sold}/${e.capacity} vendidas o reservadas · ${e.checked_in} dentro` }),
      el("div", { class: "portal-actions" },
        e.status === "blocked" ? el("button", { type: "button", class: "button button-small button-dark", text: "Desbloquear", onclick: act("POST", `events/${e.id}`, { action: "unblock" }, "Desbloqueado (queda oculto).") }) : null,
        ["active", "hidden"].includes(e.status) ? el("button", { type: "button", class: "button button-small button-dark", text: "Retirar", onclick: act("POST", `events/${e.id}`, { action: "block" }, "Concierto retirado.") }) : null,
        e.paid_orders ? el("button", { type: "button", class: "button button-small button-primary", text: `Cancelar y reembolsar a todos (${e.paid_orders} pedidos)`, onclick: async () => {
          if (!confirm(`Se devolverá el dinero con Stripe a los ${e.paid_orders} pedidos de «${e.title}» y las entradas dejarán de valer. No se puede deshacer. ¿Seguir?`)) return;
          try {
            let result;
            try { result = await request("POST", `events/${e.id}`, { action: "refund" }); }
            catch (error) {
              if (!/recupera ese dinero/.test(error.message) || !confirm(`${error.message}\n\n¿Reembolsar igualmente?`)) throw error;
              result = await request("POST", `events/${e.id}`, { action: "refund", confirmPaidOut: true });
            }
            say(`Reembolsados ${result.refunded} pedidos.${result.failed.length ? ` Fallaron ${result.failed.length} (pedidos ${result.failed.join(", ")}): vuelve a pulsar para reintentar o revísalos en Stripe.` : ""}`);
            load();
          } catch (error) { say(error.message); }
        } }) : null))) : [empty("Ninguna banda ha publicado conciertos aún.")]));
    $("ticketOrders").replaceChildren(...(data.orders.length ? data.orders.map((o) => el("li", { class: "portal-item" },
      el("header", {}, el("strong", { text: `#${o.id} · ${o.quantity} × ${o.event} (${o.band})` }), el("span", { class: `pill ${o.status === "refunded" ? "rejected" : o.payout_status === "paid" ? "approved" : "pending"}`, text: o.status === "refunded" ? "Reembolsado" : o.payout_status === "paid" ? "Banda pagada" : "Banda por pagar" })),
      el("p", { text: `${euros(o.amount_cents)} · para la banda ${euros(o.amount_cents - o.commission_cents)} · ${o.buyer_name || ""} ${o.buyer_email || ""} · concierto ${fmtWhen(o.starts_at)}` }),
      o.status === "paid" && o.payout_status === "pending" && o.event_status !== "cancelled" ? el("div", { class: "portal-actions" }, el("button", { type: "button", class: "button button-small button-primary", text: "Marcar pagado a la banda", onclick: act("POST", `ticket-orders/${o.id}`, { action: "payout" }, "Pago registrado.") })) : null)) : [empty("Sin ventas todavía.")]));
  };

  const GENRES = window.GrooveArena?.GENRES || [];
  const STATUS = { approved: ["approved", "Aprobada"], pending: ["pending", "Pendiente"], rejected: ["rejected", "Rechazada / suspendida"] };
  const renderBands = ({ bands, overview }) => {
    const card = (value, label) => el("div", { class: "stat-card" }, el("strong", { text: Number(value || 0).toLocaleString("es-ES") }), el("span", { text: label }));
    $("overview").replaceChildren(card(overview.bands_approved, "bandas aprobadas"), card(overview.bands_pending, "pendientes"),
      card(overview.tracks, "canciones publicadas"), card(overview.listeners, "oyentes registrados"),
      card(overview.plays_30d, "escuchas (30 días)"), card(overview.orders, "pedidos"));
    $("bandList").replaceChildren(...(bands.length ? bands.map((band) => {
      const [cls, label] = STATUS[band.status];
      const form = el("form", { class: "waitlist-form band-edit", hidden: true },
        el("label", {}, "Nombre", el("input", { name: "name", value: band.name, maxlength: "100", required: true })),
        el("label", {}, "Género", el("select", { name: "genre" }, GENRES.map((g) => { const o = el("option", { value: g, text: g }); if (g === band.genre) o.selected = true; return o; }))),
        el("label", {}, "Ciudad", el("input", { name: "city", value: band.city || "", maxlength: "80" })),
        el("label", {}, "Spotify", el("input", { name: "spotifyUrl", type: "url", value: band.spotify_url || "" })),
        el("label", {}, "Deezer", el("input", { name: "deezerUrl", type: "url", value: band.deezer_url || "" })),
        el("button", { type: "submit", class: "button button-small button-primary", text: "Guardar" }));
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        act("POST", `bands/${band.id}`, { action: "edit", ...Object.fromEntries(new FormData(form)) }, "Banda actualizada.")();
      });
      return el("li", { class: "portal-item" },
        el("header", {}, el("strong", {}, band.status === "approved" ? el("a", { class: "inline-link", href: `/bandas/${band.slug}`, target: "_blank", text: band.name }) : band.name, ` · ${band.genre}`), el("span", { class: `pill ${cls}`, text: label })),
        el("p", { text: `${band.contact_email} · ${band.city || "sin ciudad"} · ${Number(band.followers_count).toLocaleString("es-ES")} seguidores (${band.followers_source}) · ${band.eligibility} · ${band.tracks} canciones · ${band.followers_gc} seguidores en GrooveCave` }),
        el("div", { class: "portal-actions" },
          el("button", { type: "button", class: "button button-small button-dark", text: "Editar", onclick: () => { form.hidden = !form.hidden; } }),
          el("button", { type: "button", class: "button button-small button-dark", text: "↻ Verificar", onclick: act("POST", `bands/${band.id}`, { action: "reverify" }, "Verificación actualizada.") }),
          band.status === "approved" ? el("button", { type: "button", class: "button button-small button-dark", text: "Nueva clave", onclick: () => { if (confirm(`¿Generar una nueva clave para ${band.name}? La actual dejará de funcionar.`)) act("POST", `bands/${band.id}`, { action: "new-key" }, "Nueva clave generada.")(); } }) : null,
          band.status === "approved" ? el("button", { type: "button", class: "button button-small button-dark", text: "Suspender", onclick: () => { if (confirm(`¿Suspender ${band.name}? Su perfil y su música dejarán de verse.`)) act("POST", `bands/${band.id}`, { action: "reject" }, "Banda suspendida.")(); } }) : null,
          band.status === "rejected" ? el("button", { type: "button", class: "button button-small button-primary", text: "Reactivar", onclick: act("POST", `bands/${band.id}`, { action: "approve" }, "Banda reactivada con una clave nueva.") }) : null),
        form);
    }) : [empty("No hay bandas con esos filtros.")]));
  };
  const bandQuery = () => {
    const data = new FormData($("bandSearch"));
    return `bands?q=${encodeURIComponent(data.get("q") || "")}&status=${encodeURIComponent(data.get("status") || "")}`;
  };

  const load = async () => {
    const [pending, contests, waitlist, shop, bands, reports, tickets] = await Promise.all([request("GET", "pending"), request("GET", "contests"), request("GET", "waitlist"), request("GET", "shop"), request("GET", bandQuery()), request("GET", reportsQuery()).catch(() => null), request("GET", "tickets").catch(() => null)]);
    renderTickets(tickets);
    if (reports) renderReports(reports);
    else $("reportsStatus").textContent = "No se pudieron cargar las denuncias. ¿Has aplicado la migración db/migrations/0007_denuncias.sql en D1?";
    renderBands(bands);
    renderPending(pending);
    renderContests(contests);
    renderWaitlist(waitlist);
    renderShop(shop);
  };

  const TARGET_LABEL = { track: "Canción", band: "Banda", product: "Producto", ai_song: "Canción IA" };
  const REPORT_STATUS = { open: ["pending", "Abierta"], hidden: ["rejected", "Contenido retirado"], dismissed: ["approved", "Descartada"] };
  const renderReports = (data) => {
    const open = data.reports.filter((r) => r.status === "open").length;
    $("reportsStatus").textContent = `${open} ${open === 1 ? "denuncia abierta" : "denuncias abiertas"}.${data.adminEmail ? " Te avisamos por email de cada denuncia nueva." : " Para recibir un email con cada denuncia, configura ADMIN_EMAIL (y Resend) en Cloudflare."}`;
    $("reportsList").replaceChildren(...(data.reports.length ? data.reports.map((r) => {
      const [pillClass, pillText] = REPORT_STATUS[r.status] || ["pending", r.status];
      const hideText = { track: "Retirar la canción", band: "Suspender la banda", product: "Retirar el producto", ai_song: "Retirar la canción IA" }[r.target_type];
      return el("li", { class: "portal-item" },
        el("header", {}, el("strong", { text: `${TARGET_LABEL[r.target_type] || r.target_type}: ${r.target_name || `#${r.target_id} (ya no existe)`}` }), el("span", { class: `pill ${pillClass}`, text: pillText })),
        el("p", { text: `${r.reasonText}${r.reports_on_target > 1 ? ` · ${r.reports_on_target} denuncias sobre este contenido` : ""} · ${fmtDate(r.created_at)}` }),
        r.details ? el("p", { text: `«${r.details}»` }) : null,
        el("p", { text: [r.reporter_name, r.reporter_email].filter(Boolean).join(" · ") || "Anónima" }),
        r.resolution_note ? el("p", { text: `Nota: ${r.resolution_note}` }) : null,
        el("div", { class: "portal-actions" },
          r.band_slug ? el("a", { class: "button button-small button-dark", href: `/bandas/${encodeURIComponent(r.band_slug)}`, target: "_blank", rel: "noopener", text: "Ver perfil" }) : null,
          r.audioUrl ? preview(r.audioUrl) : null,
          r.status === "open"
            ? [
              el("button", { type: "button", class: "button button-small button-primary", text: hideText, onclick: () => { if (confirm(`${hideText}: «${r.target_name}». Dejará de verse en la web. ¿Seguro?`)) act("POST", `reports/${r.id}`, { action: "hide" }, "Contenido retirado y denuncias cerradas.")(); } }),
              el("button", { type: "button", class: "button button-small button-dark", text: "Descartar", onclick: () => { const note = prompt("Motivo para descartarla (opcional):") ?? null; if (note !== null) act("POST", `reports/${r.id}`, { action: "dismiss", note }, "Denuncia descartada.")(); } })
            ]
            : el("button", { type: "button", class: "button button-small button-dark", text: "Reabrir", onclick: act("POST", `reports/${r.id}`, { action: "reopen" }, "Denuncia reabierta.") })));
    }) : [empty("No hay denuncias. ¡Buena señal!")]));
  };
  const reportsQuery = () => ($("reportsAll").checked ? "reports?status=all" : "reports");

  const login = async (value) => {
    token = value.trim();
    try {
      await load();
      sessionStorage.setItem(STORAGE, token);
      $("adminLogin").hidden = true;
      $("adminArea").hidden = false;
      $("adminLogout").hidden = false;
    } catch (error) {
      sessionStorage.removeItem(STORAGE);
      $("adminLoginMessage").textContent = error.message;
    }
  };

  $("adminLoginForm").addEventListener("submit", (event) => { event.preventDefault(); login(new FormData(event.target).get("token") || ""); });
  $("adminLogout").addEventListener("click", () => { sessionStorage.removeItem(STORAGE); location.reload(); });
  $("bandSearch").addEventListener("submit", async (event) => {
    event.preventDefault();
    try { renderBands(await request("GET", bandQuery())); } catch (error) { say(error.message); }
  });
  $("reportsAll").addEventListener("change", async () => {
    try { renderReports(await request("GET", reportsQuery())); } catch (error) { say(error.message); }
  });
  $("backupBtn").addEventListener("click", async () => {
    const button = $("backupBtn");
    button.disabled = true;
    try {
      const response = await fetch("/api/admin/backup", { headers: { Authorization: `Bearer ${token}` } });
      if (!response.ok) throw new Error("No se pudo generar la copia.");
      const name = (response.headers.get("Content-Disposition") || "").match(/filename="([^"]+)"/)?.[1] || "groovecave.json";
      const url = URL.createObjectURL(await response.blob());
      const link = el("a", { href: url, download: name });
      document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      say("Copia descargada.");
    } catch (error) { say(error.message); }
    finally { button.disabled = false; }
  });
  $("resetLinkForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const result = await request("POST", "listeners/reset-link", { email: event.target.elements.email.value });
      $("resetLinkOut").textContent = `Enlace válido 1 hora (envíaselo al oyente): ${result.link}`;
    } catch (error) { $("resetLinkOut").textContent = error.message; }
  });
  $("contestForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.target));
    data.opensAt = toUtc(data.opensAt);
    data.closesAt = toUtc(data.closesAt);
    await act("POST", "contests", data, "Concurso creado.")();
    event.target.reset();
  });

  const saved = sessionStorage.getItem(STORAGE);
  if (saved) login(saved);
})();
