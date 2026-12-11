import { $, api, esc, normalize, toast } from './common.js?v=6';
import { pendingButton } from './interface.js';

const route = '/api/admin/faixa-avisos';
const pages = [['/', 'Página inicial'], ['/#catalogo', 'Catálogo'], ['/#como-pedir', 'Como pedir'], ['/#sobre', 'Sobre a marca'], ['/#faq', 'Perguntas frequentes']];
const recifeTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Recife', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});
const localTime = (value) => value == null ? '' : recifeTime.format(value).replace(' ', 'T');
const editable = ({ messages, ...settings }) => ({ ...settings, messages: messages.map(({ startsAt, endsAt, ...message }) => ({
  ...message, starts: localTime(startsAt), ends: localTime(endsAt),
})) });
const options = (rows, value) => rows.map(([key, label]) => `<option value="${esc(key)}"${value === key ? ' selected' : ''}>${esc(label)}</option>`).join('');
const isSame = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function announcementPage(root, items, categories, validResponse) {
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  const published = items.filter(({ state, categoryId }) => state === 'published' && !categories.find(({ id }) => id === categoryId)?.hidden);
  const occupied = new Set(published.map(({ categoryId }) => categoryId));
  const targets = {
    product: published.filter(({ kind }) => kind === 'product').map(({ id, code, name }) => [id, name + ' · ' + code]),
    category: categories.filter(({ id, hidden, show_empty }) => !hidden && (show_empty || occupied.has(id))).map(({ id, name }) => [id, name]),
    page: pages,
  };
  let saved;
  let bar;
  let busy = false;
  let previewTimer;
  let previewRequest;
  let previewResize;
  let theme = document.documentElement.dataset.theme || 'light';

  root.innerHTML = `<h3>Faixa de avisos</h3>
    <p class="notice error" data-announcement-error role="alert" hidden></p>
    <p class="helper" data-announcement-status role="status">Carregando faixa de avisos…</p>
    <div data-announcement-editor></div>
    <section class="admin-card announcement-preview" aria-label="Prévia da faixa de avisos" data-announcement-preview hidden>
      <h3>Prévia da faixa</h3>
      <div class="actions detail-row">
        <div class="actions" role="group" aria-label="Dispositivo da prévia">
          <button type="button" class="chip" data-preview-device="desktop" aria-pressed="true">Computador</button>
          <button type="button" class="chip" data-preview-device="mobile" aria-pressed="false">Celular</button>
        </div>
        <div class="actions" role="group" aria-label="Tema da prévia">
          <button type="button" class="chip" data-preview-theme="light">Tema claro</button>
          <button type="button" class="chip" data-preview-theme="dark">Tema escuro</button>
        </div>
      </div>
      <p class="helper" data-preview-message role="status"></p>
      <iframe title="Prévia funcional da faixa de avisos" sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox" hidden></iframe>
    </section>`;
  const editor = $('[data-announcement-editor]', root);
  const preview = $('[data-announcement-preview]', root);
  const frame = $('iframe', preview);
  const status = $('[data-announcement-status]', root);
  const error = $('[data-announcement-error]', root);
  const previewMessage = $('[data-preview-message]', preview);

  function report(message = '') {
    error.textContent = message;
    error.hidden = !message;
  }

  function sync() {
    const live = editable(saved.published);
    const stored = saved.draft ? editable(saved.draft) : live;
    $('[data-action="save"]', editor).disabled = busy || isSame(bar, stored);
    $('[data-action="publish"]', editor).disabled = busy || (isSame(bar, live) && !saved.draft && saved.revision !== 0);
    $('[data-action="disable"]', editor).disabled = busy || !saved.published.enabled;
    $('[data-action="add"]', editor).disabled = busy || bar.messages.length >= 20;
    $('form', editor).inert = busy;
    status.textContent = !isSame(bar, stored) ? 'Alterações ainda não salvas.'
      : saved.draft ? 'Rascunho salvo. A vitrine usa a versão publicada.'
      : saved.published.enabled ? 'A faixa está ativa na vitrine.' : 'A faixa está desativada na vitrine.';
  }

  function linkChoices(kind, chosen, search = '') {
    const matches = (targets[kind] || []).filter(([key, label]) => key === chosen || normalize(label).includes(normalize(search.trim())));
    if (chosen && !matches.some(([key]) => key === chosen)) matches.unshift([chosen, 'Destino indisponível']);
    return options([['', 'Selecione um destino'], ...matches], chosen);
  }

  function messageFields(message, position) {
    const name = message.link?.kind || '';
    const key = message.link?.target || '';
    return `<fieldset><legend>Mensagem ${position + 1}</legend>
      <label class="field">Texto da mensagem<input type="text" data-message="text" value="${esc(message.text)}" maxlength="200" required></label>
      <label class="field check"><input type="checkbox" data-message="active" ${message.active ? 'checked' : ''}>Mensagem ativa</label>
      <div class="two-fields">
        <label class="field">Tipo de destino<select data-message="kind">${options([['', 'Sem link'], ['product', 'Produto'], ['category', 'Categoria'], ['page', 'Página interna']], name)}</select></label>
        <div data-link-fields ${name ? '' : 'hidden'}>
          <label class="field" data-search-label ${name === 'page' ? 'hidden' : ''}>Buscar destino<input type="search" data-target-search></label>
          <div class="field"><label for="announcement-target-${position}">Destino</label>
            <select id="announcement-target-${position}" data-message="target">${linkChoices(name, key)}</select></div>
        </div>
      </div>
      <div class="two-fields">
        <label class="field">Início (opcional)<input type="datetime-local" data-message="starts" value="${esc(message.starts)}"></label>
        <label class="field">Término (opcional)<input type="datetime-local" data-message="ends" value="${esc(message.ends)}"></label>
      </div>
      <div class="actions">
        <button type="button" class="button secondary small" data-action="up" ${position ? '' : 'disabled'}>Mover para antes</button>
        <button type="button" class="button secondary small" data-action="down" ${position < bar.messages.length - 1 ? '' : 'disabled'}>Mover para depois</button>
        <button type="button" class="button danger small" data-action="remove">Remover mensagem</button>
      </div></fieldset>`;
  }

  function renderMessages() {
    $('.announcement-messages', editor).innerHTML = bar.messages.map((message, index) => `<li data-announcement-index="${index}">${messageFields(message, index)}</li>`).join('');
    sync();
  }

  function renderEditor() {
    const colors = (name, label) => `<fieldset><legend>Tema ${label}</legend>
      <div class="two-fields"><label class="field">Fundo no tema ${label}<input type="color" data-bar="${name}.background" value="${esc(bar[name].background)}"></label>
      <label class="field">Texto no tema ${label}<input type="color" data-bar="${name}.text" value="${esc(bar[name].text)}"></label></div></fieldset>`;
    editor.innerHTML = `<form class="admin-card announcement-editor">
      <label class="field check"><input type="checkbox" data-bar="enabled" ${bar.enabled ? 'checked' : ''}>Exibir faixa de avisos</label>
      <div class="two-fields">
        <label class="field">Apresentação<select data-bar="mode">${options([['scroll', 'Rolagem contínua'], ['static', 'Estática']], bar.mode)}</select></label>
        <label class="field">Direção<select data-bar="direction">${options([['left', 'Da direita para a esquerda'], ['right', 'Da esquerda para a direita']], bar.direction)}</select></label>
      </div>
      <label class="field">Velocidade <output>${bar.speed} px/s</output><input type="range" data-bar="speed" min="20" max="120" value="${bar.speed}"></label>
      <div class="two-fields">${colors('light', 'claro')}${colors('dark', 'escuro')}</div>
      <p class="helper">Use o horário de Recife para agendar mensagens.</p>
      <ol class="announcement-messages"></ol>
      <div class="actions"><button type="button" class="button secondary" data-action="add">Adicionar mensagem</button></div>
      <div class="actions">
        <button type="button" class="button secondary" data-action="preview">Visualizar</button>
        <button type="button" class="button secondary" data-action="save">Salvar rascunho</button>
        <button type="button" class="button primary" data-action="publish">Publicar alterações</button>
        <button type="button" class="button danger" data-action="disable">Desativar faixa</button>
      </div></form>`;
    renderMessages();
  }

  function setTheme() {
    if (frame.contentDocument) frame.contentDocument.documentElement.dataset.theme = theme;
    for (const button of preview.querySelectorAll('[data-preview-theme]')) button.setAttribute('aria-pressed', String(button.dataset.previewTheme === theme));
  }

  function refreshPreview() {
    if (preview.hidden) return;
    clearTimeout(previewTimer);
    previewRequest?.abort();
    previewTimer = setTimeout(async () => {
      const controller = new AbortController();
      previewRequest = controller;
      const sample = { ...bar, messages: bar.messages.filter(({ text }) => text.trim()).map((message) => (
        message.link && !message.link.target ? { ...message, link: null } : message)) };
      try {
        const result = await api(route + '/previa', { method: 'POST', data: { bar: sample }, signal: controller.signal });
        if (signal.aborted || controller.signal.aborted) return;
        frame.hidden = !result.html.includes('<announcement-bar');
        frame.srcdoc = result.html;
        previewMessage.textContent = frame.hidden ? 'Nenhuma mensagem ativa para visualizar.' : 'A prévia inclui mensagens ativas agendadas.';
      } catch (failure) {
        if (!controller.signal.aborted && !signal.aborted && validResponse(failure)) previewMessage.textContent = failure.message;
      }
    }, 180);
  }

  frame.addEventListener('load', () => {
    previewResize?.disconnect();
    if (!frame.contentDocument?.body || frame.hidden) return;
    setTheme();
    const body = frame.contentDocument.body;
    const fit = () => { frame.style.height = Math.ceil(body.getBoundingClientRect().height) + 'px'; };
    previewResize = new ResizeObserver(fit);
    previewResize.observe(body);
    fit();
  }, { signal });

  function changed() { report(); sync(); refreshPreview(); }

  editor.addEventListener('submit', (event) => event.preventDefault(), { signal });
  editor.addEventListener('input', (event) => {
    const control = event.target;
    const row = control.closest('[data-announcement-index]');
    const key = control.dataset.bar;
    if (key) {
      const [property, color] = key.split('.');
      if (color) bar[property][color] = control.value;
      else if (property === 'enabled') bar.enabled = control.checked;
      else if (property === 'speed') {
        bar.speed = Number(control.value);
        $('output', editor).textContent = bar.speed + ' px/s';
      } else bar[property] = control.value;
    } else if (row) {
      const message = bar.messages[Number(row.dataset.announcementIndex)];
      const field = control.dataset.message;
      const target = $('[data-message="target"]', row);
      if (control.hasAttribute('data-target-search')) {
        target.innerHTML = linkChoices(message.link?.kind, message.link?.target, control.value);
        return;
      }
      if (field === 'kind') {
        const kind = control.value;
        message.link = kind ? { kind, target: '' } : null;
        $('[data-link-fields]', row).hidden = !kind;
        $('[data-search-label]', row).hidden = kind === 'page';
        $('[data-target-search]', row).value = '';
        target.innerHTML = linkChoices(kind, '');
      } else if (field === 'target') message.link.target = control.value;
      else if (field) message[field] = field === 'active' ? control.checked : control.value;
    } else return;
    changed();
  }, { signal });

  async function save(action, button) {
    const disabling = action === 'disable';
    if (busy || (!disabling && !$('form', editor).reportValidity())) return;
    const unchanged = isSame(bar, editable(saved.published));
    const finish = pendingButton(button, 'Salvando…');
    busy = true;
    report();
    sync();
    try {
      const endpoint = { save: 'rascunho', publish: 'publicacao', disable: 'desativar' }[action];
      const data = disabling ? { revision: saved.revision } : { revision: saved.revision, bar };
      saved = await api(route + '/' + endpoint, { method: 'PUT', data, signal });
      if (signal.aborted) return;
      if (action !== 'disable' || unchanged) {
        bar = editable(saved.draft || saved.published);
        renderEditor();
      }
      toast({ save: 'Rascunho da faixa salvo.', publish: 'Faixa de avisos publicada.', disable: 'Faixa de avisos desativada.' }[action]);
      refreshPreview();
    } catch (failure) {
      if (!signal.aborted && validResponse(failure)) report(failure.message);
    } finally {
      finish();
      busy = false;
      if (!signal.aborted) sync();
    }
  }

  root.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button || !saved || busy) return;
    const action = button.dataset.action;
    if (button.dataset.previewDevice) {
      preview.dataset.device = button.dataset.previewDevice;
      for (const choice of preview.querySelectorAll('[data-preview-device]')) choice.setAttribute('aria-pressed', String(choice === button));
    }
    if (button.dataset.previewTheme) { theme = button.dataset.previewTheme; setTheme(); }
    if (action === 'preview') {
      preview.hidden = false;
      setTheme();
      refreshPreview();
      preview.scrollIntoView({ block: 'nearest' });
    }
    if (['save', 'publish', 'disable'].includes(action)) void save(action, button);
    if (action === 'add') {
      bar.messages.push({ text: '', active: true, link: null, starts: '', ends: '' });
      renderMessages();
      $('[data-announcement-index="' + (bar.messages.length - 1) + '"] input', editor)?.focus();
      changed();
    }
    const row = button.closest('[data-announcement-index]');
    if (!row) return;
    const index = Number(row.dataset.announcementIndex);
    if (action === 'remove') bar.messages.splice(index, 1);
    else if (['up', 'down'].includes(action)) bar.messages.splice(index + (action === 'up' ? -1 : 1), 0, bar.messages.splice(index, 1)[0]);
    else return;
    renderMessages();
    const next = action === 'remove' ? Math.min(index, bar.messages.length - 1) : index + (action === 'up' ? -1 : 1);
    const updated = $('[data-announcement-index="' + next + '"]', editor);
    const focus = updated && ($('[data-action="' + action + '"]:not(:disabled)', updated) || $('[data-message="text"]', updated));
    (focus || $('[data-action="add"]', editor)).focus({ preventScroll: true });
    changed();
  }, { signal });

  void api(route, { signal }).then((initial) => {
    if (signal.aborted) return;
    saved = initial;
    bar = editable(initial.draft || initial.published);
    renderEditor();
  }, (failure) => {
    if (!signal.aborted && validResponse(failure)) { status.textContent = ''; report(failure.message); }
  });

  return () => { lifecycle.abort(); clearTimeout(previewTimer); previewRequest?.abort(); previewResize?.disconnect(); };
}
