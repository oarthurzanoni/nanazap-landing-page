(() => {
  const COLORS = ['#d1e712', '#f4ff7a', '#25d366', '#ff4d6d', '#ff9f1c', '#3aa0ff', '#b15cff', '#ffffff'];
  const BURST_DELAYS = [0.15, 0.95, 1.75];
  const LIFETIME = 4.2;
  const FADE = 0.8;

  /**
   * Três explosões de confete que saem do centro de `origin` e enchem a tela.
   * Devolve a função que interrompe a animação.
   * O canvas entra em `container` porque um <dialog> aberto cobre o resto da página.
   * Mesma animação de `src/lib/confetti.ts` no nanazap-web.
   */
  window.fireConfetti = function fireConfetti(origin, container) {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return () => {};

    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    const width = window.innerWidth;
    const height = window.innerHeight;
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = width * scale;
    canvas.height = height * scale;
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:100;pointer-events:none';
    container.append(canvas);

    const box = origin.getBoundingClientRect();
    const originX = box.left + box.width / 2;
    const originY = box.top + box.height / 2;
    // Passa um pouco da borda mais longe, para a explosão encher a tela em qualquer formato
    const reachX = Math.max(originX, width - originX) * 1.35;
    const reachY = Math.max(originY, height - originY) * 1.35;
    const piecesPerBurst = Math.round(Math.min(1300, Math.max(520, (width * height) / 1100)));

    const pieces = BURST_DELAYS.flatMap((delay) =>
      Array.from({ length: piecesPerBurst }, () => {
        const direction = Math.random() * Math.PI * 2;
        const distance = 0.06 + 0.94 * Math.sqrt(Math.random());
        const shape = Math.random();
        const size = 8 + Math.random() * 9;
        return {
          delay,
          distanceX: Math.cos(direction) * distance * reachX,
          distanceY: Math.sin(direction) * distance * reachY,
          fallSpeed: 130 + Math.random() * 260,
          sway: 10 + Math.random() * 30,
          phase: Math.random() * Math.PI * 2,
          spin: (Math.random() - 0.5) * 14,
          isRound: shape < 0.25,
          width: size,
          // Parte das peças são fitas compridas
          height: shape > 0.8 ? size * 2.2 : size * 0.6,
          color: COLORS[Math.floor(Math.random() * COLORS.length)],
        };
      }),
    );

    const end = Math.max(...BURST_DELAYS) + LIFETIME;
    let elapsed = 0;
    let lastFrame = null;
    let frame = requestAnimationFrame(draw);

    // O navegador pausa os quadros em abas escondidas. Com o passo limitado, quem
    // volta do app do banco ainda vê as três explosões.
    function draw(now) {
      if (lastFrame !== null) elapsed += Math.min((now - lastFrame) / 1000, 0.05);
      lastFrame = now;
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clearRect(0, 0, canvas.width, canvas.height);
      for (const piece of pieces) {
        const time = elapsed - piece.delay;
        if (time < 0 || time > LIFETIME) continue;
        // Sai muito rápido, freia no ar e depois cai balançando
        const spread = 1 - Math.exp(-4 * time);
        const x = originX + piece.distanceX * spread + Math.sin(time * 3 + piece.phase) * piece.sway * spread;
        const y = originY + piece.distanceY * spread + piece.fallSpeed * (time - (1 - Math.exp(-2 * time)) / 2);
        context.setTransform(scale, 0, 0, scale, x * scale, y * scale);
        context.rotate(piece.phase + piece.spin * time);
        context.scale(1, Math.cos(piece.phase + piece.spin * time * 1.3));
        context.globalAlpha = Math.min(1, (LIFETIME - time) / FADE);
        context.fillStyle = piece.color;
        if (piece.isRound) {
          context.beginPath();
          context.arc(0, 0, piece.width / 2, 0, Math.PI * 2);
          context.fill();
        } else {
          context.fillRect(-piece.width / 2, -piece.height / 2, piece.width, piece.height);
        }
      }
      if (elapsed < end) frame = requestAnimationFrame(draw);
      else canvas.remove();
    }

    return () => {
      cancelAnimationFrame(frame);
      canvas.remove();
    };
  };
})();
