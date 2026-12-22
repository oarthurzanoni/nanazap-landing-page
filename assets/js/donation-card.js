/* Campos do cartão na janela de doação: máscaras, conferência, CEP e envio ao Pagar.me.
 * Os dados do cartão vão direto do navegador para o Pagar.me e voltam como um código de uso
 * único. Eles nunca passam pela nossa API.
 */
window.createDonationCard = (form) => {
  const fields = form.elements;
  const addressBox = form.querySelector('[data-address]');
  const addressRest = form.querySelector('[data-address-rest]');
  const digits = (text) => text.replace(/\D/g, '');
  const text = (name) => fields[name].value.trim();

  /** Lê "MM/AA" e recusa mês inválido ou cartão vencido. */
  function parseExpiry() {
    const match = /^(\d{2})\/(\d{2})$/.exec(text('cardExpiry'));
    if (!match) return null;
    const month = Number(match[1]);
    const year = 2000 + Number(match[2]);
    // Vale até o último dia do mês impresso no cartão
    return month >= 1 && month <= 12 && new Date(year, month, 1) > new Date() ? { month, year } : null;
  }

  function mask(name, format) {
    fields[name].addEventListener('input', () => { fields[name].value = format(digits(fields[name].value)); });
  }
  mask('cardNumber', (value) => value.slice(0, 16).replace(/(\d{4})(?=\d)/g, '$1 '));
  mask('cardExpiry', (value) => value.slice(0, 4).replace(/(\d{2})(?=\d)/, '$1/'));
  mask('cardCvv', (value) => value.slice(0, 4));
  mask('zipCode', (value) => value.slice(0, 8).replace(/(\d{5})(?=\d)/, '$1-'));

  fields.zipCode.addEventListener('input', async () => {
    const zipCode = digits(fields.zipCode.value);
    if (zipCode.length !== 8) return;
    let found = null;
    try {
      const response = await fetch(`https://viacep.com.br/ws/${zipCode}/json/`);
      if (response.ok) found = await response.json();
    } catch {
      // Sem a busca, a pessoa preenche o endereço à mão
    }
    // Ignora a resposta se o CEP mudou enquanto a busca acontecia
    if (digits(fields.zipCode.value) !== zipCode) return;
    if (found && !found.erro) {
      fields.street.value = found.logradouro || '';
      fields.neighborhood.value = found.bairro || '';
      fields.city.value = found.localidade || '';
      fields.state.value = found.uf || '';
    }
    addressRest.hidden = false;
  });

  return {
    /** Devolve [mensagem, campo] do primeiro problema, ou null. */
    findProblem() {
      if (digits(text('cardNumber')).length < 13) return ['Confira o número do cartão.', fields.cardNumber];
      if (!text('cardHolder')) return ['Informe o nome impresso no cartão.', fields.cardHolder];
      if (!parseExpiry()) return ['Confira a validade do cartão, no formato MM/AA.', fields.cardExpiry];
      if (text('cardCvv').length < 3) return ['Confira o CVV do cartão.', fields.cardCvv];
      if (addressBox.hidden) return null;
      if (digits(text('zipCode')).length !== 8) return ['Informe o CEP do endereço de cobrança.', fields.zipCode];
      addressRest.hidden = false;
      for (const [name, message] of [['street', 'Informe a rua.'], ['number', 'Informe o número do endereço.'], ['neighborhood', 'Informe o bairro.'], ['city', 'Informe a cidade.']]) {
        if (!text(name)) return [message, fields[name]];
      }
      return text('state').length === 2 ? null : ['Informe a UF com 2 letras.', fields.state];
    },

    /** Endereço digitado, ou undefined quando vale o que já está na conta. */
    getAddress() {
      if (addressBox.hidden) return undefined;
      return {
        zipCode: text('zipCode'),
        street: text('street'),
        number: text('number'),
        complement: text('complement') || undefined,
        neighborhood: text('neighborhood'),
        city: text('city'),
        state: text('state').toUpperCase(),
      };
    },

    /** O código devolvido vence em 60 segundos: gere logo antes de cobrar. */
    async tokenize(publicKey) {
      const expiry = parseExpiry();
      const response = await fetch(`https://api.pagar.me/core/v5/tokens?appId=${encodeURIComponent(publicKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'card',
          card: {
            number: digits(text('cardNumber')),
            holder_name: text('cardHolder'),
            exp_month: expiry.month,
            exp_year: expiry.year,
            cvv: text('cardCvv'),
          },
        }),
      });
      if (!response.ok) throw Object.assign(new Error(`Pagar.me ${response.status}`), { isInvalidCard: [400, 422].includes(response.status) });
      return (await response.json()).id;
    },

    clear() {
      for (const name of ['cardNumber', 'cardHolder', 'cardExpiry', 'cardCvv']) fields[name].value = '';
    },
  };
};
