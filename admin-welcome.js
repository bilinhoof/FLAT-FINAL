import { $, api, copyText, esc, formError, icon, toast } from './common.js?v=6';
import { pendingButton } from './interface.js';
import { welcomeDate, welcomePresentation, welcomeStates } from './welcome-view.js';

const route = '/api/admin/cadastros';
const campaignEndpoint = route + '/campanhas';
const supportError = '<p class="notice error" role="alert" data-error tabindex="-1" hidden></p>';
const marketingLabel = (row) => row.marketing ? (row.verified_at ? 'aceitas' : 'aguardando conferência do número') : 'desativadas';
const purchaseLabels = { pending: 'Aguardando consulta ao histórico', eligible: 'Sem compra anterior após conferência', previous: 'Compra anterior registrada' };
const sourceLabels = { automatico: 'Pop-up automático', faixa: 'Faixa de avisos', botao: 'Botão do site' };
const eventLabels = { enroll: 'Cadastro e emissão', edit: 'Cadastro editado', verify: 'WhatsApp conferido',
  withdraw: 'Preferência promocional retirada', 'first-purchase': 'Histórico de primeira compra conferido', recovery: 'Chave de recuperação emitida', revoke: 'Cupom revogado', redeem: 'Benefício consumido', restore: 'Benefício devolvido' };
const input = (label, key, val = '', attributes = '', type = 'text') =>
  `<label class="field">${label}<input type="${type}" name="${key}" value="${esc(val ?? '')}" ${attributes}></label>`;
const area = (label, key, val, length, required = true) =>
  `<label class="field">${label}<textarea name="${key}" rows="2" maxlength="${length}" ${required ? 'required' : ''}>${esc(val)}</textarea></label>`;
const select = (label, key, val, values) => `<label class="field">${label}<select name="${key}">${Object.entries(values)
  .map(([option, text]) => `<option value="${esc(option)}" ${option === val ? 'selected' : ''}>${esc(text)}</option>`).join('')}</select></label>`;
const checkbox = (label, key, val) =>
  `<label class="field check"><input type="checkbox" name="${key}" ${val ? 'checked' : ''}> ${label}</label>`;
const action = (label, key, style = 'secondary') => `<button class="button ${style}" type="button" data-task="${key}">${label}</button>`;
const date = (value) => value ? welcomeDate.format(value) : '—';
const money = (value) => value == null ? '' : (value / 100).toFixed(2);

function welcomeCampaignEditor(config, categories) {
  return `<form class="admin-form" id="welcome-campaign-form">
    <h3>${config.id ? 'Editar campanha' : 'Nova campanha'}</h3>
    <div class="welcome-admin-grid">
      ${input('Nome da campanha', 'name', config.name, 'maxlength="80" required')}
      ${input('Encerramento (Recife)', 'endsOn', config.endsOn, '', 'datetime-local')}
    </div>
    ${checkbox('Ativar campanha na vitrine', 'enabled', config.enabled)}
    ${input('Boas-vindas', 'greeting', config.greeting, 'maxlength="70" required')}
    ${input('Título', 'title', config.title, 'maxlength="100" required')}
    ${area('Descrição', 'description', config.description, 280)}
    <div class="welcome-admin-grid">
      ${input('Botão do formulário', 'submit', config.submit, 'maxlength="45" required')}
      ${input('Botão no site (opcional)', 'button', config.button, 'maxlength="48"')}
    </div>
    ${input('Chamada na faixa de avisos (opcional)', 'banner', config.banner, 'maxlength="100"')}
    ${area('Condições do benefício', 'terms', config.terms, 600)}
    <div class="welcome-admin-grid">
      ${select('Tipo de desconto', 'type', config.type, { percent: 'Percentual', fixed: 'Valor fixo' })}
      ${input('Valor do desconto (% ou R$)', 'value', money(config.value), 'step=".01" min=".01" required', 'number')}
      ${input('Subtotal elegível mínimo (R$)', 'minCents', money(config.minCents), 'step=".01" min="0" required', 'number')}
      ${input('Teto de desconto (R$)', 'capCents', money(config.capCents), 'step=".01" min=".01"', 'number')}
      ${input('Validade após emissão (dias)', 'validDays', config.validDays, 'min="1" max="365" required', 'number')}
      ${select('Abertura automática', 'frequency', config.frequency, { never: 'Desativada', session: 'Uma vez por sessão', day: 'Uma vez por dia' })}
      ${input('Atraso de abertura (segundos)', 'delay', config.delay, 'min="0" max="120" required', 'number')}
      ${select('Animação', 'motion', config.motion, { full: 'Completa', subtle: 'Discreta', off: 'Desativada' })}
    </div>
    <fieldset class="welcome-admin-options"><legend>Categorias participantes</legend><div class="welcome-admin-grid">${categories.map(({ id, name }) =>
      `<label class="field check"><input name="categoryIds" type="checkbox" value="${esc(id)}" ${config.categoryIds.includes(id) ? 'checked' : ''}> ${esc(name)}</label>`
    ).join('') || '<p>Cadastre uma categoria antes de salvar a campanha.</p>'}</div></fieldset>
    <fieldset class="welcome-admin-options"><legend>Prévia</legend><div class="welcome-admin-grid">
      ${select('Tela', 'device', 'desktop', { desktop: 'Computador', mobile: 'Celular' })}
      ${select('Tema', 'theme', 'light', { light: 'Claro', dark: 'Escuro' })}
      ${select('Etapa', 'mode', 'form', { form: 'Cadastro', result: 'Cupom gerado' })}
    </div>${action('Abrir prévia', 'preview')}</fieldset>
    ${supportError}<div class="actions"><button type="submit" class="button primary">${icon('save')} Salvar campanha</button></div>
  </form>`;
}

function campaignFields(form, config) {
  const values = new FormData(form);
  const { device, theme, mode, ...fields } = Object.fromEntries(values);
  return { ...fields, revision: config.revision, enabled: values.has('enabled'), categoryIds: values.getAll('categoryIds'),
    delay: Number(fields.delay), validDays: Number(fields.validDays), value: Math.round(Number(fields.value) * 100),
    minCents: Math.round(Number(fields.minCents) * 100), capCents: fields.capCents ? Math.round(Number(fields.capCents) * 100) : null };
}

function registrationsMarkup(campaigns) {
  return `<form class="admin-form" id="welcome-search" role="search">
    <div class="welcome-admin-grid">
      ${input('WhatsApp ou código', 'query', '', 'maxlength="40" autocomplete="off"')}
      ${select('Campanha', 'campaignId', '', { '': 'Todas', ...Object.fromEntries(campaigns.map((config) => [config.id, config.name])) })}
      ${select('Situação do cupom', 'status', '', { '': 'Todas', ...welcomeStates })}
      ${input('De', 'from', '', '', 'date')}${input('Até', 'to', '', '', 'date')}
    </div>
    ${supportError}<div class="actions"><button class="button primary" type="submit">Buscar cadastros</button></div>
  </form><div id="welcome-results" aria-live="polite"></div><div id="welcome-detail"></div>`;
}

function registrationRows(rows) {
  return rows.map((row) => `<li><strong>+${esc(row.phone)} · ${esc(row.code)}</strong>
      <p>${esc(row.name ? row.name + ' · ' : '')}${esc(row.campaign_name)} · ${esc(welcomeStates[row.status])}</p>
      <p class="helper">${date(row.issued_at)} · ${sourceLabels[row.source]} · Número ${row.verified_at ? 'confirmado' : 'pendente'} ·
        Primeira compra ${row.purchased ? 'confirmada' : 'pendente'} · Novidades ${marketingLabel(row)}</p>
      <p class="helper">Identificador ${esc(row.id)}</p>
      <button type="button" class="button secondary small" data-registration="${esc(row.id)}">Ver cadastro</button></li>`).join('');
}

function registrationView(row, stageLabels) {
  return `<article class="panel detail-row" id="welcome-registration" tabindex="-1" aria-label="Detalhes do cadastro">
    <h3>Cadastro ${esc(row.code)}</h3>
    <p>${esc(row.campaign_name)} · ${esc(welcomeStates[row.status])} · Válido até ${date(row.expires_at)}</p>
    <p class="helper">${row.verified_at ? 'WhatsApp confirmado em ' + date(row.verified_at) : 'WhatsApp pendente de conferência no atendimento.'}</p>
    <p class="helper">Novidades ${marketingLabel(row)} · ${date(row.preference_at)} · Versão ${esc(row.preference_version)}</p>
    <p class="helper">Histórico de primeira compra · ${esc(purchaseLabels[row.first_purchase])}</p>
    <form class="admin-form" id="welcome-registration-form">
      ${input('WhatsApp com DDD', 'phone', '+' + row.phone, 'required maxlength="32"', 'tel')}
      ${input('Nome (opcional)', 'name', row.name, 'maxlength="100"')}
      ${area('Observações internas', 'notes', row.notes, 1500, false)}
      <div class="actions">
        <button class="button primary" type="submit">Salvar cadastro</button>
        ${action('Copiar número', 'copy')}
        <a class="button secondary" href="https://wa.me/${esc(row.phone)}" target="_blank" rel="noopener">Abrir conversa</a>
        ${!row.verified_at ? action('Registrar conferência do WhatsApp', 'verify') : ''}
        ${row.verified_at && !row.revoked_at ? action('Gerar chave de recuperação', 'recovery') : ''}
        ${row.marketing ? action('Registrar retirada da preferência', 'withdraw') : ''}
      </div>
      <p class="helper">Ao corrigir um número, os acessos anteriores são encerrados e as pré-ordens desse cupom que ainda aguardam confirmação são canceladas com o histórico preservado.</p>
      <div id="welcome-recovery-output" aria-live="polite"></div>
      ${supportError}
    </form>
    ${row.verified_at ? `<form class="admin-form detail-row" data-coupon-task="first-purchase">
      <h4>Conferir primeira compra</h4>
      <p class="helper">Confira pedidos anteriores e compras feitas pelo atendimento. Vincule uma referência antiga somente após conferir o número.</p>
      ${select('Resultado da conferência', 'decision', row.first_purchase, { pending: 'Selecione o resultado', eligible: 'Sem compra anterior', previous: 'Já fez uma compra' })}
      ${input('Referência do pedido anterior (opcional)', 'previousReference', '', 'maxlength="20"')}
      ${area('Como o histórico foi conferido', 'reason', '', 600)}
      <div><button class="button primary" type="submit">Registrar conferência de primeira compra</button></div>${supportError}
    </form>` : ''}
    ${!['revoked','used'].includes(row.status) ? `<form class="admin-form detail-row" data-coupon-task="revoke">
      ${input('Motivo da revogação do cupom', 'reason', '', 'required maxlength="280"')}
      <div><button class="button danger" type="submit">Revogar cupom</button></div>${supportError}</form>` : ''}
    <h4>Pré-ordens vinculadas</h4>
    <ul class="welcome-admin-data">${row.orders.map((order) =>
      `<li><strong>${esc(order.reference)}</strong> · ${esc(stageLabels[order.status])} · ${date(order.created_at)}
        <button type="button" class="button secondary small" data-linked-order="${esc(order.id)}">Ver pré-ordem</button>
        ${order.status === 'cancelled' && order.redemption && !row.revoked_at ? `<form class="admin-form" data-coupon-task="restore">
          <input type="hidden" name="redemptionId" value="${esc(order.redemption)}">${input('Motivo da devolução do benefício', 'reason', '', 'maxlength="280" required')}
          <div><button class="button secondary" type="submit">Devolver benefício</button></div>${supportError}</form>` : ''}</li>`
    ).join('') || '<li>Sem pré-ordens vinculadas.</li>'}</ul>
    <h4>Histórico do cadastro</h4>
    <ul class="welcome-admin-data">${row.events.map((event) => `<li>${date(event.created_at)} · ${esc(eventLabels[event.action])}
      ${event.admin_email ? ' · ' + esc(event.admin_email) : ''}${event.details.reason ? '<p>' + esc(event.details.reason) + '</p>' : ''}
      ${event.details.decision ? '<p>' + esc(purchaseLabels[event.details.decision]) + '</p>' : ''}
      ${event.details.phoneCorrected ? '<p>Número corrigido. Confirmação e preferência foram reiniciadas.</p>' : ''}
      ${event.action === 'enroll' ? '<p>Novidades ' + (event.details.marketing ? 'solicitadas no cadastro' : 'desativadas') + ' · ' + esc(event.details.preferenceVersion) + '</p>' : ''}</li>`
    ).join('') || '<li>Sem alterações registradas.</li>'}</ul>
  </article>`;
}

export function welcomePage(root, categories, stageLabels, showOrder, validResponse) {
  const controller = new AbortController();
  const { signal } = controller;
  let campaigns = [], defaults, selected, filters, offset = 0, requestNumber = 0;
  root.innerHTML = `<h2>Cadastros</h2><p class="helper">Campanha de primeira compra pelo WhatsApp. Datas e horários de Recife.</p>
    <details class="panel detail-row"><summary>Configurar campanha</summary>
      <div id="welcome-campaigns"></div><div id="welcome-editor"></div></details>
    <section class="detail-row" id="welcome-registrations"><p role="status">Carregando cadastros…</p></section>
    <dialog class="welcome-dialog welcome-preview" aria-labelledby="welcome-title" data-managed-dialog></dialog>`;
  const dialog = $('dialog', root);
  const preview = welcomePresentation(dialog, { preview: true, hasBag: () => true });
  const request = (path, options) => api(path, { ...options, signal });
  const registrations = $('#welcome-registrations', root);

  async function run(button, label, failure, task) {
    const finish = pendingButton(button, label);
    formError(failure, '');
    try { await task(); } catch (error) { if (!signal.aborted && validResponse(error)) formError(failure, error.message); }
    finally { finish(); }
  }

  function renderEditor(config) {
    selected = config.id || '';
    const editor = $('#welcome-editor', root);
    editor.innerHTML = welcomeCampaignEditor(config, categories);
    const form = $('form', editor);
    $('[data-task="preview"]', form).onclick = () => {
      if (!form.reportValidity()) return;
      const values = campaignFields(form, config);
      dialog.dataset.theme = form.elements.theme.value;
      dialog.dataset.device = form.elements.device.value;
      const sample = form.elements.mode.value === 'result' ? {
        ...values, code: 'F3D-ABCD2345', status: 'available', campaignId: config.id, expiresAt: Date.now() + values.validDays * 86400000,
        categories: categories.filter((category) => values.categoryIds.includes(category.id)).map(({ name }) => name),
      } : null;
      preview.open({ ...values, id: config.id }, sample);
    };
    form.onsubmit = (event) => {
      event.preventDefault();
      void run(event.submitter, 'Salvando…', form, async () => {
        const saved = await request(config.id ? campaignEndpoint + '/' + config.id : campaignEndpoint, {
          method: config.id ? 'PUT' : 'POST', data: campaignFields(form, config),
        });
        if (signal.aborted) return;
        selected = saved.id;
        await load();
        toast('Campanha salva.');
      });
    };
  }

  async function search(next = 0, keepDetails = false) {
    const requestId = ++requestNumber;
    const results = $('#welcome-results', root);
    if (!keepDetails) $('#welcome-detail', root).textContent = '';
    const data = await request(route + '/buscar', { method: 'POST', data: { ...filters, offset: next } });
    if (signal.aborted || requestId !== requestNumber) return;
    offset = next;
    results.innerHTML = data.rows.length ? '<ul class="welcome-admin-data">' + registrationRows(data.rows) + '</ul>' : '<p class="empty">Nenhum cadastro encontrado.</p>';
    results.insertAdjacentHTML('beforeend', `<div class="actions">${offset ? action('Página anterior', 'previous') : ''}${data.more ? action('Próxima página', 'next') : ''}</div>`);
  }

  async function load() {
    ({ campaigns, defaults } = await request(campaignEndpoint));
    if (signal.aborted) return;
    const list = $('#welcome-campaigns', root);
    list.innerHTML = `<ul class="welcome-admin-data">${campaigns.map((item) => `<li><strong>${esc(item.name)}</strong> · ${item.ended ? 'Encerrada' : item.enabled ? (item.hasEligibleProducts ? 'Ativa' : 'Ativa · Sem produtos elegíveis publicados') : 'Inativa'}
      <button class="button secondary small" type="button" data-campaign="${esc(item.id)}">Editar</button></li>`).join('')}</ul>${action('Nova campanha', 'new')}`;
    renderEditor(campaigns.find((item) => item.id === selected) || defaults);
    registrations.innerHTML = registrationsMarkup(campaigns);
    const form = $('#welcome-search', root);
    if (filters) for (const [key, value] of Object.entries(filters)) if (form.elements[key]) form.elements[key].value = value;
    form.onsubmit = (event) => {
      event.preventDefault();
      filters = Object.fromEntries(new FormData(form));
      void run(event.submitter, 'Buscando…', form, () => search());
    };
    await search();
  }

  function view(row, focus = true) {
    const panel = $('#welcome-detail', root);
    if (!panel) return;
    panel.innerHTML = registrationView(row, stageLabels);
    const form = $('#welcome-registration-form', panel);
    const path = route + '/cliente/' + row.id;
    function change(button, op, values, errorArea = form) {
      return run(button, 'Salvando…', errorArea, async () => {
        const updated = await request(path + '/' + op, { method: 'POST', data: { revision: row.revision, ...values } });
        if (signal.aborted) return;
        view(updated);
        await search(offset, true);
        toast('Cadastro atualizado.');
      });
    }
    form.onsubmit = (event) => { event.preventDefault(); void change(event.submitter, 'edit', Object.fromEntries(new FormData(form))); };
    $('[data-task="copy"]', panel).onclick = () => copyText('+' + row.phone, form.elements.phone);
    const verify = $('[data-task="verify"]', panel);
    if (verify) verify.onclick = () => {
      if (confirm('Você conferiu o número na conversa recebida pelo atendimento?')) void change(verify, 'verify', {});
    };
    const recovery = $('[data-task="recovery"]', panel);
    if (recovery) recovery.onclick = () => {
      if (!confirm('Você conferiu a identidade da pessoa no atendimento? Entregue a chave somente nessa conversa.')) return;
      void run(recovery, 'Gerando…', form, async () => {
        const { secret } = await request(path + '/recovery', { method:'POST', data:{} });
        const output = $('#welcome-recovery-output', panel);
        output.innerHTML = '<p>Chave de uso único, válida por 10 minutos.</p>'
          + `<label class="field">Chave de recuperação<input readonly value="${esc(secret)}"></label>`;
        $('input', output).select();
      });
    };
    const withdraw = $('[data-task="withdraw"]', panel);
    if (withdraw) withdraw.onclick = () => { void change(withdraw, 'withdraw', {}); };
    panel.querySelectorAll('[data-coupon-task]').forEach((opForm) => {
      opForm.onsubmit = (event) => {
        event.preventDefault();
        void change(event.submitter, opForm.dataset.couponTask, Object.fromEntries(new FormData(opForm)), opForm);
      };
    });
    panel.querySelectorAll('[data-linked-order]').forEach((button) => {
      button.onclick = () => {
        void run(button, 'Abrindo…', form, async () => {
          const order = await request('/api/admin/pre-ordens/' + button.dataset.linkedOrder);
          if (!signal.aborted) showOrder(order, async () => {
            view(await request(path), false);
            await search(offset, true);
          });
        });
      };
    });
    if (focus) $('#welcome-registration', panel).focus();
  }

  root.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.task === 'new') renderEditor(defaults);
    if (button.dataset.campaign) renderEditor(campaigns.find(({ id }) => id === button.dataset.campaign));
    if (button.dataset.registration) {
      void run(button, 'Abrindo…', $('#welcome-search', root), async () => {
        const row = await request(route + '/cliente/' + button.dataset.registration);
        if (!signal.aborted) view(row);
      });
    }
    if (button.dataset.task === 'previous' || button.dataset.task === 'next') {
      void run(button, 'Buscando…', $('#welcome-search', root),
        () => search(offset + (button.dataset.task === 'previous' ? -30 : 30)));
    }
  }, { signal });
  void load().catch((error) => {
    if (!signal.aborted && validResponse(error)) registrations.innerHTML = `<p class="notice error" role="alert">${esc(error.message)}</p>`;
  });
  return () => { controller.abort(); preview.destroy(); };
}
