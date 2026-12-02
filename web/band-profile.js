// Perfil público de banda: reproducción en cola de sus canciones y botón de compartir.
(() => {
  const buttons = [...document.querySelectorAll(".profile-track")];
  const player = document.querySelector(".profile-player");
  const audio = player?.querySelector("audio");
  const now = player?.querySelector(".profile-now");
  let current = -1;

  const play = (index) => {
    const button = buttons[index];
    if (!button || !audio) return;
    current = index;
    buttons.forEach((b, i) => {
      b.classList.toggle("is-playing", i === index);
      b.querySelector(".profile-track-icon").textContent = i === index ? "♪" : "▶";
    });
    player.hidden = false;
    now.textContent = `Sonando: ${button.dataset.title}`;
    audio.src = button.dataset.src;
    audio.play().catch(() => {});
  };

  buttons.forEach((button, index) => button.addEventListener("click", () => {
    if (index === current && !audio.paused) audio.pause();
    else if (index === current) audio.play().catch(() => {});
    else play(index);
  }));
  audio?.addEventListener("ended", () => { if (current + 1 < buttons.length) play(current + 1); });
  if (audio && window.GrooveListener) window.GrooveListener.trackPlays(audio, () => (current >= 0 ? Number(buttons[current].dataset.trackId) : null));
  document.querySelector("[data-play-all]")?.addEventListener("click", () => play(0));

  const share = document.querySelector("[data-share]");
  const message = document.querySelector(".profile-share-msg");
  share?.addEventListener("click", async () => {
    const { url, title } = share.dataset;
    try {
      if (navigator.share) {
        await navigator.share({ title: `${title} en GrooveCave`, url });
      } else {
        await navigator.clipboard.writeText(url);
        message.textContent = "Enlace copiado.";
      }
    } catch { /* el usuario canceló */ }
  });
})();
