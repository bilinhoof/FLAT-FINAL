import { welcomePage } from './admin-welcome.js';
import { promotionsPage } from './admin-promotions.js';
import { $, $$, api, availability, copyText, currency, drawIcons, esc, formError, icon, normalize, orderLineMarkup, photoMarkup, priceMarkup, toast, totalMarkup, useDialogs } from './common.js?v=6';
import { couponsPage } from './admin-coupons.js';
import { heroPhotosPage } from './admin-hero.js?v=7';
import { announcementPage } from './admin-announcement.js';
import { agendaPage, collectionsPage } from './admin-production.js?v=3';
import { closeDialog, patchList, pendingButton, screenStatus, showDialog } from './interface.js';
import { createDisplayVariant } from './admin-image-upload.js';

const main = $('#admin-main');
const dialog = $('#admin-dialog');
const dialogBody = $('#admin-dialog-body');
const states = { draft: 'Rascunho', published: 'Publicado', archived: 'Arquivado' };
const statusLabels = { registered: 'Registrada no site', handling: 'Em atendimento', confirmed: 'Confirmada', awaiting_approval: 'Aguardando aprovação', production: 'Em produção', ready: 'Pronta para entrega', completed: 'Concluída', cancelled: 'Cancelada' };
const types = { product: 'Produto', service: 'Serviço' };
const modes = { fixed: 'Preço fixo', from: 'A partir de', quote: 'Sob consulta' };
const tabs = { inicio: 'Visão geral', itens: 'Produtos e serviços', categorias: 'Categorias', colecoes: 'Coleções', 'pre-ordens': 'Pré-ordens', agenda: 'Agenda de produção', cupons: 'Cupons de desconto', cadastros: 'Cadastros', popups: 'Pop-ups promocionais', configuracoes: 'Configurações', conta: 'Minha conta' };
const initialItem = { code: '', name: '', kind: 'product', categoryId: '', short: '', description: '', unit: 'unidade', minimum: 1, increment: 1,
  turnaround: '', availability: 'made_to_order', featured: false, sort: 0, state: 'draft', priceMode: 'quote', cents: null, photos: [], fields: [] };
const signup = document.body.dataset.setup === 'yes';
let data;
let active = 'inicio';
let editingItem = null;
let editingCategory = null;
let orderOffset = 0;
let disposePage;
const filters = { query: '', state: '', kind: '', category: '', availability: '' };

const yes = (value, expected) => value === expected ? 'selected' : '';
const check = (value) => value ? 'checked' : '';
const notice = '<p class="notice error" data-error tabindex="-1" role="alert" hidden></p>';
const actionIcons = Object.freeze({
  'Editar': 'edit', 'Prévia': 'eye', 'Ver pré-ordem': 'eye', 'Visualizar antes de publicar': 'eye',
  'Duplicar': 'copy', 'Arquivar': 'archive', 'Remover': 'trash', 'Excluir': 'trash', 'Excluir pré-ordem': 'trash',
  'Cadastrar item': 'plus', 'Novo item': 'plus', 'Nova categoria': 'plus', 'Adicionar campo': 'plus', 'Substituir': 'upload',
});
const small = (label, attr, classes = 'secondary') => `<button type="button" class="button small ${classes}" ${attr}>${icon(actionIcons[label])}${label}</button>`;
const input = (label, name, value = '', attrs = '', type = 'text') => `<label class="field">${label}<input type="${type}" name="${esc(name)}" value="${esc(value)}" ${attrs}></label>`;
const select = (label, name, value, options, attrs = '') => `<label class="field">${label}<select name="${esc(name)}" ${attrs}>
  ${Object.entries(options).map(([key, text]) => `<option value="${esc(key)}" ${yes(key, value)}>${esc(text)}</option>`).join('')}</select></label>`;
const textArea = (label, name, value = '', max = 700) => `<label class="field">${label}<textarea name="${esc(name)}" maxlength="${max}" rows="3">${esc(value)}</textarea></label>`;
const checkbox = (label, name, value) => `<label class="field check"><input type="checkbox" name="${esc(name)}" ${check(value)}> ${label}</label>`;
const number = (label, name, value, min, max) => input(label, name, value, `required min="${min}" max="${max}" step="1"`, 'number');
const real = (value) => value == null ? '' : (value / 100).toFixed(2).replace('.', ',');
const formData = (form) => Object.fromEntries(new FormData(form));

function cents(value) {
  const text = String(value || '').trim();
  if (!/^\d{1,6}([,.]\d{1,2})?$/.test(text)) throw new Error('Informe um valor em reais com até duas casas decimais.');
  const [whole, decimal = '0'] = text.split(/[,.]/);
  return Number(whole) * 100 + Number(decimal.padEnd(2, '0'));
}

function validResponse(error) {
  if (error.status === 401 && document.body.dataset.auth === 'yes') {
    location.assign('/admin');
    return false;
  }
  return true;
}

async function submit(form, task, success) {
  const button = $('button[type="submit"]', form);
  if (button.disabled) return;
  const label = button.textContent.trim();
  const finish = pendingButton(button, label === 'Entrar' ? 'Entrando…'
    : label.startsWith('Criar') ? 'Criando…' : 'Salvando…');
  formError(form, '');
  try {
    await task();
    if (success) toast(success);
  } catch (error) {
    if (validResponse(error)) formError(form, error.message);
  } finally {
    finish();
  }
}

async function refresh() {
  data = await api('/api/admin');
}

function login() {
  main.innerHTML = `<section class="admin-card login-card"><p class="eyebrow">Área administrativa</p>
    <h1>${signup ? 'Primeiro acesso' : 'Entrar no painel'}</h1>
    <p class="intro">${signup ? 'Use a chave configurada na hospedagem para cadastrar a primeira conta.' : 'Use o e-mail e a senha da sua conta.'}</p>
    <form class="admin-form">
      ${signup ? input('Chave de configuração', 'key', '', 'required autocomplete="off" maxlength="256"', 'password') : ''}
      ${input('E-mail', 'email', '', 'required autocomplete="username" maxlength="180"', 'email')}
      ${input('Senha', 'password', '', `required autocomplete="${signup ? 'new-password' : 'current-password'}" maxlength="160" ${signup ? 'minlength="12"' : ''}`, 'password')}
      ${notice}
      <button class="button primary" type="submit">${signup ? 'Criar conta administrativa' : 'Entrar'}</button>
    </form>
  </section>`;
  $('form', main).onsubmit = (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    void submit(form, async () => {
      await api('/api/auth/' + (signup ? 'configurar' : 'login'), { method: 'POST', data: formData(form) });
      location.reload();
    });
  };
}

function header() {
  main.innerHTML = `<div class="admin-top"><div><p class="eyebrow">Área administrativa</p><h1>Painel</h1><p class="subtle">${esc(data.email)}</p></div>
    ${small('Sair', 'id="logout"')}</div>
    <nav class="admin-tabs" aria-label="Áreas do painel">${Object.entries(tabs).map(([slug, label]) =>
      `<a class="chip" href="#${slug}" ${active === slug ? 'aria-current="page"' : ''}>${slug === 'configuracoes' ? icon('gear') : ''}${label}</a>`).join('')}</nav>
    <section id="admin-content" aria-label="${tabs[active]}"></section>`;
  $('#logout').onclick = async (event) => {
    event.currentTarget.disabled = true;
    try {
      await api('/api/auth/sair', { method: 'POST', data: {} });
      location.assign('/admin');
    } catch (error) {
      if (validResponse(error)) toast(error.message, 'error');
      $('#logout').disabled = false;
    }
  };
  return $('#admin-content');
}

function dashboard(root) {
  const published = data.items.filter((item) => item.state === 'published').length;
  const drafts = data.items.filter((item) => item.state === 'draft').length;
  const unavailable = data.items.filter((item) => item.availability === 'unavailable' && item.state !== 'archived').length;
  root.innerHTML = `<h2>Visão geral</h2><div class="metrics">
    ${[[published, 'Produtos e serviços publicados'], [drafts, 'Rascunhos'], [unavailable, 'Indisponíveis'], [data.orderCount, 'Pré-ordens registradas']].map(([value, label]) =>
      `<div class="admin-card metric"><strong>${value}</strong><span>${label}</span></div>`).join('')}
    </div><div class="admin-card">
      <h2>Atalhos</h2><div class="actions">${small('Cadastrar item', 'data-new-item', 'primary')}<a class="button secondary small" href="#configuracoes">Editar site</a><a class="button secondary small" href="#pre-ordens">Consultar pré-ordens</a></div>
    </div><div class="admin-card">
      <h2>Catálogo de demonstração</h2>
      <p class="intro">Adicione exemplos identificados para explorar preços e opções sem registrar pré-ordens de teste no WhatsApp.</p>
      <div class="actions">${small('Adicionar exemplos', 'id="demo-add"')}${small('Remover exemplos', 'id="demo-remove"', 'danger')}</div>
    </div>`;
  $('[data-new-item]', root).onclick = () => {
    editingItem = structuredClone(initialItem);
    location.hash = 'itens';
  };
  for (const [selector, method] of [['#demo-add', 'POST'], ['#demo-remove', 'DELETE']]) {
    $(selector).onclick = async (event) => {
      if (method === 'DELETE' && !confirm('Remover os produtos e as categorias de demonstração?')) return;
      const button = event.currentTarget;
      button.disabled = true;
      try {
        await api('/api/admin/demonstracao', { method, ...(method === 'POST' ? { data: {} } : {}) });
        await refresh();
        render();
        toast(method === 'POST' ? 'Exemplos adicionados.' : 'Exemplos removidos.');
      } catch (error) {
        if (validResponse(error)) toast(error.message, 'error');
      } finally {
        button.disabled = false;
      }
    };
  }
}

function itemList(root) {
  const allCategories = Object.fromEntries(data.categories.map((category) => [category.id, category.name]));
  root.innerHTML = `<div class="admin-top"><h2>Produtos e serviços</h2>${small('Novo item', 'data-new-item', 'primary')}</div>
    <form class="admin-card admin-form" id="admin-filters">
      ${input('Buscar cadastro', 'query', filters.query, 'placeholder="Nome, código ou descrição"')}
      <div class="two-fields">
        ${select('Estado', 'state', filters.state, { '': 'Todos os estados', ...states })}
        ${select('Tipo', 'kind', filters.kind, { '': 'Todos os tipos', ...types })}
        ${select('Categoria', 'category', filters.category, { '': 'Todas as categorias', ...allCategories })}
        ${select('Disponibilidade', 'availability', filters.availability, { '': 'Todas', ...availability })}
      </div>
    </form><div class="admin-list" id="admin-item-list"></div>`;
  function drawList() {
    const phrase = normalize(filters.query.trim());
    const items = data.items.filter((item) => (!filters.state || item.state === filters.state) && (!filters.kind || item.kind === filters.kind)
      && (!filters.category || item.categoryId === filters.category) && (!filters.availability || item.availability === filters.availability)
      && normalize([item.name, item.code, item.short, item.description].join(' ')).includes(phrase));
    patchList($('#admin-item-list'), items.length ? items.map((item) => `
      <div class="admin-row" data-item-id="${esc(item.id)}"><div><strong>${esc(item.name)}</strong>
        ${item.demo ? '<span class="badge tinted">Exemplo</span>' : ''}${item.needsReview ? '<span class="badge dim">Espelho FLAT3D · revisar</span>' : ''}<br><span class="helper">${esc(item.code)} · ${states[item.state]} · ${availability[item.availability]}${item.featured ? ' · Destaque' : ''}${item.originSlug ? ' · Endereço original: ' + esc(item.originSlug) : ''}</span></div>
        <div class="actions">${small('Editar', 'data-item-action="edit"')}${small('Prévia', 'data-item-action="preview"')}
        ${small('Duplicar', 'data-item-action="duplicate"')}
        ${item.state === 'draft' && !item.needsReview ? small('Publicar', 'data-item-action="published"', 'primary') : ''}
        ${item.state === 'draft' && item.needsReview ? '<span class="helper">Edite e salve para liberar a publicação</span>' : ''}
        ${item.state === 'published' ? small('Despublicar', 'data-item-action="draft"') : ''}
        ${item.state === 'archived' ? small('Reativar como rascunho', 'data-item-action="draft"') : small('Arquivar', 'data-item-action="archived"', 'danger')}</div>
      </div>`).join('') : '<p class="empty">Nenhum item encontrado.</p>', 'data-item-id');
  }
  $('[data-new-item]', root).onclick = () => {
    editingItem = structuredClone(initialItem);
    itemEditor(root);
  };
  $('#admin-filters').addEventListener('input', (event) => {
    Object.assign(filters, formData(event.currentTarget));
    drawList();
  });
  $('#admin-filters').onsubmit = (event) => event.preventDefault();
  $('#admin-item-list').onclick = async (event) => {
    const button = event.target.closest('[data-item-action]');
    if (!button) return;
    const item = data.items.find((row) => row.id === button.closest('[data-item-id]').dataset.itemId);
    const action = button.dataset.itemAction;
    if (action === 'preview') {
      previewItem(item);
      return;
    }
    if (action === 'edit' || action === 'duplicate') {
      editingItem = structuredClone(item);
      if (action === 'duplicate') editingItem = { ...editingItem, id: undefined, demo: false, code: '', name: (item.name + ' (cópia)').slice(0, 100), state: 'draft' };
      itemEditor(root);
      return;
    }
    if (action === 'archived' && !confirm('Arquivar este item e removê-lo do catálogo?')) return;
    button.disabled = true;
    try {
      await api('/api/admin/itens/' + item.id, { method: 'PATCH', data: { state: action } });
      await refresh();
      drawList();
      toast('Estado atualizado.');
    } catch (error) {
      if (validResponse(error)) toast(error.message, 'error');
    } finally {
      button.disabled = false;
    }
  };
  drawList();
}

function previewItem(item) {
  dialogBody.innerHTML = `<div class="admin-modal-content"><p class="eyebrow">Prévia do item</p><div class="item-detail detail-row">
    <div class="detail-image">${photoMarkup(item.photos[0], { kind: item.kind })}
      ${item.photos.length > 1 ? `<div class="thumbnails">${item.photos.slice(1).map((photo) => `<span class="thumb">${photoMarkup(photo)}</span>`).join('')}</div>` : ''}</div>
    <div><p class="eyebrow">${esc(item.category || types[item.kind])}${item.code ? ' · ' + esc(item.code) : ''}</p>
      <h2>${esc(item.name)}</h2><span class="badge tinted">${availability[item.availability]}</span>
      <p class="description">${esc(item.description || item.short)}</p>
      ${priceMarkup(item)}
      <p class="detail-row helper">Mínimo ${item.minimum} · Incremento de ${item.increment}</p>
      ${item.turnaround ? '<p class="helper">' + esc(item.turnaround) + '</p>' : ''}
      ${item.fields.length ? '<ul>' + item.fields.map((part) => `<li>${esc(part.label)}${part.required ? ' (obrigatório)' : ''}${part.options.length ? ' · ' + part.options.map((option) => esc(option.label) + (option.extra ? ' (+' + currency(option.extra) + ')' : '')).join(', ') : ''}</li>`).join('') + '</ul>' : ''}
    </div></div></div>`;
  showDialog(dialog);
}

function readItem(form, item) {
  const values = formData(form);
  return { ...item, ...values, minimum: Number(values.minimum), increment: Number(values.increment), sort: Number(values.sort),
    featured: values.featured === 'on', cents: values.priceMode === 'quote' ? null : cents(values.price || '0'),
    fields: item.fields.map(({ options, ...part }) => ({ ...part, options: options.map(({ price, ...option }) => ({
      ...option, extra: price == null ? option.extra : cents(price || '0'),
    })) })),
  };
}

function itemEditor(root) {
  const item = editingItem;
  const categories = { '': 'Sem categoria', ...Object.fromEntries(data.categories.map(({ id, name }) => [id, name])) };
  root.innerHTML = `<div class="admin-top"><h2>${item.id ? 'Editar item' : 'Cadastrar item'}</h2>${small('Voltar à lista', 'id="item-back"')}</div>
    <section class="admin-card form-card"><form class="admin-form" id="item-editor">
      <div class="two-fields">${input('Nome', 'name', item.name, 'required maxlength="100"')}
        <label class="field">Código do item <input value="${esc(item.code || 'Gerado ao salvar')}" readonly></label></div>
      <div class="two-fields">${select('Tipo', 'kind', item.kind, types)}${select('Categoria', 'categoryId', item.categoryId || '', categories)}</div>
      ${input('Descrição curta', 'short', item.short, 'maxlength="220"')}${textArea('Descrição completa', 'description', item.description, 3600)}
      <fieldset><legend>Preço e quantidade</legend>
        <div class="two-fields">${select('Modalidade', 'priceMode', item.priceMode, modes)}<div id="price-input">${input('Preço em R$', 'price', real(item.cents), 'inputmode="decimal" maxlength="12"')}</div></div>
        <div class="two-fields">${number('Quantidade mínima', 'minimum', item.minimum, 1, 10000)}${number('Incremento', 'increment', item.increment, 1, 10000)}</div>
        ${input('Unidade de cobrança', 'unit', item.unit, 'required maxlength="40"')}
      </fieldset>
      <div class="two-fields">${select('Disponibilidade', 'availability', item.availability, availability)}${input('Prazo estimado', 'turnaround', item.turnaround, 'maxlength="145"')}</div>
      <div class="two-fields">${select('Estado', 'state', item.state, states)}${number('Ordem no catálogo', 'sort', item.sort, -10000, 10000)}</div>
      ${checkbox('Destacar na página inicial', 'featured', item.featured)}
      <fieldset><legend>Galeria de fotos</legend>
        <p class="helper">A primeira foto aparece no cartão do catálogo. Envie JPG, PNG ou WebP de até 15 MB.</p>
        <div class="photo-gallery" id="gallery"></div>
        <label class="field">Adicionar fotos <input type="file" id="gallery-upload" accept="image/jpeg,image/png,image/webp" multiple></label>
        <p class="helper" id="gallery-status" aria-live="polite"></p>
      </fieldset>
      <fieldset><legend>Personalização</legend>
        <div class="option-list" id="fields-list"></div>
        ${small('Adicionar campo', 'id="add-field"')}
      </fieldset>
      ${notice}<div class="actions"><button type="submit" class="button primary">${icon('save')}Salvar item</button>${small('Visualizar antes de publicar', 'id="preview-item"')}</div>
    </form></section>`;
  const form = $('#item-editor');
  const price = $('[name="price"]', form);
  function priceState() {
    const disabled = $('[name="priceMode"]', form).value === 'quote';
    $('#price-input').hidden = disabled;
    price.required = !disabled;
  }
  $('[name="priceMode"]', form).onchange = priceState;
  priceState();
  $('#item-back').onclick = () => { editingItem = null; itemList(root); };
  $('#preview-item').onclick = () => {
    try {
      const formItem = readItem(form, item);
      if (!formItem.name.trim()) throw new Error('Informe o nome do item para visualizar.');
      previewItem({ ...formItem, category: categories[formItem.categoryId] });
    } catch (error) {
      formError(form, error.message);
    }
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    void submit(form, async () => {
      const formItem = readItem(form, item);
      await api('/api/admin/itens' + (item.id ? '/' + item.id : ''), { method: item.id ? 'PUT' : 'POST', data: formItem });
      await refresh();
      editingItem = null;
      itemList(root);
    }, 'Item salvo.');
  };
  galleryEditor(item.photos, form, '#gallery', '#gallery-upload', '#gallery-status');
  customizationEditor(item);
}

function key() {
  const random = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(random, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function customizationEditor(item) {
  const list = $('#fields-list');
  const renderFields = () => {
    list.innerHTML = item.fields.map((part, index) => `<div class="variant" data-field-index="${index}">
      <div class="two-fields">${input('Nome do campo', 'label', part.label, 'maxlength="65" required')}
        ${select('Tipo de campo', 'type', part.type, { text: 'Texto', select: 'Lista de opções' })}</div>
      ${checkbox('Preenchimento obrigatório', 'required', part.required)}
      ${part.type === 'select' ? `${checkbox('Mostrar escolhas não pessoais no resumo compartilhável', 'share', part.share)}
        ${part.options.map((option, i) => `<div class="option-row" data-option-index="${i}">
          ${input('Opção', 'label', option.label, 'maxlength="75" required')}
          ${input('Acréscimo em R$ por unidade', 'optionPrice', option.price ?? real(option.extra), 'inputmode="decimal" maxlength="10"')}
          ${small('Remover', 'data-variant-action="remove-option"', 'danger')}</div>`).join('')}
        ${small('Adicionar opção', 'data-variant-action="add-option"')}` : ''}
      ${small('Remover campo', 'data-variant-action="remove-field"', 'danger')}
    </div>`).join('');
  };
  const createOption = () => ({ id: key(), label: '', extra: 0 });
  $('#add-field').onclick = () => {
    if (item.fields.length >= 12) return toast('Limite de 12 campos.', 'error');
    item.fields.push({ id: key(), label: '', type: 'text', required: false, share: false, options: [] });
    renderFields();
    $$('.variant').at(-1).querySelector('input').focus();
  };
  list.oninput = (event) => {
    const target = event.target;
    const block = target.closest('[data-field-index]');
    if (!block || !target.name) return;
    const part = item.fields[Number(block.dataset.fieldIndex)];
    const row = target.closest('[data-option-index]');
    const entity = row ? part.options[Number(row.dataset.optionIndex)] : part;
    entity[target.name === 'optionPrice' ? 'price' : target.name] = target.type === 'checkbox' ? target.checked : target.value;
    if (target.name === 'type') {
      if (part.type === 'select' && !part.options.length) part.options.push(createOption());
      renderFields();
      $$('[name="type"]', list)[Number(block.dataset.fieldIndex)]?.focus();
    }
  };
  list.onclick = (event) => {
    const button = event.target.closest('[data-variant-action]');
    if (!button) return;
    const index = Number(button.closest('[data-field-index]').dataset.fieldIndex);
    const part = item.fields[index];
    const action = button.dataset.variantAction;
    if (action === 'remove-field') {
      if (part.label && !confirm('Remover este campo de personalização?')) return;
      item.fields.splice(index, 1);
    } else if (action === 'add-option') {
      if (part.options.length >= 18) return toast('Limite de 18 opções.', 'error');
      part.options.push(createOption());
    } else {
      part.options.splice(Number(button.closest('[data-option-index]').dataset.optionIndex), 1);
    }
    renderFields();
    const same = $$('[data-field-index]', list)[index];
    if (action === 'add-option') $$('[data-option-index] input[name="label"]', same).at(-1)?.focus();
    else (same?.querySelector('input') || $('#add-field')).focus();
  };
  renderFields();
}

async function optimize(file) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('Use JPG, PNG ou WebP.');
  if (file.size > 15000000) throw new Error('Cada foto deve ter até 15 MB.');
  let image;
  try {
    image = await createImageBitmap(file);
  } catch {
    const url = URL.createObjectURL(file);
    try {
      image = new Image();
      image.src = url;
      await image.decode();
    } catch {
      throw new Error('O arquivo não pôde ser aberto como imagem.');
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Este navegador não conseguiu preparar a foto.');
  const pixels = Math.max(image.width, image.height);
  try {
    for (const max of [1800, 1450, 1100, 850]) {
      const scale = Math.min(1, max / pixels);
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', .84));
      if (blob?.type === 'image/webp' && blob.size <= 2000000) return blob;
    }
  } finally {
    image.close?.();
  }
  throw new Error('Não foi possível otimizar esta foto. Tente um arquivo menor.');
}

async function upload(file) {
  const blob = await optimize(file);
  const card = await createDisplayVariant(blob, 960, .92, 450000);
  const body = new FormData();
  body.append('optimized', blob, 'photo.webp');
  body.append('card', card, 'photo-card.webp');
  const photo = await api('/api/admin/fotos', { method: 'POST', body });
  return { id: photo.id, alt: file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').slice(0, 180) };
}

function galleryEditor(photos, form, galleryId, pickerId, statusId) {
  const gallery = $(galleryId, form);
  const picker = $(pickerId, form);
  const status = $(statusId, form);
  function drawGallery() {
    patchList(gallery, photos.map((photo, i) => `<div class="photo-card" data-photo-index="${i}" data-photo-id="${esc(photo.id)}">
      ${photoMarkup(photo)}
      <div>${i === 0 ? '<span class="badge tinted">Foto principal</span>' : ''}
        ${input('Texto alternativo', 'alt', photo.alt, 'required maxlength="180"')}</div>
      <div class="actions">
        ${i ? small('Tornar principal', 'data-photo-action="main"') + small('Subir', 'data-photo-action="up"') : ''}
        ${i < photos.length - 1 ? small('Descer', 'data-photo-action="down"') : ''}
        ${small('Substituir', 'data-photo-action="replace"')}
        ${small('Remover', 'data-photo-action="remove"', 'danger')}
      </div>
      <input type="file" hidden accept="image/jpeg,image/png,image/webp" data-replacement>
    </div>`).join(''), 'data-photo-id');
  }
  let loading = false;
  async function loadPhotos(files, replace = null) {
    const submitButton = $('button[type="submit"]', form);
    if (!files.length || loading || submitButton.disabled) return;
    if (replace === null && files.length + photos.length > 10) return toast('A galeria permite até 10 fotos.', 'error');
    loading = true;
    $$('input[type="file"]', form).forEach((control) => { control.disabled = true; });
    submitButton.disabled = true;
    screenStatus(status, 'Otimizando e enviando fotos…', 'loading');
    try {
      const uploaded = [];
      for (const file of files) uploaded.push(await upload(file));
      if (replace === null) photos.push(...uploaded);
      else photos.splice(replace, 1, ...uploaded);
      screenStatus(status, 'Fotos prontas. Confira os textos alternativos antes de salvar.', 'success');
      drawGallery();
    } catch (error) {
      if (validResponse(error)) screenStatus(status, error.message, 'error');
    } finally {
      loading = false;
      $$('input[type="file"]', form).forEach((control) => { control.disabled = false; });
      picker.value = '';
      submitButton.disabled = false;
    }
  }
  picker.onchange = () => void loadPhotos(Array.from(picker.files || []));
  gallery.oninput = (event) => {
    if (event.target.name === 'alt') photos[Number(event.target.closest('[data-photo-index]').dataset.photoIndex)].alt = event.target.value;
  };
  gallery.onchange = (event) => {
    if (event.target.hasAttribute('data-replacement')) {
      const i = Number(event.target.closest('[data-photo-index]').dataset.photoIndex);
      void loadPhotos(Array.from(event.target.files || []), i);
    }
  };
  gallery.onclick = (event) => {
    const button = event.target.closest('[data-photo-action]');
    if (!button || loading) return;
    const row = button.closest('[data-photo-index]');
    const index = Number(row.dataset.photoIndex);
    const action = button.dataset.photoAction;
    if (action === 'replace') {
      $('[data-replacement]', row).click();
      return;
    }
    if (action === 'remove' && !confirm('Remover esta foto da galeria?')) return;
    const [photo] = photos.splice(index, 1);
    if (action === 'main') photos.unshift(photo);
    if (action === 'up') photos.splice(index - 1, 0, photo);
    if (action === 'down') photos.splice(index + 1, 0, photo);
    drawGallery();
    ($('input[name="alt"]', gallery) || picker).focus();
  };
  drawGallery();
}

function categoryPage(root) {
  const category = editingCategory || { name: '', sort: 0, hidden: false, show_empty: false };
  root.innerHTML = `<h2>Categorias</h2><div class="admin-card form-card"><form id="category-editor" class="admin-form">
    <h3>${category.id ? 'Editar categoria' : 'Nova categoria'}</h3>
    <div class="two-fields">${input('Nome', 'name', category.name, 'required maxlength="64"')}${number('Ordem de exibição', 'sort', category.sort, -10000, 10000)}</div>
    ${checkbox('Ocultar a categoria e seus itens do catálogo', 'hidden', category.hidden)}
    ${checkbox('Exibir no filtro mesmo sem itens publicados', 'show_empty', category.show_empty)}
    ${notice}<div class="actions"><button type="submit" class="button primary">${icon('save')}Salvar categoria</button>
      ${category.id ? small('Cancelar edição', 'id="category-cancel"') : ''}</div>
    </form></div>
    <div class="admin-list" id="category-list">${data.categories.length ? data.categories.map((row) => `
      <div class="admin-row" data-category-id="${esc(row.id)}"><div><strong>${esc(row.name)}</strong><br>
        <span class="helper">${row.hidden ? 'Oculta' : 'Visível'} · Ordem ${row.sort}${row.show_empty ? ' · Exibir vazia' : ''}</span></div>
        <div class="actions">${small('Editar', 'data-edit-category')}${small('Excluir', 'data-delete-category', 'danger')}</div></div>`).join('') : '<p class="empty">Nenhuma categoria cadastrada.</p>'}</div>`;
  const form = $('#category-editor');
  form.onsubmit = (event) => {
    event.preventDefault();
    const values = formData(form);
    void submit(form, async () => {
      await api('/api/admin/categorias' + (category.id ? '/' + category.id : ''), {
        method: category.id ? 'PUT' : 'POST',
        data: { name: values.name, sort: Number(values.sort), hidden: values.hidden === 'on', show_empty: values.show_empty === 'on' },
      });
      await refresh();
      editingCategory = null;
      categoryPage(root);
    }, 'Categoria salva.');
  };
  const cancel = $('#category-cancel');
  if (cancel) cancel.onclick = () => { editingCategory = null; categoryPage(root); };
  $('#category-list').onclick = async (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    const categoryId = button.closest('[data-category-id]').dataset.categoryId;
    if ('editCategory' in button.dataset) {
      editingCategory = data.categories.find((row) => row.id === categoryId);
      categoryPage(root);
      $('[name="name"]').focus();
      return;
    }
    if (!confirm('Excluir a categoria? Os itens serão mantidos e ficarão sem categoria.')) return;
    button.disabled = true;
    try {
      await api('/api/admin/categorias/' + categoryId, { method: 'DELETE' });
      await refresh();
      editingCategory = null;
      categoryPage(root);
      toast('Categoria excluída. Os itens foram mantidos.');
    } catch (error) {
      if (validResponse(error)) toast(error.message, 'error');
    } finally {
      button.disabled = false;
    }
  };
}

const dateTime = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Recife' });
const summaryState = (order) => order.revoked_at ? 'Resumo revogado' : order.expires_at <= Date.now() ? 'Resumo expirado' : 'Resumo ativo';
function renderOrder(order, onChange) {
  const details = order.data;
  const trackingUrl = order.trackingPath ? new URL(order.trackingPath, location.origin).href : '';
  dialogBody.innerHTML = `<div class="admin-modal-content">
    <p class="eyebrow">Pré-ordem registrada no site</p><h2>${esc(order.reference)}</h2>
    <p><strong>${esc(details.name)}</strong> · ${dateTime.format(order.created_at)}</p>
    ${(order.customer_phone || details.phone) ? `<p class="detail-row"><strong>WhatsApp informado</strong> · +${esc(order.customer_phone || details.phone)}</p>` : ''}
    ${order.welcome_issue_id ? '<p class="helper">Cupom de primeira compra. Registre a conferência do número e do histórico de primeira compra em Cadastros antes de confirmar a pré-ordem.</p>' : ''}
    ${details.date ? `<p class="detail-row"><strong>Data desejada</strong> · ${esc(details.date.split('-').reverse().join('/'))}</p>` : ''}
    ${details.notes ? `<p class="detail-row"><strong>Observações</strong></p><pre>${esc(details.notes)}</pre>` : ''}
    ${ details.lines.map(orderLineMarkup).join('')}
    <div class="detail-row">${totalMarkup(details.total)}</div>
    <form class="admin-form detail-row" id="order-editor">
      <div class="two-fields">${select('Status do atendimento', 'status', order.status, statusLabels)}
        ${input('Prazo combinado', 'productionDue', order.production_due, '', 'date')}</div>
      ${textArea('Próxima etapa visível ao cliente', 'trackingNote', order.tracking_note, 280)}${notice}
      <div class="actions"><button type="submit" class="button primary">${icon('save')}Atualizar pedido</button>
        ${!order.revoked_at && order.expires_at > Date.now() ? small('Revogar resumo compartilhado', 'id="revoke-order"', 'danger') : ''}</div>
      <p class="helper">${summaryState(order)} · Expiração em ${dateTime.format(order.expires_at)}</p>
    </form>
    ${trackingUrl ? `<div class="detail-row"><label class="field">Link de acompanhamento<input id="tracking-link" type="url" readonly value="${esc(trackingUrl)}"></label>
      <div class="actions"><button type="button" class="button secondary small" id="copy-tracking">Copiar link</button>
      <a class="button secondary small" href="${esc(trackingUrl)}" target="_blank" rel="noopener">Abrir acompanhamento</a></div></div>` : ''}
  </div>`;
  const form = $('#order-editor');
  const edit = async (editData) => {
    await api('/api/admin/pre-ordens/' + order.id, { method: 'PATCH', data: editData });
    renderOrder(await api('/api/admin/pre-ordens/' + order.id), onChange);
    if (onChange) await onChange();
    else if (active === 'pre-ordens') await orderPage($('#admin-content'));
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    void submit(form, () => edit(formData(form)), 'Pedido atualizado.');
  };
  const revoke = $('#revoke-order');
  if (revoke) revoke.onclick = () => {
    if (confirm('Revogar o acesso ao resumo compartilhado desta pré-ordem?')) void submit(form, () => edit({ revoke: true }), 'Acesso revogado.');
  };
  const copy = $('#copy-tracking');
  if (copy) copy.onclick = () => copyText(trackingUrl, $('#tracking-link'));
  showDialog(dialog);
}

async function orderPage(root) {
  if (!$('#admin-order-list', root)) root.innerHTML = '<h2>Pré-ordens</h2><p role="status">Carregando registros…</p>';
  try {
    const list = await api('/api/admin/pre-ordens?offset=' + orderOffset);
    if (!root.isConnected) return;
    if (!$('#admin-order-list', root)) {
      root.innerHTML = `<h2>Pré-ordens</h2><p class="intro">Acompanhe as solicitações e atualize o status conforme o atendimento.</p>
        <div class="admin-list" id="admin-order-list"></div><div class="actions detail-row" id="order-pages"></div>`;
    }
    patchList($('#admin-order-list', root), list.rows.length ? list.rows.map((order) => `
        <div class="admin-row" data-order-id="${esc(order.id)}"><div><strong>${esc(order.reference)} · ${esc(order.name)}</strong><br><span class="helper">${dateTime.format(order.created_at)} · ${statusLabels[order.status]} · ${summaryState(order)}</span></div>
        ${small('Ver pré-ordem', 'data-order="' + esc(order.id) + '"')}</div>`).join('') : '<p class="empty">Nenhuma pré-ordem nesta página.</p>', 'data-order-id');
    $('#order-pages', root).innerHTML = `${orderOffset ? small('Página anterior', 'data-page-change="-30"') : ''}
        ${list.more ? small('Próxima página', 'data-page-change="30"') : ''}`;
    root.onclick = async (event) => {
      const button = event.target.closest('button');
      if (!button) return;
      if (button.dataset.pageChange) {
        $$('[data-page-change]', root).forEach((control) => { control.disabled = true; });
        orderOffset += Number(button.dataset.pageChange);
        await orderPage(root);
        return;
      }
      if (!button.dataset.order) return;
      button.disabled = true;
      try {
        const order = await api('/api/admin/pre-ordens/' + button.dataset.order);
        if (root.isConnected) renderOrder(order);
      } catch (error) {
        if (validResponse(error)) toast(error.message, 'error');
      } finally {
        button.disabled = false;
      }
    };
  } catch (error) {
    if (validResponse(error) && root.isConnected) root.innerHTML = `<h2>Pré-ordens</h2><p class="notice error">${esc(error.message)}</p>`;
  }
}

function settingsPage(root) {
  const settings = structuredClone(data.settings);
  const photos = { logo: 'Logo', favicon: 'Favicon' };
  root.innerHTML = `<h3>Dados do site</h3><div class="admin-card form-card"><form class="admin-form" id="settings-editor">
    <fieldset><legend>Identidade visual</legend>
      <div class="two-fields">${input('Nome da marca', 'brand', settings.brand, 'required maxlength="60"')}
        ${input('Slogan', 'slogan', settings.slogan, 'maxlength="120"')}</div>
      <div class="two-fields">
        ${select('Fonte', 'font', settings.font, { rounded: 'Arredondada', system: 'Sem serifa', serif: 'Com serifa' })}
        <div class="two-fields color-field">${input('Cor dos botões', 'primary', settings.primary, '', 'color')}${input('Cor de destaque', 'accent', settings.accent, '', 'color')}</div>
        <div class="color-field">${input('Cor do texto', 'ink', settings.ink, '', 'color')}</div>
      </div>
      <div class="photo-gallery" id="setting-photos"></div>
      <p class="helper" id="setting-upload-status" aria-live="polite"></p>
    </fieldset>
    <fieldset><legend>Textos do site</legend>
      <div class="two-fields">${input('Título da abertura', 'headline', settings.headline, 'required maxlength="85"')}
        ${input('Palavra em destaque', 'headlineAccent', settings.headlineAccent, 'maxlength="65"')}</div>
      ${input('Complemento da abertura', 'headlineEnding', settings.headlineEnding, 'maxlength="85"')}
      ${textArea('Texto de apoio', 'intro', settings.intro, 360)}
      ${input('Título do catálogo', 'catalogTitle', settings.catalogTitle, 'required maxlength="100"')}
      ${textArea('Apresentação do catálogo', 'catalogIntro', settings.catalogIntro, 360)}
      ${input('Título da apresentação', 'aboutTitle', settings.aboutTitle, 'maxlength="100"')}
      ${textArea('Sobre a empresa', 'about', settings.about, 1800)}
      ${input('Frase da revisão da pré-ordem', 'reviewTitle', settings.reviewTitle, 'maxlength="100"')}
    </fieldset>
    <fieldset><legend>Atendimento</legend><div class="two-fields">
        ${input('WhatsApp com DDI e DDD', 'whatsapp', settings.whatsapp, 'inputmode="tel" maxlength="30"', 'tel')}
        ${input('Usuário do Instagram', 'instagram', settings.instagram, 'maxlength="35"')}</div>
      ${input('Horário de atendimento', 'hours', settings.hours, 'maxlength="220"')}
      ${textArea('Retirada e entrega', 'delivery', settings.delivery)}
    </fieldset>
    <fieldset><legend>Perguntas frequentes</legend>
      <div class="option-list" id="settings-faq"></div>${small('Adicionar pergunta', 'id="faq-add"')}
    </fieldset>
    <fieldset><legend>Compartilhamento</legend>
      ${input('Título para compartilhamento', 'seoTitle', settings.seoTitle, 'maxlength="120"')}
      ${textArea('Descrição para compartilhamento', 'seoDescription', settings.seoDescription, 280)}
    </fieldset>
    ${notice}<div class="actions"><button type="submit" class="button primary">${icon('save')}Salvar configurações</button></div>
    </form></div>`;
  const form = $('#settings-editor');
  const photoArea = $('#setting-photos');
  const faq = $('#settings-faq');
  const mediaStatus = $('#setting-upload-status');
  function renderPhotos() {
    photoArea.innerHTML = Object.entries(photos).map(([name, label]) => `<div class="photo-card" data-setting-image="${name}">
      <div class="line-image">${photoMarkup(settings[name])}</div>
      <div><strong>${label}</strong>
        ${settings[name] ? input('Texto alternativo', 'alt', settings[name].alt, 'required maxlength="180"') : ''}
        <label class="field">${settings[name] ? 'Substituir imagem' : 'Enviar imagem'} <input type="file" accept="image/jpeg,image/png,image/webp"></label></div>
      ${settings[name] ? '<div class="actions">' + small('Remover', 'data-photo-remove', 'danger') + '</div>' : ''}
    </div>`).join('');
  }
  function renderFaq() {
    faq.innerHTML = settings.faq.map((entry, i) => `<div class="variant" data-faq-index="${i}">
      ${input('Pergunta', 'question', entry.question, 'required maxlength="150"')}
      ${textArea('Resposta', 'answer', entry.answer)}${small('Remover pergunta', 'data-remove-faq', 'danger')}</div>`).join('');
  }
  let uploading = false;
  photoArea.oninput = (event) => {
    if (event.target.name === 'alt') settings[event.target.closest('[data-setting-image]').dataset.settingImage].alt = event.target.value;
  };
  photoArea.onchange = async (event) => {
    const file = event.target.files?.[0];
    const field = event.target.closest('[data-setting-image]').dataset.settingImage;
    const button = $('button[type="submit"]', form);
    if (!file || uploading || button.disabled) return;
    uploading = true;
    button.disabled = true;
    $$('input[type="file"]', form).forEach((control) => { control.disabled = true; });
    screenStatus(mediaStatus, 'Otimizando e enviando imagem…', 'loading');
    try {
      settings[field] = await upload(file);
      screenStatus(mediaStatus, 'Imagem pronta. Salve para aplicar no site.', 'success');
    } catch (error) {
      if (validResponse(error)) screenStatus(mediaStatus, error.message, 'error');
    } finally {
      uploading = false;
      button.disabled = false;
      $$('input[type="file"]', form).forEach((control) => { control.disabled = false; });
      renderPhotos();
    }
  };
  photoArea.onclick = (event) => {
    const button = event.target.closest('[data-photo-remove]');
    if (!button || uploading || !confirm('Remover esta imagem do site?')) return;
    settings[button.closest('[data-setting-image]').dataset.settingImage] = null;
    renderPhotos();
  };
  $('#faq-add').onclick = () => {
    if (settings.faq.length >= 20) return toast('Limite de 20 perguntas.', 'error');
    settings.faq.push({ question: '', answer: '' });
    renderFaq();
    $$('input', faq).at(-1)?.focus();
  };
  faq.oninput = (event) => {
    const index = Number(event.target.closest('[data-faq-index]').dataset.faqIndex);
    settings.faq[index][event.target.name] = event.target.value;
  };
  faq.onclick = (event) => {
    const button = event.target.closest('[data-remove-faq]');
    if (!button || !confirm('Remover esta pergunta?')) return;
    settings.faq.splice(Number(button.closest('[data-faq-index]').dataset.faqIndex), 1);
    renderFaq();
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    void submit(form, async () => {
      const values = formData(form);
      await api('/api/admin/configuracoes', { method: 'PUT', data: { ...settings, ...values } });
      await refresh();
      settingsPage(root);
      document.body.dataset.font = data.settings.font;
      for (const color of ['primary', 'accent', 'ink']) document.body.style.setProperty('--brand-' + color, data.settings[color]);
      const brandLink = $('.admin-header .wordmark');
      brandLink.innerHTML = data.settings.logo ? photoMarkup(data.settings.logo, { eager: true }) : esc(data.settings.brand);
      brandLink.setAttribute('aria-label', data.settings.brand + ' — início');
    }, 'Configurações salvas.');
  };
  renderPhotos();
  renderFaq();
}

function accountPage(root) {
  root.innerHTML = `<h2>Minha conta</h2><section class="admin-card form-card"><form class="admin-form" id="password-form">
    <p>Alterar senha de <strong>${esc(data.email)}</strong></p>
    ${input('Senha atual', 'current', '', 'required maxlength="160" autocomplete="current-password"', 'password')}
    ${input('Nova senha', 'password', '', 'required minlength="12" maxlength="160" autocomplete="new-password"', 'password')}
    ${input('Repita a nova senha', 'repeat', '', 'required minlength="12" maxlength="160" autocomplete="new-password"', 'password')}
    <p class="helper">Depois de trocar a senha, entre de novo no painel.</p>${notice}
    <div><button type="submit" class="button primary">${icon('save')}Alterar senha</button></div>
  </form></section>`;
  $('#password-form').onsubmit = (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    void submit(form, async () => {
      const values = formData(form);
      if (values.password !== values.repeat) throw new Error('As duas senhas precisam ser iguais.');
      await api('/api/auth/senha', { method: 'POST', data: { current: values.current, password: values.password } });
      location.assign('/admin');
    });
  };
}

function render() {
  disposePage?.();
  disposePage = null;
  const requested = location.hash.slice(1);
  if (active !== requested && requested !== 'itens') editingItem = null;
  if (active !== requested && requested !== 'categorias') editingCategory = null;
  const isHero = requested === 'configuracoes/fotos-hero';
  const isAnnouncement = requested === 'configuracoes/faixa-avisos';
  active = (isHero || isAnnouncement) ? 'configuracoes' : Object.hasOwn(tabs, requested) ? requested : 'inicio';
  const root = header();
  if (active === 'inicio') dashboard(root);
  if (active === 'itens') {
    if (editingItem) itemEditor(root);
    else itemList(root);
  }
  if (active === 'categorias') categoryPage(root);
  if (active === 'colecoes') disposePage = collectionsPage(root, data.items, validResponse);
  if (active === 'agenda') disposePage = agendaPage(root, statusLabels, renderOrder, validResponse);
  if (active === 'popups') disposePage = promotionsPage(root, data.items, data.categories, optimize, validResponse);
  if (active === 'cadastros') disposePage = welcomePage(root, data.categories, statusLabels, renderOrder, validResponse);
  if (active === 'cupons') disposePage = couponsPage(root, data.categories, validResponse);
  if (active === 'pre-ordens') void orderPage(root);
  if (active === 'configuracoes') {
    root.innerHTML = `<h2>Configurações do site</h2>
      <nav class="settings-tabs" aria-label="Configurações do site">
        <a class="chip" href="#configuracoes" ${!isHero && !isAnnouncement ? 'aria-current="page"' : ''}>Dados do site</a>
        <a class="chip" href="#configuracoes/fotos-hero" ${isHero ? 'aria-current="page"' : ''}>Fotos do Hero</a>
        <a class="chip" href="#configuracoes/faixa-avisos" ${isAnnouncement ? 'aria-current="page"' : ''}>Faixa de avisos</a>
      </nav><div id="settings-content"></div>`;
    const content = $('#settings-content', root);
    if (isHero) disposePage = heroPhotosPage(content, optimize);
    else if (isAnnouncement) disposePage = announcementPage(content, data.items, data.categories, validResponse);
    else settingsPage(content);
  }
  if (active === 'conta') accountPage(root);
}

async function mount() {
  drawIcons();
  useDialogs();
  if (document.body.dataset.auth !== 'yes') {
    login();
    return;
  }
  try {
    await refresh();
    render();
    addEventListener('hashchange', () => {
      closeDialog(dialog);
      render();
    });
  } catch (error) {
    if (validResponse(error)) main.innerHTML = `<p class="notice error" role="alert">${esc(error.message)}</p>`;
  }
}
void mount();
