// Portal de banda: subir canciones, vender merch y entradas, controlar la puerta, inscribirse en la Banda del Mes
// y ofrecerse a tocar canciones IA ganadoras.
(() => {
  const { el, api, postJson, phaseLabel } = window.GrooveArena;
  const STORAGE = "gc-band-key";
  const $ = (id) => document.getElementById(id);
  let bandKey = "";
  let me = null;

  const statusPill = (status) => el("span", { class: `pill ${status}`, text: { approved: "Publicada", pending: "En revisión", rejected: "Rechazada" }[status] || status });

  const renderTracks = () => {
    const list = $("trackList");
    if (!me.tracks.length) { list.replaceChildren(el("li", { class: "arena-empty", text: "Aún no has subido canciones." })); return; }
    list.replaceChildren(...me.tracks.map((track) => el("li", { class: "portal-item" },
      el("header", {}, el("strong", { text: track.title }), statusPill(track.status)),
      el("p", { text: track.genre }))));
  };

  const renderBandMonth = async () => {
    const list = $("bandMonthList");
    const { contests } = await api("/api/contests?type=band_month&state=active");
    const usable = contests.filter((contest) => ["open", "upcoming"].includes(contest.phase));
    const published = me.tracks.filter((track) => track.status === "approved");
    if (!usable.length) { list.replaceChildren(el("li", { class: "arena-empty", text: "No hay concursos abiertos ahora mismo." })); return; }
    list.replaceChildren(...usable.map((contest) => {
      const entered = me.entries.find((entry) => entry.contest_id === contest.id);
      const item = el("li", { class: "portal-item" }, el("header", {}, el("strong", { text: contest.title }), el("span", { class: "pill", text: phaseLabel[contest.phase] })));
      if (entered) {
        const track = me.tracks.find((t) => t.id === entered.track_id);
        item.append(el("p", { text: `Inscrita con «${track?.title || "tu canción"}». ¡Suerte!` }));
        return item;
      }
      if (!published.length) { item.append(el("p", { text: "Necesitas al menos una canción publicada para inscribirte." })); return item; }
      const select = el("select", { "aria-label": "Canción para el concurso" }, published.map((track) => el("option", { value: track.id, text: `${track.title} · ${track.genre}` })));
      const msg = el("p", { "aria-live": "polite" });
      const button = el("button", { type: "button", class: "button button-small button-primary", text: "Inscribirnos", onclick: async () => {
        button.disabled = true;
        try {
          await postJson(`/api/contests/${contest.id}/enter`, { bandKey, trackId: Number(select.value) });
          await refresh();
        } catch (error) { msg.textContent = error.message; button.disabled = false; }
      } });
      item.append(el("div", { class: "portal-actions" }, select, button), msg);
      return item;
    }));
  };

  const renderAiWinners = async () => {
    const list = $("aiWinnerList");
    const { contests } = await api("/api/contests?type=ai_song&state=closed");
    const withWinner = contests.filter((contest) => contest.winner_entry_id);
    if (!withWinner.length) { list.replaceChildren(el("li", { class: "arena-empty", text: "Todavía no hay canciones IA ganadoras." })); return; }
    const items = await Promise.all(withWinner.map(async (contest) => {
      const detail = await api(`/api/contests/${contest.id}`);
      const winner = detail.entries.find((entry) => entry.id === contest.winner_entry_id);
      const item = el("li", { class: "portal-item" },
        el("header", {}, el("strong", { text: `${winner?.title || "Canción ganadora"} · ${contest.genre}` }), el("span", { class: "pill", text: contest.title })),
        winner?.audioUrl ? el("audio", { controls: true, preload: "none", src: winner.audioUrl, class: "entry-audio" }) : null);
      if (detail.performance && detail.performance.status !== "cancelled") {
        item.append(el("p", { text: `Asignada a ${detail.performance.band}.` }));
        return item;
      }
      const message = el("input", { type: "text", maxlength: "1000", placeholder: "¿Cómo la tocaríais? (opcional)", "aria-label": "Mensaje para el equipo" });
      const msg = el("p", { "aria-live": "polite" });
      const button = el("button", { type: "button", class: "button button-small button-primary", text: "Queremos tocarla", onclick: async () => {
        button.disabled = true;
        try {
          await postJson(`/api/contests/${contest.id}/perform`, { bandKey, message: message.value });
          msg.textContent = "¡Recibido! Te contactaremos si os elegimos.";
        } catch (error) { msg.textContent = error.message; button.disabled = false; }
      } });
      item.append(el("div", { class: "portal-actions" }, message, button), msg);
      return item;
    }));
    list.replaceChildren(...items);
  };

  const renderProfile = () => {
    const band = me.band;
    $("profileLink").href = `/bandas/${encodeURIComponent(band.slug)}`;
    $("photoPreview").hidden = !band.photoUrl;
    $("photoEmpty").hidden = Boolean(band.photoUrl);
    if (band.photoUrl) $("photoPreview").src = band.photoUrl;
    const form = $("profileForm");
    if (form.dataset.loaded) return;
    form.dataset.loaded = "1";
    form.elements.city.value = band.city || "";
    form.elements.bio.value = band.bio || "";
    form.elements.instagramUrl.value = band.instagram_url || "";
    form.elements.youtubeUrl.value = band.youtube_url || "";
    form.elements.bandcampUrl.value = band.bandcamp_url || "";
    form.elements.websiteUrl.value = band.website_url || "";
  };

  const euros = (cents) => new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" }).format(cents / 100);

  const renderStats = async () => {
    const stats = await postJson("/api/band-portal/stats", { bandKey });
    const card = (value, label) => el("div", { class: "stat-card" }, el("strong", { text: Number(value).toLocaleString("es-ES") }), el("span", { text: label }));
    $("statCards").replaceChildren(
      card(stats.totals.plays30d, "escuchas (30 días)"),
      card(stats.totals.views30d, "visitas al perfil (30 días)"),
      card(stats.totals.followers, "seguidores en GrooveCave"),
      el("div", { class: "stat-card" }, el("strong", { text: euros(stats.sales.earningsCents) }), el("span", { text: `ventas para la banda (${stats.sales.units} uds.)` })));
    const max = Math.max(1, ...stats.series.map((d) => d.plays));
    $("statChart").replaceChildren(...stats.series.map((d) => el("span", {
      class: "stat-bar", style: `height:${Math.max(2, Math.round((d.plays / max) * 100))}%`,
      title: `${new Date(`${d.day}T12:00:00Z`).toLocaleDateString("es-ES", { day: "numeric", month: "short" })}: ${d.plays} escuchas · ${d.views} visitas`
    })));
    $("statChart").setAttribute("aria-label", `Escuchas por día en los últimos 30 días: ${stats.totals.plays30d} en total`);
    $("statTracks").replaceChildren(...(stats.tracks.length ? stats.tracks.map((t) => el("tr", {},
      el("td", { text: t.title }), el("td", { text: t.plays_30d }), el("td", { text: t.plays_total }), el("td", { text: t.favorites })))
      : [el("tr", {}, el("td", { colspan: "4", text: "Sube tu primera canción para empezar a ver datos." }))]));
  };

  const productForm = () => $("productForm");
  const resetProductForm = () => {
    productForm().reset();
    productForm().elements.productId.value = "";
    $("productSubmit").textContent = "Añadir producto";
    $("productCancel").hidden = true;
  };

  const renderShop = async () => {
    const shop = await postJson("/api/band-portal/shop", { bandKey, action: "list" });
    $("shopInfo").textContent = shop.checkout
      ? `Los pagos se cobran con tarjeta en GrooveCave. Recibís el ${100 - shop.commissionPercent}% de cada venta (comisión del ${shop.commissionPercent}%) y enviáis vosotros el pedido.`
      : "El pago con tarjeta se activará pronto. Mientras tanto, añade un enlace de compra externo (Bandcamp, tu web…) y el botón «Comprar» llevará allí.";
    $("productList").replaceChildren(...(shop.products.length ? shop.products.map((product) => {
      const photo = el("input", { type: "file", accept: "image/jpeg,image/png,image/webp", "aria-label": `Foto de ${product.title}` });
      photo.addEventListener("change", async () => {
        const data = new FormData();
        data.set("bandKey", bandKey); data.set("productId", product.id); data.set("file", photo.files[0]);
        const response = await fetch("/api/band-portal/product-image", { method: "POST", body: data });
        const result = await response.json().catch(() => ({}));
        $("productMessage").textContent = response.ok ? "Foto actualizada." : result.error || "No se pudo subir la foto.";
        renderShop();
      });
      const statusLabel = { active: ["approved", "A la venta"], hidden: ["pending", "Oculto"], blocked: ["rejected", "Retirado por GrooveCave"] }[product.status];
      return el("li", { class: "portal-item product-item" },
        product.imageUrl ? el("img", { class: "product-thumb", src: product.imageUrl, alt: "" }) : el("span", { class: "product-thumb shop-card-empty", text: "👕" }),
        el("div", {},
          el("header", {}, el("strong", { text: `${product.title} · ${euros(product.price_cents)}` }), el("span", { class: `pill ${statusLabel[0]}`, text: statusLabel[1] })),
          el("p", { text: product.stock === null ? "Stock sin límite" : product.stock === 0 ? "Agotado (stock 0)" : `Stock: ${product.stock}` }),
          product.status !== "blocked" ? el("div", { class: "portal-actions" },
            el("label", { class: "button button-small button-dark file-button" }, "Foto", photo),
            el("button", { type: "button", class: "button button-small button-dark", text: "Editar", onclick: () => {
              const f = productForm().elements;
              f.productId.value = product.id; f.title.value = product.title; f.description.value = product.description || "";
              f.price.value = (product.price_cents / 100).toString().replace(".", ","); f.stock.value = product.stock ?? ""; f.externalUrl.value = product.external_url || "";
              $("productSubmit").textContent = "Guardar cambios"; $("productCancel").hidden = false;
              productForm().scrollIntoView({ behavior: "smooth" });
            } }),
            el("button", { type: "button", class: "button button-small button-dark", text: product.status === "active" ? "Ocultar" : "Poner a la venta", onclick: async () => {
              await postJson("/api/band-portal/shop", { bandKey, action: "status", productId: product.id, status: product.status === "active" ? "hidden" : "active" });
              renderShop();
            } })) : null));
    }) : [el("li", { class: "arena-empty", text: "Aún no vendes nada. Añade tu primer producto." })]));

    $("orderList").replaceChildren(...(shop.orders.length ? shop.orders.map((order) => {
      const a = order.shipping_address || {};
      const tracking = el("input", { type: "text", maxlength: "200", placeholder: "Nº de seguimiento (opcional)", value: order.tracking || "", "aria-label": "Número de seguimiento" });
      return el("li", { class: "portal-item" },
        el("header", {}, el("strong", { text: `${order.quantity} × ${order.product}` }), el("span", { class: `pill ${order.status === "shipped" ? "approved" : "pending"}`, text: order.status === "shipped" ? "Enviado" : "Pendiente de envío" })),
        el("p", { text: `${order.buyer_name || ""} · ${[a.line1, a.line2, a.postal_code, a.city, a.state, a.country].filter(Boolean).join(", ")}${a.phone ? ` · ☎ ${a.phone}` : ""}` }),
        el("p", { text: `Para la banda: ${euros(order.amount_cents - order.commission_cents)} · ${order.payout_status === "paid" ? "ya pagado por GrooveCave" : "pendiente de pago por GrooveCave"}` }),
        el("div", { class: "portal-actions" }, tracking, el("button", { type: "button", class: "button button-small button-primary", text: order.status === "shipped" ? "Actualizar" : "Marcar como enviado", onclick: async () => {
          await postJson("/api/band-portal/shop", { bandKey, action: "ship", orderId: order.id, tracking: tracking.value });
          renderShop();
        } })));
    }) : [el("li", { class: "arena-empty", text: "Todavía no hay pedidos." })]));
  };


  // ---------- Conciertos y entradas ----------
  const eventForm = () => $("eventForm");
  const toLocalInput = (sql) => {
    const d = new Date(`${sql.replace(" ", "T")}Z`);
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };
  const fmtWhen = (sql) => new Date(`${sql.replace(" ", "T")}Z`).toLocaleString("es-ES", { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const resetEventForm = () => {
    eventForm().reset();
    eventForm().elements.eventId.value = "";
    $("eventSubmit").textContent = "Publicar concierto";
    $("eventCancel").hidden = true;
  };
  let myEvents = [];

  const renderEvents = async () => {
    const data = await postJson("/api/band-portal/events", { bandKey, action: "list" });
    // Primero los próximos (el más cercano arriba) y después los pasados o cancelados.
    myEvents = data.events.slice().sort((a, b) => (b.upcoming - a.upcoming) || (a.upcoming ? a.starts_at.localeCompare(b.starts_at) : b.starts_at.localeCompare(a.starts_at)));
    $("eventsInfo").textContent = data.checkout
      ? `Los fans pagan con tarjeta en GrooveCave y reciben su entrada con código QR. Recibís el ${100 - data.commissionPercent}% del precio de cada entrada (comisión del ${data.commissionPercent}%).`
      : "El pago con tarjeta se activará pronto. Mientras tanto, si añades un enlace de venta externo, el botón «Comprar entradas» llevará allí.";
    const STATUS = { active: ["approved", "A la venta"], hidden: ["pending", "Oculto"], cancelled: ["rejected", "Cancelado"], blocked: ["rejected", "Retirado por GrooveCave"] };
    $("eventList").replaceChildren(...(myEvents.length ? myEvents.map((event) => {
      const [pillClass, pillText] = event.upcoming || event.status !== "active" ? STATUS[event.status] : ["", "Celebrado"];
      const door = el("ul", { class: "door-list", hidden: true });
      const live = event.upcoming && ["active", "hidden"].includes(event.status);
      return el("li", { class: "portal-item" },
        el("header", {}, el("strong", { text: `${event.title} · ${euros(event.price_cents)}` }), el("span", { class: `pill ${pillClass}`, text: pillText })),
        el("p", { text: `${fmtWhen(event.starts_at)} · ${event.venue}, ${event.city}` }),
        el("p", { text: `${event.paid_tickets} de ${event.capacity} entradas vendidas · ${event.checked_in} dentro · para la banda ${euros(event.earnings_cents)}${event.earnings_cents ? ` (${event.paid_out_cents >= event.earnings_cents ? "ya pagado" : "pendiente de pago por GrooveCave tras el concierto"})` : ""}` }),
        el("div", { class: "portal-actions" },
          live ? el("button", { type: "button", class: "button button-small button-dark", text: "Editar", onclick: () => {
            const f = eventForm().elements;
            f.eventId.value = event.id; f.title.value = event.title; f.startsAtLocal.value = toLocalInput(event.starts_at);
            f.venue.value = event.venue; f.city.value = event.city; f.address.value = event.address || ""; f.description.value = event.description || "";
            f.price.value = (event.price_cents / 100).toString().replace(".", ","); f.capacity.value = event.capacity; f.externalUrl.value = event.external_url || "";
            $("eventSubmit").textContent = "Guardar cambios"; $("eventCancel").hidden = false;
            eventForm().scrollIntoView({ behavior: "smooth" });
          } }) : null,
          live ? el("button", { type: "button", class: "button button-small button-dark", text: event.status === "active" ? "Pausar venta" : "Poner a la venta", onclick: async () => {
            await postJson("/api/band-portal/events", { bandKey, action: "status", eventId: event.id, status: event.status === "active" ? "hidden" : "active" });
            renderEvents();
          } }) : null,
          event.paid_tickets ? el("button", { type: "button", class: "button button-small button-dark", text: "Lista de entradas", onclick: async () => {
            if (!door.hidden) { door.hidden = true; return; }
            const { tickets } = await postJson("/api/band-portal/events", { bandKey, action: "tickets", eventId: event.id });
            door.replaceChildren(...tickets.map((t) => el("li", {}, el("span", { text: `${t.buyer_name || t.buyer_email || "—"} · ${t.code}` }), el("span", { text: t.status === "used" ? "✅ dentro" : t.status === "void" ? "anulada" : "pendiente" }))));
            door.hidden = false;
          } }) : null,
          live ? el("button", { type: "button", class: "button button-small button-dark", text: "Cancelar concierto", onclick: async () => {
            const warn = event.paid_tickets ? `Hay ${event.paid_tickets} entradas vendidas: GrooveCave devolverá el dinero a todos los compradores. ` : "";
            if (!confirm(`${warn}¿Cancelar «${event.title}»? No se puede deshacer.`)) return;
            await postJson("/api/band-portal/events", { bandKey, action: "cancel", eventId: event.id });
            renderEvents();
          } }) : null),
        door);
    }) : [el("li", { class: "arena-empty", text: "Aún no habéis publicado conciertos." })]));
    const select = $("doorEvent");
    const current = select.value;
    const doorEvents = myEvents.filter((e) => e.upcoming && e.status !== "cancelled" && e.paid_tickets);
    select.replaceChildren(el("option", { value: "", text: doorEvents.length ? "Cualquier concierto de la banda" : "Sin conciertos con entradas vendidas" }),
      ...doorEvents.map((e) => el("option", { value: e.id, text: `${e.title} · ${fmtWhen(e.starts_at)}` })));
    if (doorEvents.some((e) => String(e.id) === current)) select.value = current;
    else if (doorEvents.length === 1) select.value = doorEvents[0].id;
  };

  $("eventCancel").addEventListener("click", resetEventForm);
  $("eventForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.target;
    if (!form.reportValidity()) return;
    const data = Object.fromEntries(new FormData(form));
    data.startsAt = new Date(data.startsAtLocal).toISOString();
    try {
      await postJson("/api/band-portal/events", { bandKey, action: data.eventId ? "update" : "create", ...data });
      $("eventMessage").textContent = data.eventId ? "Concierto actualizado." : "¡Concierto publicado! Ya aparece en vuestro perfil y en Conciertos.";
      resetEventForm();
      renderEvents();
    } catch (error) {
      $("eventMessage").textContent = error.message;
    }
  });

  // Control de acceso: cámara con BarcodeDetector (Android/Chrome) o jsQR (iPhone y el resto), o el código a mano.
  let scanStream = null;
  let scanTimer = null;
  let scanBusy = false;
  const showDoor = (ok, title, detail) => {
    const box = $("doorResult");
    box.className = `door-result ${ok ? "ok" : "bad"}`;
    box.replaceChildren(document.createTextNode(`${ok ? "✅" : "⛔"} ${title}`), detail ? el("small", { text: detail }) : "");
    box.hidden = false;
    if (navigator.vibrate) navigator.vibrate(ok ? 80 : [200, 80, 200]);
  };
  const checkin = async (code) => {
    scanBusy = true;
    try {
      const result = await postJson("/api/band-portal/events", { bandKey, action: "checkin", code, eventId: $("doorEvent").value || undefined });
      showDoor(result.ok, result.message, [result.buyerName, result.code].filter(Boolean).join(" · "));
      if (result.ok) renderEvents().catch(() => {});
    } catch (error) {
      showDoor(false, error.message);
    } finally {
      setTimeout(() => { scanBusy = false; }, 2200);
    }
  };
  const loadJsQr = () => window.jsQR ? Promise.resolve() : new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "/vendor/jsQR.js";
    script.onload = resolve; script.onerror = reject;
    document.head.append(script);
  });
  const stopScan = () => {
    clearInterval(scanTimer);
    scanStream?.getTracks().forEach((t) => t.stop());
    scanStream = null;
    $("scanVideo").hidden = true; $("scanStop").hidden = true; $("scanStart").hidden = false;
  };
  $("scanStop").addEventListener("click", stopScan);
  $("scanStart").addEventListener("click", async () => {
    const video = $("scanVideo");
    try {
      scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
    } catch {
      showDoor(false, "No se pudo abrir la cámara", "Da permiso a la cámara en el navegador o escribe el código a mano.");
      return;
    }
    video.srcObject = scanStream;
    video.hidden = false; $("scanStop").hidden = false; $("scanStart").hidden = true;
    await video.play().catch(() => {});
    let detector = null;
    if ("BarcodeDetector" in window) {
      try { detector = new window.BarcodeDetector({ formats: ["qr_code"] }); } catch { detector = null; }
    }
    if (!detector) await loadJsQr().catch(() => showDoor(false, "No se pudo cargar el lector de QR", "Escribe el código a mano."));
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    scanTimer = setInterval(async () => {
      if (scanBusy || !scanStream || video.readyState < 2) return;
      let value = null;
      try {
        if (detector) value = (await detector.detect(video))[0]?.rawValue || null;
        else if (window.jsQR) {
          const size = 480;
          const scale = Math.min(1, size / Math.max(video.videoWidth, video.videoHeight));
          canvas.width = Math.round(video.videoWidth * scale); canvas.height = Math.round(video.videoHeight * scale);
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          value = window.jsQR(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, { inversionAttempts: "dontInvert" })?.data || null;
        }
      } catch { value = null; }
      if (value) checkin(value);
    }, 250);
  });
  $("doorForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const input = event.target.elements.code;
    if (!input.value.trim()) return;
    checkin(input.value);
    input.value = "";
  });

  const refresh = async () => {
    me = await postJson("/api/band-portal", { bandKey });
    $("bandName").textContent = me.band.name;
    $("bandMeta").textContent = `${me.band.genre} · ${me.band.followers.toLocaleString("es-ES")} seguidores${me.band.eligibility === "independiente" ? " · banda independiente" : ""}`;
    const genreSelect = document.querySelector('#trackUpload select[name="genre"]');
    if (genreSelect && !genreSelect.dataset.touched) genreSelect.value = me.band.genre;
    renderTracks();
    renderProfile();
    await Promise.all([renderBandMonth(), renderAiWinners(), renderStats(), renderShop(), renderEvents()]).catch((error) => console.error(error));
  };

  const login = async (key) => {
    bandKey = key.trim();
    try {
      await refresh();
      sessionStorage.setItem(STORAGE, bandKey);
      $("loginPanel").hidden = true;
      $("bandArea").hidden = false;
    } catch (error) {
      sessionStorage.removeItem(STORAGE);
      $("loginMessage").textContent = error.message;
    }
  };

  $("bandLogin").addEventListener("submit", (event) => {
    event.preventDefault();
    login(new FormData(event.target).get("bandKey") || "");
  });
  $("logout").addEventListener("click", () => {
    sessionStorage.removeItem(STORAGE);
    location.reload();
  });
  document.querySelector('#trackUpload select[name="genre"]')?.addEventListener("change", (event) => { event.target.dataset.touched = "1"; });

  $("trackUpload").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.target;
    if (!form.reportValidity()) return;
    const data = new FormData(form);
    data.set("bandKey", bandKey);
    if (data.get("file")?.size > 25 * 1024 * 1024) { $("uploadMessage").textContent = "El archivo debe pesar como máximo 25 MB."; return; }
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    button.textContent = "Subiendo…";
    try {
      const response = await fetch("/api/tracks", { method: "POST", body: data });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "No se pudo subir la canción.");
      form.reset();
      $("uploadMessage").textContent = "¡Subida! La revisaremos antes de publicarla.";
      await refresh();
    } catch (error) {
      $("uploadMessage").textContent = error.message;
    } finally {
      button.disabled = false;
      button.textContent = "Subir canción";
    }
  });

  $("profileForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.target;
    if (!form.reportValidity()) return;
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      await postJson("/api/band-portal/profile", { bandKey, ...Object.fromEntries(new FormData(form)) });
      $("profileMessage").textContent = "Perfil guardado.";
      await refresh();
    } catch (error) {
      $("profileMessage").textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });

  $("photoForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.target;
    if (!form.reportValidity()) return;
    const data = new FormData(form);
    if (data.get("file")?.size > 3 * 1024 * 1024) { $("photoMessage").textContent = "La imagen debe pesar como máximo 3 MB."; return; }
    data.set("bandKey", bandKey);
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    button.textContent = "Subiendo…";
    try {
      const response = await fetch("/api/band-portal/photo", { method: "POST", body: data });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "No se pudo subir la foto.");
      form.reset();
      $("photoMessage").textContent = "Foto actualizada.";
      await refresh();
    } catch (error) {
      $("photoMessage").textContent = error.message;
    } finally {
      button.disabled = false;
      button.textContent = "Subir foto";
    }
  });

  $("productCancel").addEventListener("click", resetProductForm);
  $("productForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.target;
    if (!form.reportValidity()) return;
    const data = Object.fromEntries(new FormData(form));
    try {
      await postJson("/api/band-portal/shop", { bandKey, action: data.productId ? "update" : "create", ...data });
      $("productMessage").textContent = data.productId ? "Producto actualizado." : "Producto añadido. Súbele una foto.";
      resetProductForm();
      renderShop();
    } catch (error) {
      $("productMessage").textContent = error.message;
    }
  });

  const saved = sessionStorage.getItem(STORAGE);
  if (saved) login(saved);
})();
