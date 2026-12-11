import { $, $$, api, availability, copyText, esc, formError, icon, normalize, photoMarkup, toast } from './common.js?v=6';
import { pendingButton, screenStatus } from './interface.js';
import { sendValidatedImage } from './admin-image-upload.js';
import { promotionDestination, promotionMarkup } from './promotion-view.js';

const route = '/api/admin/popups';
const labels = { draft: 'Rascunho', active: 'Ativa', inactive: 'Desativada', scheduled: 'Agendada', expired: 'Expirada', archived: 'Arquivada' };
const frequencies = { session: 'Uma vez por sessão', daily: 'Uma vez a cada 24 horas', campaign: 'Uma vez por campanha neste navegador' };
const recifeInput = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Recife', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});
const recifeLabel = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Recife', dateStyle: 'short', timeStyle: 'short' });
const localDate = (time) => time == null ? '' : recifeInput.format(time).replace(' ', 'T');
const actionButton = (name, action, style = 'secondary', glyph = '') =>
  `<button class="button small ${style}" type="button" data-promo-action="${action}">${icon(glyph)}${name}</button>`;
const options = (values, selected) => Object.entries(values).map(([value, label]) =>
  `<option value="${esc(value)}"${value === selected ? ' selected' : ''}>${esc(label)}</option>`).join('');

function period({ startsAt, endsAt }) {
  const start = startsAt == null ? 'Início a definir' : recifeLabel.format(startsAt);
  return start + (endsAt == null ? ' · Sem término' : ' até ' + recifeLabel.format(endsAt));
}

function imageEditor(slot, label, image) {
  return `<fieldset class="promo-image-settings" data-promo-image="${slot}"><legend>${label}</legend>
    <div data-promo-thumb></div>
    <label class="field">Arquivo · ${label}<input type="file" accept="image/jpeg,image/png,image/webp" data-upload></label>
    <label class="field">Texto alternativo · ${label}<input name="${slot}Alt" maxlength="180" value="${esc(image?.alt)}"></label>
    <label class="field">Enquadramento · ${label}<select name="${slot}Fit">
      ${options({ contain: 'Conter imagem inteira', cover: 'Preencher com recorte' }, image?.fit || 'contain')}</select></label>
    <label class="field">Ponto focal horizontal · ${label}<input name="${slot}X" type="range" min="0" max="100" value="${image?.x ?? 50}"></label>
    <label class="field">Ponto focal vertical · ${label}<input name="${slot}Y" type="range" min="0" max="100" value="${image?.y ?? 50}"></label>
    ${slot === 'mobile' ? actionButton('Remover imagem de celular', 'remove-mobile') : ''}
    <p data-upload-status class="helper" role="status"></p></fieldset>`;
}

export function promotionsPage(root, items, categories, optimize, validResponse) {
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  const hidden = new Set(categories.filter(({ hidden }) => hidden).map(({ id }) => id));
  const selectable = items.filter((item) => item.kind === 'product' && item.state === 'published' && !hidden.has(item.categoryId));
  let rows = [];
  let coupons = [];
  let offset = 0;
  let more = false;
  let working = false;
  let uploading = false;
  let chunkSize;
  let openEditor;
  let drawPreview;
  const request = (suffix = '', options = {}) => api(route + suffix, { ...options, signal });

  root.innerHTML = `<div class="admin-top"><h2>Pop-ups promocionais</h2>
    ${actionButton('Nova campanha', 'new', 'primary', 'plus')}</div>
    <p class="intro">Escolha as artes, o produto e as regras de exibição de cada campanha.</p>
    <div data-promo-editor></div><div data-promo-list><p role="status">Carregando campanhas…</p></div>`;
  const editor = $('[data-promo-editor]', root);
  const list = $('[data-promo-list]', root);

  async function run(button, label, task, onError = (error) => toast(error.message, 'error')) {
    if (working || uploading || signal.aborted) return;
    working = true;
    const finish = pendingButton(button, label);
    try {
      await task();
    } catch (error) {
      if (!signal.aborted && validResponse(error)) onError(error);
    } finally {
      finish();
      working = false;
    }
  }

  function drawList() {
    list.innerHTML = `<div class="admin-list">${rows.map((row) => {
      const campaign = row.published || row.draft;
      const editable = row.state !== 'archived';
      return `<article class="admin-row" data-promotion-id="${esc(row.id)}">
        <div class="promo-list-summary"><span class="promo-thumb">${photoMarkup(campaign.image)}</span><div>
          <strong>${esc(campaign.name)}</strong> <span class="badge tinted">${labels[row.state]}</span>
          ${row.draft && row.published ? '<span class="badge dim">Rascunho pendente</span>' : ''}
          <p class="helper">${row.target ? esc(row.target.name + ' · ' + row.target.code) : 'Produto a definir'}</p>
          <p class="helper">${esc(period(campaign))} · ${frequencies[campaign.frequency]} · Prioridade ${campaign.priority}</p>
          ${row.issue && row.state !== 'archived' ? '<p class="helper">' + (row.published ? 'Exibição suspensa. ' : '') + esc(row.issue) + '</p>' : ''}
        </div></div>
        <div class="actions">
          ${editable ? actionButton('Editar', 'edit', 'secondary', 'edit') : ''}
          ${editable && row.published ? actionButton(row.enabled ? 'Desativar' : 'Ativar', row.enabled ? 'desativar' : 'ativar') : ''}
          ${editable && row.published ? actionButton('Reapresentar como nova campanha', 'reapresentar') : ''}
          ${actionButton('Duplicar', 'duplicar', 'secondary', 'copy')}
          ${editable ? actionButton('Arquivar', 'arquivar', 'danger', 'archive') : ''}
        </div></article>`;
    }).join('') || '<p class="empty">Nenhuma campanha cadastrada.</p>'}</div>
    <div class="actions detail-row">${offset ? actionButton('Página anterior', 'previous') : ''}
      ${more ? actionButton('Próxima página', 'next') : ''}</div>`;
  }

  async function load(position = offset) {
    const result = await request('?offset=' + position);
    if (signal.aborted) return;
    rows = result.rows;
    coupons = result.coupons;
    more = result.more;
    offset = position;
    drawList();
  }

  function edit(row = null) {
    const campaign = row?.draft || row?.published || {
      name: '', title: '', text: '', button: 'Ver produto', startsAt: Date.now(), endsAt: null, pages: ['home'],
      frequency: 'session', priority: 0, delay: 3, enabled: true, image: null, mobile: null, productId: null,
    };
    const files = { image: campaign.image, mobile: campaign.mobile };
    let productId = campaign.productId;
    let id = row?.id;
    let revision = row?.revision;
    let format = 'desktop';
    let theme = document.documentElement.dataset.theme || 'light';
    let previewVisible = false;
    const enabled = row?.draft?.enabled ?? row?.enabled ?? true;
    editor.innerHTML = `<section class="admin-card form-card"><h3>${row ? 'Editar campanha' : 'Nova campanha'}</h3>
      <form class="admin-form">
        <label class="field">Nome interno<input name="name" maxlength="90" required value="${esc(campaign.name)}"></label>
        <div class="two-fields">
          <label class="field">Título público<input name="title" maxlength="100" value="${esc(campaign.title)}"></label>
          <label class="field">Texto do botão<input name="button" maxlength="45" value="${esc(campaign.button)}"></label>
        </div>
        <label class="field">Texto de apoio<textarea name="text" rows="2" maxlength="320">${esc(campaign.text)}</textarea></label>
        <div class="promo-images">${imageEditor('image', 'Imagem principal', files.image)}${imageEditor('mobile', 'Imagem de celular', files.mobile)}</div>
        <p class="helper">Use JPG, PNG ou WebP de até 15 MB. Use “Conter imagem inteira” para manter visíveis os textos da arte.</p>
        <fieldset><legend>Produto de destino</legend>
          <label class="field">Buscar produto publicado<input type="search" data-promo-search maxlength="100" placeholder="Nome ou código"></label>
          <p class="helper" data-promo-selected></p>
          <div class="promo-item-results" data-promo-products></div>
        </fieldset>
        <label class="field">Cupom já cadastrado<select name="couponId">${options({
          '': 'Sem cupom', ...Object.fromEntries(coupons.map(({ id, code, state }) => [id, code + (state === 'active' ? '' : ' · ' + (state === 'archived' ? 'Arquivado' : 'Desativado'))])),
        }, campaign.couponId || '')}</select></label>
        <p class="helper" data-promo-coupon-note>O cupom segue as condições cadastradas para as categorias participantes.</p>
        <div class="two-fields">
          <label class="field">Início da exibição<input type="datetime-local" name="starts" value="${esc(localDate(campaign.startsAt))}"></label>
          <label class="field">Término da exibição (opcional)<input type="datetime-local" name="ends" value="${esc(localDate(campaign.endsAt))}"></label>
        </div>
        <p class="helper">Horários de Recife (America/Recife).</p>
        <div class="two-fields">
          <label class="field">Tempo de espera (segundos)<input name="delay" type="number" min="0" max="120" step="1" value="${campaign.delay}" required></label>
          <label class="field">Prioridade<input name="priority" type="number" min="0" max="1000" step="1" value="${campaign.priority}" required></label>
        </div>
        <label class="field">Frequência<select name="frequency">${options(frequencies, campaign.frequency)}</select></label>
        <p class="helper">As regras valem por navegador e podem ser reiniciadas ao limpar seus dados. A vitrine abre no máximo uma campanha por sessão.</p>
        <fieldset><legend>Páginas de exibição</legend>
          <label class="field check"><input type="checkbox" name="pages" value="home"${campaign.pages.includes('home') ? ' checked' : ''}>Página inicial</label>
          <label class="field check"><input type="checkbox" name="pages" value="item"${campaign.pages.includes('item') ? ' checked' : ''}>Páginas de produtos</label>
        </fieldset>
        <label class="field check"><input type="checkbox" name="enabled"${enabled ? ' checked' : ''}>Ativar ao publicar</label>
        <p class="notice error" data-error role="alert" tabindex="-1" hidden></p>
        <div class="actions">${actionButton('Visualizar pop-up', 'preview', 'secondary', 'eye')}
          <button class="button secondary" type="submit" data-save-campaign="rascunho">Salvar rascunho</button>
          <button class="button primary" type="submit" data-save-campaign="publicacao">Publicar alterações</button>
          ${actionButton('Cancelar', 'cancel')}
        </div>
      </form><section class="detail-row" data-promo-preview hidden>
        <div class="admin-top"><h3 tabindex="-1">Visualizar pop-up</h3><div class="actions" data-promo-destination></div></div>
        <div class="actions detail-row">
          <div class="actions" role="group" aria-label="Dispositivo da prévia">${actionButton('Computador', 'desktop')}${actionButton('Celular', 'mobile')}</div>
          <div class="actions" role="group" aria-label="Tema da prévia">${actionButton('Tema claro', 'light')}${actionButton('Tema escuro', 'dark')}</div>
        </div><div class="promo-preview-stage detail-row" data-promo-stage></div>
      </section></section>`;
    const form = $('form', editor);
    const selectedText = $('[data-promo-selected]', form);
    const results = $('[data-promo-products]', form);
    const chosenCoupon = () => coupons.find(({ id }) => id === form.elements.couponId.value);
    const readImage = (slot, fields) => files[slot] && ({
      id: files[slot].id, alt: fields.get(slot + 'Alt'), fit: fields.get(slot + 'Fit'),
      x: Number(fields.get(slot + 'X')), y: Number(fields.get(slot + 'Y')),
    });
    function formValues() {
      const fields = new FormData(form);
      return {
        name: fields.get('name'), title: fields.get('title'), text: fields.get('text'), button: fields.get('button'),
        starts: fields.get('starts'), ends: fields.get('ends'), delay: Number(fields.get('delay')), priority: Number(fields.get('priority')),
        image: readImage('image', fields), mobile: readImage('mobile', fields), frequency: fields.get('frequency'), pages: fields.getAll('pages'),
        enabled: fields.has('enabled'), productId, couponId: fields.get('couponId') || null,
      };
    }
    function renderProducts() {
      const search = normalize($('[data-promo-search]', form).value);
      const current = items.find(({ id }) => id === productId);
      selectedText.textContent = current ? 'Selecionado · ' + current.name + ' · ' + current.code : 'Selecione o produto que a campanha deve abrir.';
      const matches = selectable.filter((item) => normalize(item.name + ' ' + item.code).includes(search));
      results.innerHTML = matches.slice(0, 12).map((item) => `<button class="promo-product-choice" type="button" data-promo-item="${esc(item.id)}" aria-pressed="${item.id === productId}">
        <span class="promo-thumb">${photoMarkup(item.photos[0])}</span><span><strong>${esc(item.name)}</strong><br>
        <span class="helper">${esc(item.code)} · ${availability[item.availability]}</span></span></button>`).join('')
        + (matches.length > 12 ? '<p class="helper">Digite mais letras para ver outros produtos.</p>' : matches.length ? '' : '<p class="helper">Nenhum produto publicado encontrado.</p>');
      const coupon = chosenCoupon();
      const note = $('[data-promo-coupon-note]', form);
      note.textContent = coupon && current && (!coupon.categoryIds.includes(current.categoryId) || current.demo || current.priceMode === 'quote')
        ? 'O produto escolhido não está entre os itens elegíveis para este cupom.'
        : 'O cupom segue as condições cadastradas para as categorias participantes.';
    }
    function drawThumb(section) {
      const slot = section.dataset.promoImage;
      const image = readImage(slot, new FormData(form));
      $('[data-promo-thumb]', section).innerHTML = image
        ? `<div class="promotion-art" style="--promo-fit:${esc(image.fit)};--promo-position:${image.x}% ${image.y}%">${photoMarkup(image)}</div>`
        : '<div class="promotion-art promotion-art-empty">' + (slot === 'mobile' ? 'Usa a imagem principal' : 'Envie a imagem principal') + '</div>';
    }
    const preview = $('[data-promo-preview]', editor);
    const stage = $('[data-promo-stage]', preview);
    drawPreview = (mode, focus = false) => {
      if (mode === 'desktop' || mode === 'mobile') format = mode;
      if (mode === 'light' || mode === 'dark') theme = mode;
      previewVisible = mode !== 'hide';
      preview.hidden = !previewVisible;
      if (!previewVisible) return;
      stage.dataset.device = format;
      stage.dataset.theme = theme;
      $$('[data-promo-action]', preview).forEach((button) => button.setAttribute('aria-pressed', String([theme, format].includes(button.dataset.promoAction))));
      const values = formValues();
      stage.innerHTML = `<div class="promotion-card">${promotionMarkup({ ...values, coupon: chosenCoupon() }, { preview: true, device: format })}</div>`;
      $('[data-promo-destination]', preview).innerHTML = productId
        ? '<a class="button small secondary" target="_blank" rel="noopener" href="' + esc(promotionDestination(productId)) + '">Testar destino</a>' : '';
      if (focus) $('h3', preview).focus();
    };

    async function upload(input) {
      const file = input.files[0];
      if (!file || uploading || working) return;
      uploading = true;
      $$('[data-upload]', form).forEach((element) => { element.disabled = true; });
      const section = input.closest('[data-promo-image]');
      const status = $('[data-upload-status]', section);
      const slot = section.dataset.promoImage;
      screenStatus(status, 'Preparando imagem…', 'loading');
      try {
        if (chunkSize === undefined) chunkSize = (await api('/api/admin/fotos-hero', { signal })).chunkSize || 0;
        const optimized = await optimize(file);
        const photo = await sendValidatedImage(file, optimized, (percent) => {
          if (!signal.aborted) status.lastElementChild.textContent = 'Enviando imagem · ' + percent + '%';
        }, signal, chunkSize);
        if (signal.aborted) return;
        files[slot] = photo;
        form.elements[slot + 'Alt'].value ||= file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').slice(0, 180);
        drawThumb(section);
        if (previewVisible) drawPreview();
        screenStatus(status, 'Imagem pronta.', 'success');
      } catch (error) {
        if (!signal.aborted && validResponse(error)) screenStatus(status, error.message, 'error');
      } finally {
        uploading = false;
        input.value = '';
        $$('[data-upload]', form).forEach((element) => { element.disabled = false; });
      }
    }

    form.addEventListener('input', (event) => {
      if (event.target.matches('[data-upload]')) return;
      if (event.target.matches('[data-promo-search]') || event.target.name === 'couponId') renderProducts();
      const image = event.target.closest('[data-promo-image]');
      if (image) drawThumb(image);
      if (previewVisible) drawPreview();
    });
    form.addEventListener('change', (event) => {
      if (event.target.matches('[data-upload]')) void upload(event.target);
    });
    editor.onclick = (event) => {
      const chosen = event.target.closest('[data-promo-item]');
      if (chosen && !working) {
        productId = chosen.dataset.promoItem;
        renderProducts();
        results.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
        if (previewVisible) drawPreview();
      }
      const copy = event.target.closest('[data-promo-copy]');
      if (copy) void copyText(copy.dataset.promoCopy);
      if (event.target.closest('[data-promo-preview-close]')) drawPreview('hide');
      if (event.target.closest('[data-promo-action="remove-mobile"]') && !uploading && !working) {
        files.mobile = null;
        form.elements.mobileAlt.value = '';
        drawThumb($('[data-promo-image="mobile"]', form));
        if (previewVisible) drawPreview();
      }
    };
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const button = event.submitter;
      const publish = button?.dataset.saveCampaign === 'publicacao';
      void run(button, publish ? 'Publicando…' : 'Salvando…', async () => {
        formError(form, '');
        const values = formValues();
        if (publish && (!values.image || !values.productId || !values.starts)) throw new Error('Confira a imagem principal, o produto de destino e a data de início.');
        if (!id) {
          id = (await request('', { method: 'POST', data: values })).id;
          revision = 1;
        } else if (!publish) {
          await request('/' + id + '/rascunho', { method: 'PUT', data: { ...values, revision } });
        }
        if (publish) await request('/' + id + '/publicacao', { method: 'PUT', data: { ...values, revision } });
        if (signal.aborted) return;
        toast(publish ? 'Campanha publicada.' : 'Rascunho salvo.');
        closeEditor();
        await load(0);
      }, (error) => formError(form, error.message));
    });

    renderProducts();
    $$('[data-promo-image]', form).forEach(drawThumb);
    form.elements.name.focus();
    openEditor = true;
  }

  function closeEditor() {
    openEditor = false;
    drawPreview = null;
    editor.replaceChildren();
    editor.onclick = null;
    $('[data-promo-action="new"]', root)?.focus({ preventScroll: true });
  }

  root.onclick = (event) => {
    const button = event.target.closest('[data-promo-action]');
    if (!button || working || uploading) return;
    const action = button.dataset.promoAction;
    const rowId = button.closest('[data-promotion-id]')?.dataset.promotionId;
    const row = rows.find(({ id }) => id === rowId);
    if (action === 'new' || action === 'edit') { edit(row); return; }
    if (action === 'cancel') { closeEditor(); return; }
    if (openEditor && action === 'preview') { drawPreview('show', true); return; }
    if (openEditor && ['desktop', 'mobile', 'light', 'dark'].includes(action)) { drawPreview(action); return; }
    if (action === 'previous' || action === 'next') {
      void run(button, 'Carregando…', () => load(offset + (action === 'previous' ? -30 : 30)));
      return;
    }
    if (!row || !['ativar', 'desativar', 'arquivar', 'duplicar', 'reapresentar'].includes(action)) return;
    if (action === 'arquivar' && !confirm('Arquivar esta campanha?')) return;
    if (action === 'reapresentar' && !confirm('Reiniciar a frequência desta campanha para os visitantes?')) return;
    void run(button, 'Atualizando…', async () => {
      const result = await request('/' + row.id + '/' + action, { method: 'POST', data: { revision: row.revision } });
      if (signal.aborted) return;
      await load(action === 'duplicar' ? 0 : offset);
      if (action === 'duplicar') edit(rows.find(({ id }) => id === result.id));
      toast({ ativar: 'Campanha ativada.', desativar: 'Campanha desativada.', arquivar: 'Campanha arquivada.',
        duplicar: 'Cópia salva como rascunho.', reapresentar: 'Frequência da campanha reiniciada.' }[action]);
    });
  };

  void run(null, '', () => load(), (error) => {
    list.innerHTML = '<p class="notice error" role="alert">' + esc(error.message) + '</p>';
  });
  return () => { lifecycle.abort(); root.onclick = null; editor.onclick = null; };
}
