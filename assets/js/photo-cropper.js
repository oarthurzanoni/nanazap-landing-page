/* Janela de recorte da foto. Uso: const blob = await window.cropPhoto(file) (null se a pessoa cancelar). */
(() => {
  const dialog = document.getElementById('crop-dialog');
  if (!dialog || typeof dialog.showModal !== 'function') return;

  const PHOTO_SIZE = 512;
  const MAX_ZOOM = 4;
  const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  const area = dialog.querySelector('[data-crop-area]');
  const preview = area.querySelector('img');
  const zoomInput = dialog.querySelector('input[type="range"]');
  const pointers = new Map();

  let image = null;
  let crop = { x: 0, y: 0, zoom: 1 };
  let finish = null;

  const getSide = (zoom) => Math.min(image.naturalWidth, image.naturalHeight) / zoom;

  /* O recorte é guardado em pixels da foto original: centro (x, y) e aproximação. */
  function setCrop(next) {
    const zoom = Math.min(MAX_ZOOM, Math.max(1, next.zoom));
    const side = getSide(zoom);
    const half = side / 2;
    crop = {
      zoom,
      x: Math.min(image.naturalWidth - half, Math.max(half, next.x)),
      y: Math.min(image.naturalHeight - half, Math.max(half, next.y)),
    };
    preview.style.width = `${(image.naturalWidth / side) * 100}%`;
    preview.style.height = `${(image.naturalHeight / side) * 100}%`;
    preview.style.left = `${-(crop.x / side - 0.5) * 100}%`;
    preview.style.top = `${-(crop.y / side - 0.5) * 100}%`;
    zoomInput.value = zoom;
  }

  function exportPhoto() {
    const canvas = document.createElement('canvas');
    canvas.width = PHOTO_SIZE;
    canvas.height = PHOTO_SIZE;
    const context = canvas.getContext('2d');
    const side = getSide(crop.zoom);
    context.imageSmoothingQuality = 'high';
    context.fillStyle = '#fff';
    context.fillRect(0, 0, PHOTO_SIZE, PHOTO_SIZE);
    context.drawImage(image, crop.x - side / 2, crop.y - side / 2, side, side, 0, 0, PHOTO_SIZE, PHOTO_SIZE);
    // O servidor converte para WebP; o Safari não sabe gerar esse formato
    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Imagem inválida'))), 'image/jpeg', 0.9);
    });
  }

  area.addEventListener('pointerdown', (event) => {
    area.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  });

  area.addEventListener('pointermove', (event) => {
    const previous = pointers.get(event.pointerId);
    if (!previous) return;
    const next = { x: event.clientX, y: event.clientY };
    const other = [...pointers].find(([id]) => id !== event.pointerId)?.[1];
    pointers.set(event.pointerId, next);

    // Com dois dedos, cada um responde por metade do movimento
    const pixels = (getSide(crop.zoom) / area.clientWidth) * (other ? 0.5 : 1);
    const pinch = other
      ? Math.hypot(next.x - other.x, next.y - other.y) / Math.max(1, Math.hypot(previous.x - other.x, previous.y - other.y))
      : 1;
    setCrop({ zoom: crop.zoom * pinch, x: crop.x - (next.x - previous.x) * pixels, y: crop.y - (next.y - previous.y) * pixels });
  });

  for (const type of ['pointerup', 'pointercancel']) {
    area.addEventListener(type, (event) => pointers.delete(event.pointerId));
  }

  area.addEventListener('keydown', (event) => {
    const arrow = ARROWS[event.key];
    if (!arrow) return;
    event.preventDefault();
    const step = getSide(crop.zoom) * 0.03;
    setCrop({ ...crop, x: crop.x + arrow[0] * step, y: crop.y + arrow[1] * step });
  });

  zoomInput.addEventListener('input', () => setCrop({ ...crop, zoom: Number(zoomInput.value) }));
  dialog.querySelector('[data-crop-cancel]').addEventListener('click', () => dialog.close());
  dialog.querySelector('[data-crop-confirm]').addEventListener('click', () => {
    finish?.(exportPhoto());
    dialog.close();
  });
  dialog.addEventListener('close', () => finish?.(null));

  window.cropPhoto = async (file) => {
    const url = URL.createObjectURL(file);
    try {
      preview.src = url;
      await preview.decode();
      if (!preview.naturalWidth || !preview.naturalHeight) throw new Error('Imagem inválida');
      image = preview;
      pointers.clear();
      setCrop({ x: image.naturalWidth / 2, y: image.naturalHeight / 2, zoom: 1 });
      dialog.showModal();
      return await new Promise((resolve) => { finish = resolve; });
    } finally {
      finish = null;
      URL.revokeObjectURL(url);
    }
  };
})();
