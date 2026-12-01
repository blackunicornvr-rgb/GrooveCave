// Tienda general: productos de todas las bandas.
(() => {
  const grid = document.getElementById("shopGrid");
  const search = document.getElementById("shopSearch");
  const banner = document.getElementById("orderBanner");
  const price = (cents, currency) => new Intl.NumberFormat("es-ES", { style: "currency", currency: currency.toUpperCase() }).format(cents / 100);
  const el = (tag, props = {}, ...children) => {
    const node = document.createElement(tag);
    Object.entries(props).forEach(([k, v]) => {
      if (v === undefined || v === null || v === false) return;
      if (k === "text") node.textContent = v;
      else if (k === "class") node.className = v;
      else node.setAttribute(k, v === true ? "" : v);
    });
    children.flat().forEach((c) => c != null && node.append(c));
    return node;
  };

  const status = new URLSearchParams(location.search).get("pedido");
  if (status) {
    banner.hidden = false;
    banner.textContent = status === "ok"
      ? "¡Gracias por tu compra! Recibirás la confirmación por email y la banda te enviará el pedido."
      : "Has cancelado el pago. No se ha cobrado nada.";
  }

  let products = [];
  const render = () => {
    const q = search.value.trim().toLowerCase();
    const list = products.filter((p) => !q || `${p.title} ${p.band}`.toLowerCase().includes(q));
    if (!list.length) {
      grid.replaceChildren(el("p", { class: "arena-empty", text: products.length ? "No hay productos que coincidan." : "Las bandas están preparando su merchandising. ¡Vuelve pronto!" }));
      return;
    }
    grid.replaceChildren(...list.map((product) => el("article", { class: "shop-card" },
      product.imageUrl ? el("img", { src: product.imageUrl, alt: product.title, loading: "lazy" }) : el("div", { class: "shop-card-empty", "aria-hidden": "true", text: "👕" }),
      el("div", { class: "shop-card-body" },
        el("h3", { text: product.title }),
        el("a", { class: "shop-band", href: `/bandas/${encodeURIComponent(product.band_slug)}`, text: product.band }),
        product.description ? el("p", { text: product.description }) : null,
        el("p", { class: "shop-price", text: price(product.price_cents, product.currency) }),
        el("button", { type: "button", class: "button button-primary full-width", "data-buy": product.id, disabled: product.soldOut, text: product.soldOut ? "Agotado" : "Comprar" })))));
  };
  search.addEventListener("input", render);
  fetch("/api/shop").then((r) => r.json()).then((data) => { products = data.products || []; render(); })
    .catch(() => { grid.replaceChildren(el("p", { class: "arena-empty", text: "La tienda no está disponible ahora mismo." })); });
})();
