/* Checkout de doação: cadastro rápido (ou login), foto, autorização e pagamento (Pix ou cartão), sem sair do site. */
(() => {
  const section = document.getElementById('doacoes');
  const dialog = document.getElementById('donation-dialog');
  const startForm = document.getElementById('donation-start');
  if (!section || !dialog || !startForm || typeof dialog.showModal !== 'function') return;

  // Aberta como arquivo, a página não consegue manter a sessão: o formulário leva para o /doar do app
  if (location.protocol === 'file:') return;

  const apiUrl = section.dataset.api; // donations.js troca pela API local em desenvolvimento
  const form = dialog.querySelector('form');
  const fields = form.elements;
  const find = (selector) => dialog.querySelector(selector);
  const errorBox = find('[data-error]');
  const submitButton = find('[data-submit]');

  const card = window.createDonationCard(form);

  const LEGAL_VERSION = '2026-12-22'; // a mesma data exigida em auth-model.ts, na API
  const MIN_CENTS = 500;
  const MAX_CENTS = 500000;
  const POLL_INTERVAL = 4000;
  const MESSAGES = {
    'errors.account_already_exists': 'Já existe uma conta com este e-mail ou CPF. Entre com sua senha para doar.',
    'errors.account_not_found': 'E-mail ou senha inválidos.',
    'errors.invalid_credentials': 'E-mail ou senha inválidos.',
    'errors.invalid_document_number': 'Confira o número do CPF.',
  };

  let mode = 'sign-up';
  let account = null;
  let photo = null;
  let pollTimer = null;
  let currentDonation = null;
  let cardKey = null;
  let photoFailed = false;
  let accountPhotoUrl = null;
  let stopConfetti = () => {};

  const digits = (text) => text.replace(/\D/g, '');
  const formatReais = (cents) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

  function parseReais(text) {
    const value = text.replace(/[R$\s]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
    return /^\d+(\.\d{1,2})?$/.test(value) ? Math.round(Number(value) * 100) : null;
  }

  function maskCpf(text) {
    return digits(text).slice(0, 11).replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2');
  }

  function maskPhone(text) {
    const all = digits(text);
    const value = (all.length > 11 && all.startsWith('55') ? all.slice(2) : all).slice(0, 11);
    if (value.length <= 2) return value;
    const split = value.length > 10 ? 7 : 6;
    return `(${value.slice(0, 2)}) ${value.slice(2, split)}${value.length > split ? `-${value.slice(split)}` : ''}`;
  }

  async function request(path, { method = 'GET', body, retry = true } = {}) {
    const isFile = body instanceof FormData;
    const response = await fetch(`${apiUrl}${path}`, {
      method,
      credentials: 'include',
      headers: body && !isFile ? { 'Content-Type': 'application/json' } : undefined,
      body: isFile ? body : body && JSON.stringify(body),
    });
    // O acesso dura poucos minutos; renova uma vez, como o app faz
    if (response.status === 401 && retry && !path.startsWith('/auth/sign')) {
      const refreshed = await fetch(`${apiUrl}/auth/refresh`, { method: 'POST', credentials: 'include' });
      if (refreshed.ok) return request(path, { method, body, retry: false });
    }
    const data = await response.json().catch(() => null);
    if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status, code: data?.code, apiMessage: data?.message });
    return data;
  }

  function showStep(name) {
    for (const step of dialog.querySelectorAll('[data-step]')) step.hidden = step.dataset.step !== name;
    dialog.scrollTop = 0;
  }

  function showError(message, field) {
    errorBox.textContent = message;
    errorBox.hidden = false;
    if (field) {
      field.setAttribute('aria-invalid', 'true');
      field.focus();
    }
  }

  function clearError() {
    errorBox.hidden = true;
    for (const field of form.querySelectorAll('[aria-invalid]')) field.removeAttribute('aria-invalid');
  }

  function setMode(nextMode) {
    mode = nextMode;
    for (const element of dialog.querySelectorAll('[data-when]')) {
      element.hidden = !element.dataset.when.split(' ').includes(mode);
    }
    find('[data-password-label]').textContent = mode === 'sign-in' ? 'Senha' : 'Crie uma senha';
    fields.password.autocomplete = mode === 'sign-in' ? 'current-password' : 'new-password';
  }

  function showPhoto(url) {
    find('[data-photo-preview]').style.backgroundImage = `url("${url}")`;
    find('[data-photo-label]').textContent = 'Trocar foto';
  }

  function hasPhone() {
    if (digits(fields.phone.value).length >= 10) return true;
    showError('Informe seu celular com DDD.', fields.phone);
    return false;
  }

  function useAccount(nextAccount, donor) {
    account = nextAccount;
    find('[data-account-name]').textContent = `${account.firstName} ${account.lastName}`;
    if (donor) {
      fields.showOnWall.checked ||= donor.showOnWall;
      accountPhotoUrl = donor.photoUrl;
    }
    setMode('signed-in');
    // Quem já tem foto na conta não precisa escolher outra
    const accountPhoto = find('[data-account-photo]');
    accountPhoto.hidden = !accountPhotoUrl;
    if (accountPhotoUrl) accountPhoto.src = accountPhotoUrl;
    find('[data-photo-field]').hidden = Boolean(accountPhotoUrl);
    const hasAddress = [account.addressZipCode, account.addressStreet, account.addressNumber, account.addressNeighborhood, account.addressCity, account.addressState].every(Boolean);
    // Se a pessoa já digitou um endereço, vale o que ela digitou
    const usesSaved = hasAddress && !fields.zipCode.value;
    find('[data-address]').hidden = usesSaved;
    find('[data-saved-address]').hidden = !usesSaved;
    if (usesSaved) {
      const otherAddress = document.createElement('button');
      otherAddress.type = 'button';
      otherAddress.className = 'checkout__link checkout__link--inline';
      otherAddress.dataset.otherAddress = '';
      otherAddress.textContent = 'Usar outro';
      find('[data-saved-address]').replaceChildren(`Endereço de cobrança: ${account.addressStreet}, ${account.addressNumber}, ${account.addressCity}/${account.addressState}. `, otherAddress);
    }
    // Contas antigas podem não ter celular, que a Pagar.me exige
    find('[data-phone-row]').hidden = Boolean(account.phone);
  }

  const isCard = () => fields.method.value === 'card';

  // Fechar a janela no meio da cobrança deixaria a pessoa sem saber se pagou
  const isCharging = () => submitButton.disabled && isCard();

  function updateMethod() {
    find('[data-card]').hidden = !isCard();
    submitButton.textContent = isCard() ? 'Doar no cartão' : 'Gerar Pix';
  }

  /* Sem a chave pública configurada na API, a janela oferece só Pix. */
  async function loadCardKey() {
    if (cardKey) return;
    try {
      cardKey = (await request('/donations/card-key')).publicKey;
    } catch (error) {
      console.warn('[doação] Cartão indisponível.', error);
    }
    find('[data-methods]').hidden = !cardKey;
  }

  function stopPolling() {
    clearTimeout(pollTimer);
    currentDonation = null;
  }

  async function checkSession() {
    try {
      const [current, donor] = await Promise.all([request('/auth/me'), request('/donations/me')]);
      if (dialog.open && mode === 'sign-up' && !account && !submitButton.disabled) useAccount(current, donor);
    } catch {
      // Sem sessão: segue o cadastro rápido
    }
  }

  function validate() {
    const amount = parseReais(fields.amount.value);
    if (amount === null || amount < MIN_CENTS || amount > MAX_CENTS) {
      showError(`Informe um valor entre ${formatReais(MIN_CENTS)} e ${formatReais(MAX_CENTS)}.`, fields.amount);
      return null;
    }
    if (account) return (account.phone || hasPhone()) && hasValidCard() ? amount : null;

    const required = mode === 'sign-up'
      ? [['firstName', 'Informe seu nome.'], ['lastName', 'Informe seu sobrenome.'], ['document', 'Informe os 11 números do CPF.', (v) => digits(v).length === 11], ['phone', 'Informe seu celular com DDD.', (v) => digits(v).length >= 10]]
      : [];
    required.push(['email', 'Informe um e-mail válido.', () => fields.email.validity.valid], ['password', 'A senha precisa ter pelo menos 8 caracteres.', (v) => v.length >= 8]);

    for (const [name, message, isValid = Boolean] of required) {
      if (!isValid(fields[name].value.trim())) {
        showError(message, fields[name]);
        return null;
      }
    }
    if (mode === 'sign-up' && !fields.acceptedTerms.checked) {
      showError('Para criar a conta, aceite os Termos de Uso.', fields.acceptedTerms);
      return null;
    }
    return hasValidCard() ? amount : null;
  }

  function hasValidCard() {
    const problem = isCard() ? card.findProblem() : null;
    if (problem) showError(...problem);
    return !problem;
  }

  async function authenticate() {
    const credentials = { email: fields.email.value.trim(), password: fields.password.value };
    if (mode === 'sign-in') {
      const result = await request('/auth/sign-in', { method: 'POST', body: credentials });
      return result.account;
    }
    const result = await request('/auth/sign-up', {
      method: 'POST',
      body: {
        ...credentials,
        acceptedTerms: true,
        legalVersion: LEGAL_VERSION,
        firstName: fields.firstName.value.trim(),
        lastName: fields.lastName.value.trim(),
        documentType: 'cpf',
        documentNumber: maskCpf(fields.document.value),
        phone: fields.phone.value,
      },
    });
    return result.account;
  }

  async function saveDonorProfile() {
    if (photo) {
      const body = new FormData();
      body.append('file', photo, 'foto.jpg');
      // A foto é um extra: se falhar, a doação continua
      try {
        ({ photoUrl: accountPhotoUrl } = await request('/donations/profile/photo', { method: 'POST', body }));
        useAccount(account);
        photo = null;
        photoFailed = false;
      } catch (error) {
        console.warn('[doação] A foto não foi salva.', error);
        photoFailed = true;
      }
    }
    const donor = await request('/donations/me');
    const showOnWall = fields.showOnWall.checked;
    if (donor.showOnWall !== showOnWall) {
      await request('/donations/profile', { method: 'PUT', body: { displayName: donor.displayName, showOnWall } });
    }
  }

  async function payWithCard(amountCents, phone) {
    let cardToken;
    try {
      cardToken = await card.tokenize(cardKey);
    } catch (error) {
      console.warn('[doação] O Pagar.me não aceitou o cartão.', error);
      // Nada foi cobrado até aqui, então é seguro tentar de novo
      throw Object.assign(error, {
        apiMessage: error.isInvalidCard
          ? 'O cartão não foi aceito. Confira os dados e tente novamente.'
          : 'O pagamento com cartão está indisponível no momento. Nada foi cobrado. Você pode pagar com Pix.',
      });
    }
    let donation;
    try {
      donation = await request('/donations/card', { method: 'POST', body: { amountCents, phone, cardToken, address: card.getAddress() } });
    } catch (error) {
      // Sem resposta da API não dá para saber se a cobrança aconteceu
      error.apiMessage ??= 'Não conseguimos confirmar o pagamento. Confira a fatura do cartão antes de tentar de novo.';
      throw error;
    }
    card.clear();
    currentDonation = donation;
    if (donation.status === 'PAID') {
      showPaid(donation);
      return;
    }
    showStep('card-pending');
    pollTimer = setTimeout(() => pollDonation(donation), POLL_INTERVAL);
  }

  function showPix(pix) {
    currentDonation = pix;
    find('[data-pix-amount]').textContent = formatReais(pix.amount);
    find('[data-pix-image]').src = pix.brCodeBase64;
    find('[data-pix-code]').textContent = pix.brCode;
    showStep('pix');
    pollTimer = setTimeout(() => pollDonation(pix), POLL_INTERVAL);
  }

  function showPaid(donation) {
    stopPolling();
    const isOnWall = fields.showOnWall.checked;
    const wall = isOnWall ? ' Você já está no mural.' : '';
    const photoNote = photoFailed ? ' Não conseguimos salvar sua foto; tente de novo na próxima vez que abrir a doação.' : '';
    const email = account.emailVerifiedAt ? '' : ' Para usar o Nanazap, confirme seu e-mail no primeiro acesso.';
    find('[data-paid-text]').textContent = `Sua doação de ${formatReais(donation.amount)} foi confirmada.${wall}${photoNote}${email}`;
    find('[data-paid-title]').textContent = `Obrigado, ${account.firstName}!`;
    find('[data-see-wall]').hidden = !isOnWall;
    find('[data-back]').hidden = isOnWall;
    find('[data-open-app]').href = new URL(startForm.action).origin;
    showStep('paid');
    stopConfetti = window.fireConfetti(find('[data-paid-title]'), dialog);
    section.dispatchEvent(new Event('donation:paid'));
  }

  async function pollDonation(donation) {
    let status;
    try {
      ({ status } = await request(`/donations/orders/${encodeURIComponent(donation.id)}/status`));
    } catch {
      // Falha momentânea de rede: tenta de novo no próximo ciclo
    }
    if (currentDonation !== donation) return;

    if (status === 'PAID') {
      showPaid(donation);
    } else if (status === 'EXPIRED') {
      stopPolling();
      if (donation.brCode) {
        showStep('expired');
      } else {
        showStep('form');
        showError('A operadora não aprovou a doação. Tente outro cartão ou pague com Pix.');
      }
    } else {
      pollTimer = setTimeout(() => pollDonation(donation), POLL_INTERVAL);
    }
  }

  startForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const cents = Number(new FormData(startForm).get('valor'));
    fields.amount.value = formatReais(cents);
    clearError();
    showStep('form');
    if (!account) setMode('sign-up');
    dialog.showModal();
    loadCardKey();
    if (!account) checkSession();
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submitButton.disabled) return;
    clearError();
    const amountCents = validate();
    if (amountCents === null) return;

    submitButton.disabled = true;
    submitButton.textContent = isCard() ? 'Processando…' : 'Gerando Pix…';
    try {
      const justSignedIn = !account && mode === 'sign-in';
      if (!account) {
        const signedAccount = await authenticate();
        useAccount(signedAccount, justSignedIn ? await request('/donations/me') : null);
        fields.password.value = '';
      }
      if (!account.phone && !hasPhone()) return;
      await saveDonorProfile();
      const phone = account.phone || fields.phone.value;
      if (isCard()) {
        await payWithCard(amountCents, phone);
        return;
      }
      const pix = await request('/donations/pix', { method: 'POST', body: { amountCents, phone } });
      if (dialog.open) showPix(pix);
    } catch (error) {
      if (error.code === 'errors.account_already_exists') setMode('sign-in');
      if (error.status === 401) {
        account = null;
        setMode('sign-in');
      }
      const cardMessage = error.apiMessage ?? 'Não foi possível concluir a doação. Tente novamente.';
      showError(MESSAGES[error.code] ?? (isCard() ? cardMessage : 'Não foi possível gerar o Pix. Tente novamente.'));
    } finally {
      submitButton.disabled = false;
      updateMethod();
    }
  });

  for (const input of fields.method) {
    input.addEventListener('change', () => {
      clearError();
      updateMethod();
    });
  }

  fields.document.addEventListener('input', () => { fields.document.value = maskCpf(fields.document.value); });
  fields.phone.addEventListener('input', () => { fields.phone.value = maskPhone(fields.phone.value); });

  fields.photo.addEventListener('change', async () => {
    const [file] = fields.photo.files;
    fields.photo.value = '';
    if (!file) return;
    clearError();
    try {
      const cropped = await window.cropPhoto(file);
      if (!cropped) return;
      photo = cropped;
      showPhoto(URL.createObjectURL(photo));
    } catch {
      showError('Não foi possível abrir essa foto. Tente uma imagem JPG ou PNG.');
    }
  });

  dialog.addEventListener('click', async (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.mode) {
      clearError();
      setMode(button.dataset.mode);
    } else if ('close' in button.dataset) {
      if (!isCharging()) dialog.close();
    } else if ('seeWall' in button.dataset) {
      dialog.close();
      const wall = section.querySelector('.donor-wall');
      const isStill = matchMedia('(prefers-reduced-motion: reduce)').matches;
      (wall.hidden ? section : wall).scrollIntoView({ behavior: isStill ? 'auto' : 'smooth', block: 'center' });
    } else if ('otherAddress' in button.dataset) {
      find('[data-saved-address]').hidden = true;
      find('[data-address]').hidden = false;
      fields.zipCode.focus();
    } else if ('restart' in button.dataset) {
      stopPolling();
      showStep('form');
    } else if ('copy' in button.dataset) {
      try {
        await navigator.clipboard.writeText(currentDonation.brCode);
        button.textContent = 'Código copiado';
      } catch {
        button.textContent = 'Selecione o código acima e copie';
      }
      setTimeout(() => { button.textContent = 'Copiar código Pix'; }, 2500);
    }
  });

  dialog.addEventListener('cancel', (event) => {
    if (isCharging()) event.preventDefault();
  });

  dialog.addEventListener('close', () => {
    stopPolling();
    stopConfetti();
  });
})();
