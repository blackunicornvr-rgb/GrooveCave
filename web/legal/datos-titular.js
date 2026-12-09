// ✏️ RELLENA AQUÍ LOS DATOS DEL TITULAR DE GROOVECAVE. Se usan en todas las páginas legales.
// Mientras un campo esté vacío, las páginas lo muestran resaltado como «pendiente».
window.GROOVECAVE_LEGAL = {
  titular: "Roberto Jimenez Calderon",          // Nombre y apellidos o razón social (p. ej. "GrooveCave S.L." o "Nombre Apellido")
  nif: "80078087E",              // NIF / CIF
  domicilio: "Calle Dublín, 2, 28670 Villaviciosa de Odón (Madrid)",        // Dirección postal completa
  email: "blackunicornvr@gmail.com",            // Email de contacto y de ejercicio de derechos (p. ej. "hola@groovecave.es")
  registro: "",         // Solo si es sociedad: "Registro Mercantil de …, Tomo …, Folio …, Hoja …"
  dominio: "groovecave.pages.dev",
  actualizado: "9 de diciembre de 2026"
};

(() => {
  const data = window.GROOVECAVE_LEGAL;
  document.querySelectorAll("[data-legal]").forEach((el) => {
    const value = data[el.dataset.legal];
    if (value) el.textContent = value;
    else { el.textContent = `[pendiente: ${el.dataset.legal}]`; el.classList.add("legal-missing"); }
  });
  document.querySelectorAll("[data-legal-if]").forEach((el) => { el.hidden = !data[el.dataset.legalIf]; });
})();
