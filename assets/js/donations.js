/* Monta o mural de doadores. O pagamento fica em donation-checkout.js.
 * Prévia local com pessoas fictícias: http://localhost:PORTA/?mural-preview=48#doacoes
 */
(() => {
  const section = document.getElementById('doacoes');
  if (!section) return;

  // Publicada, a página usa a API de produção que está em data-api. No computador, inclusive
  // com o index.html aberto direto como arquivo, usa a API e o app locais.
  const isFile = location.protocol === 'file:';
  const isLocal = isFile || ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  if (isLocal) {
    const host = location.hostname || 'localhost';
    section.dataset.api = `http://${host}:4000`;
    document.getElementById('donation-start').action = `http://${host}:3000/doar`;
  }

  const wall = section.querySelector('.donor-wall');
  const MAX_ROWS = 8;
  const DONORS_PER_ROW = 8;
  const SECONDS_PER_DONOR = 3;

  function initials(name) {
    const words = name.trim().split(/\s+/);
    const last = words.length > 1 ? words[words.length - 1] : '';
    return ((words[0] || '').charAt(0) + last.charAt(0)).toUpperCase();
  }

  function createDonor(donor, isCopy) {
    const item = document.createElement('li');
    item.className = 'donor-wall__donor';
    if (isCopy) item.setAttribute('aria-hidden', 'true');

    const face = document.createElement('span');
    face.className = 'donor-wall__face';
    if (donor.photoUrl) {
      const image = document.createElement('img');
      image.src = donor.photoUrl;
      image.alt = '';
      image.width = 72;
      image.height = 72;
      image.addEventListener('error', () => { face.textContent = initials(donor.name); });
      face.appendChild(image);
    } else {
      face.setAttribute('aria-hidden', 'true');
      face.textContent = initials(donor.name);
    }

    const name = document.createElement('span');
    name.className = 'donor-wall__name';
    name.textContent = donor.name;
    item.append(face, name);
    return item;
  }

  /* Cada linha tem dois grupos iguais; andar metade da largura fecha o ciclo sem salto. */
  function createRow(donors, isStatic) {
    const itemWidth = innerWidth < 768 ? 72 : 84;
    const repeats = isStatic ? 1 : Math.max(1, Math.ceil(Math.max(innerWidth, screen.width) / (donors.length * itemWidth)));
    const track = document.createElement('div');
    track.className = 'donor-wall__track';
    track.style.setProperty('--duration', `${repeats * donors.length * SECONDS_PER_DONOR}s`);

    for (let copy = 0; copy < (isStatic ? 1 : 2); copy += 1) {
      const group = document.createElement('ul');
      group.className = 'donor-wall__group';
      if (copy === 1) group.setAttribute('aria-hidden', 'true');
      for (let repeat = 0; repeat < repeats; repeat += 1) {
        for (const donor of donors) group.appendChild(createDonor(donor, repeat > 0));
      }
      track.appendChild(group);
    }

    const row = document.createElement('div');
    row.className = isStatic ? 'donor-wall__row is-static' : 'donor-wall__row';
    row.appendChild(track);
    return row;
  }

  function renderWall(donors) {
    if (donors.length === 0) return;
    const rowCount = Math.min(MAX_ROWS, Math.ceil(donors.length / DONORS_PER_ROW));
    const perRow = Math.ceil(donors.length / rowCount);
    const rows = [];
    for (let start = 0; start < donors.length; start += perRow) {
      rows.push(createRow(donors.slice(start, start + perRow), donors.length < DONORS_PER_ROW));
    }
    wall.querySelector('.donor-wall__rows').replaceChildren(...rows);
    wall.hidden = false;
  }

  const previewCount = isLocal ? Number(new URLSearchParams(location.search).get('mural-preview')) : 0;
  if (previewCount > 0) {
    renderWall(Array.from({ length: Math.min(previewCount, 120) }, (_, index) => ({ name: `Pessoa ${index + 1}`, photoUrl: null })));
    return;
  }

  async function loadWall(fresh = false) {
    try {
      const response = await fetch(`${section.dataset.api}/donations/wall`, { cache: fresh || isLocal ? 'reload' : 'default' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      renderWall((await response.json()).donors);
    } catch (error) {
      // Sem a lista, a seção continua funcionando só com o convite para doar
      console.warn('[mural] Não foi possível carregar os doadores.', error);
    }
  }

  section.addEventListener('donation:paid', () => loadWall(true));

  // Link "Ver mural" do app: o mural só existe depois de carregar, então a rolagem é feita aqui
  if (location.hash === '#mural') {
    loadWall(true).then(() => (wall.hidden ? section : wall).scrollIntoView());
    return;
  }

  new IntersectionObserver((entries, observer) => {
    if (!entries.some((entry) => entry.isIntersecting)) return;
    observer.disconnect();
    loadWall();
  }, { rootMargin: '800px' }).observe(section);
})();
