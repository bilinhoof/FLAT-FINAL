import { $, api, esc, formError, normalize, toast } from './common.js?v=6';
import { pendingButton } from './interface.js';

const dateOnly = (date) => date.split('-').reverse().join('/');
const monthLabel = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const utcDate = (date) => new Date(date + 'T12:00:00Z');
const collectionRoute = '/api/admin/colecoes';

const kanbanColumns = [
  { title: 'Entrada', target: 'handling', statuses: ['registered', 'handling', 'confirmed'] },
  { title: 'Aguardando aprovação', target: 'awaiting_approval', statuses: ['awaiting_approval'] },
  { title: 'Em produção', target: 'production', statuses: ['production'] },
  { title: 'Prontas para entrega', target: 'ready', statuses: ['ready'] },
  { title: 'Concluídas', target: 'completed', statuses: ['completed'] },
  { title: 'Canceladas', target: 'cancelled', statuses: ['cancelled'] },
];
const kanbanStage = (status) => kanbanColumns.find(({ statuses }) => statuses.includes(status));

export function agendaPage(root, stages, openOrder, validResponse) {
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  let selectedMonth = '';
  let request;
  let orders = new Map();
  let moving = false;
  let dragged = null;
  let dropTarget = null;
  root.innerHTML = `<h2>Agenda de produção</h2>
    <div class="actions detail-row">
      <button type="button" class="button secondary small" data-month="-1" disabled>Mês anterior</button>
      <label class="field">Mês da agenda<input type="month" data-agenda-month></label>
      <button type="button" class="button secondary small" data-month="1" disabled>Próximo mês</button>
      <button type="button" class="button secondary small" data-month="today">Mês atual</button>
    </div>
    <p class="helper">Arraste os cartões ou use “Mover para”. O status muda também no acompanhamento do cliente. Prazos no horário de Recife.</p>
    <div class="detail-row" data-agenda-content><p role="status">Carregando agenda…</p></div>`;
  const chosen = $('[data-agenda-month]', root);
  const content = $('[data-agenda-content]', root);

  const renderCard = (order, column, today, urgentUntil) => {
    const due = order.production_due;
    const open = !['completed', 'cancelled'].includes(order.status);
    const label = !open ? '' : !due ? '<span class="badge dim">A programar</span>'
      : due < today ? '<span class="badge kanban-overdue">Prazo atrasado</span>'
      : due <= urgentUntil ? '<span class="badge tinted">Prazo próximo</span>' : '';
    const options = kanbanColumns.filter((lane) => lane !== column)
      .map((lane) => `<option value="${lane.target}">${lane.title}</option>`).join('');
    return `<article class="kanban-card" draggable="true" data-order-card="${esc(order.id)}">
      <div><p class="helper">${esc(order.reference)}</p><strong>${esc(order.name)}</strong></div>
      <div class="actions">${column.statuses.length > 1 ? '<span class="badge">' + esc(stages[order.status]) + '</span>' : ''}${label}</div>
      ${due ? '<p class="helper">Prazo combinado · ' + esc(dateOnly(due)) + '</p>' : ''}
      ${order.requested_date ? '<p class="helper">Data desejada · ' + esc(dateOnly(order.requested_date)) + '</p>' : ''}
      <label class="field kanban-move"><span class="sr-only">Mover ${esc(order.reference)} para outra etapa</span>
        <select data-move-order="${esc(order.id)}"><option value="">Mover para…</option>${options}</select>
      </label>
      <button type="button" class="button secondary small" data-agenda-order="${esc(order.id)}">Ver pré-ordem</button>
    </article>`;
  };

  async function load(focusOrder) {
    request?.abort();
    const current = new AbortController();
    request = current;
    const scroll = $('[data-kanban]', content)?.scrollLeft || 0;
    content.setAttribute('aria-busy', 'true');
    try {
      const result = await api('/api/admin/agenda' + (selectedMonth ? '?mes=' + encodeURIComponent(selectedMonth) : ''), { signal: current.signal });
      if (signal.aborted || current.signal.aborted) return;
      selectedMonth = result.month;
      chosen.value = selectedMonth;
      for (const button of root.querySelectorAll('[data-month]')) button.disabled = false;
      const today = result.today;
      const urgentUntil = new Date(utcDate(today).getTime() + 3 * 86400000).toISOString().slice(0, 10);
      const rows = [...result.overdue, ...result.scheduled, ...result.unplanned, ...result.closed];
      orders = new Map(rows.map((order) => [order.id, order]));
      content.innerHTML = `<h3 class="agenda-month-title">${esc(monthLabel.format(utcDate(selectedMonth + '-01')))}</h3>
        <div class="kanban-board detail-row" data-kanban role="region" aria-label="Quadro da agenda de produção" tabindex="0">
          ${kanbanColumns.map((column) => {
            const lane = rows.filter(({ status }) => column.statuses.includes(status));
            const key = column.target;
            return `<section class="kanban-column" data-kanban-stage="${key}" aria-labelledby="kanban-${key}">
              <header><h4 id="kanban-${key}">${column.title}</h4><span class="badge" aria-label="${lane.length} pedidos">${lane.length}</span></header>
              <div class="kanban-cards">${lane.length ? lane.map((order) => renderCard(order, column, today, urgentUntil)).join('')
                : '<p class="helper kanban-empty">Nenhum pedido nesta etapa.</p>'}</div>
            </section>`;
          }).join('')}
        </div>`;
      $('[data-kanban]', content).scrollLeft = scroll;
      if (focusOrder) {
        const control = [...content.querySelectorAll('[data-move-order]')].find((element) => element.dataset.moveOrder === focusOrder);
        control?.focus();
      }
    } catch (error) {
      if (!signal.aborted && !current.signal.aborted && validResponse(error)) content.innerHTML = `<p class="notice error" role="alert">${esc(error.message)}</p>`;
    } finally {
      if (request === current) content.removeAttribute('aria-busy');
    }
  }

  async function moveOrder(orderId, target, fromControl) {
    const order = orders.get(orderId);
    if (moving || !order || !kanbanColumns.some(({ target: next }) => next === target) || kanbanStage(order.status)?.target === target) return;
    moving = true;
    content.querySelectorAll('[data-move-order]').forEach((control) => { control.disabled = true; });
    try {
      await api('/api/admin/pre-ordens/' + orderId, { method: 'PATCH', signal, data: { status: target, expectedStatus: order.status } });
      if (!signal.aborted) {
        await load(fromControl ? orderId : undefined);
        toast('Pedido movido para “' + stages[target] + '”.');
      }
    } catch (error) {
      if (!signal.aborted && validResponse(error)) {
        if (error.status === 409) await load(fromControl ? orderId : undefined);
        toast(error.message, 'error');
      }
    } finally {
      moving = false;
      if (fromControl) fromControl.value = '';
      content.querySelectorAll('[data-move-order]').forEach((control) => { control.disabled = false; });
    }
  }

  function clearDrop() {
    dropTarget?.removeAttribute('data-drop-target');
    dropTarget = null;
  }

  function clearDrag() {
    clearDrop();
    dragged?.card.removeAttribute('data-dragging');
    dragged = null;
  }

  root.addEventListener('dragstart', (event) => {
    const card = event.target.closest('[data-order-card]');
    if (!card || moving || !event.dataTransfer) return;
    dragged = { orderId: card.dataset.orderCard, card, stage: card.closest('[data-kanban-stage]').dataset.kanbanStage };
    event.dataTransfer.setData('text/plain', dragged.orderId);
    event.dataTransfer.effectAllowed = 'move';
    card.setAttribute('data-dragging', '');
  }, { signal });
  root.addEventListener('dragover', (event) => {
    if (!dragged || moving) return;
    const lane = event.target.closest('[data-kanban-stage]');
    if (!lane || lane.dataset.kanbanStage === dragged.stage) { clearDrop(); return; }
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (dropTarget !== lane) {
      clearDrop();
      dropTarget = lane;
      lane.setAttribute('data-drop-target', '');
    }
  }, { signal });
  root.addEventListener('drop', (event) => {
    if (!dragged) return;
    const lane = event.target.closest('[data-kanban-stage]');
    if (lane) {
      event.preventDefault();
      void moveOrder(dragged.orderId, lane.dataset.kanbanStage);
    }
    clearDrag();
  }, { signal });
  root.addEventListener('dragend', clearDrag, { signal });

  root.addEventListener('change', (event) => {
    const control = event.target;
    if (control === chosen && chosen.value && !moving) {
      selectedMonth = chosen.value;
      void load();
    }
    if (control.dataset.moveOrder && control.value) void moveOrder(control.dataset.moveOrder, control.value, control);
  }, { signal });
  root.addEventListener('click', async (event) => {
    const button = event.target.closest('button');
    if (!button || moving) return;
    const shift = button.dataset.month;
    if (shift) {
      if (shift === 'today') selectedMonth = '';
      else {
        const month = utcDate(selectedMonth + '-01');
        month.setUTCMonth(month.getUTCMonth() + Number(shift));
        selectedMonth = month.toISOString().slice(0, 7);
      }
      await load();
    }
    if (button.dataset.agendaOrder) {
      const finish = pendingButton(button, 'Abrindo…');
      try {
        const order = await api('/api/admin/pre-ordens/' + button.dataset.agendaOrder, { signal });
        if (!signal.aborted) openOrder(order, load);
      } catch (error) {
        if (!signal.aborted && validResponse(error)) toast(error.message, 'error');
      } finally {
        finish();
      }
    }
  }, { signal });
  void load();
  return () => { lifecycle.abort(); request?.abort(); };
}

export function collectionsPage(root, items, validResponse) {
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  const byId = new Map(items.map((item) => [item.id, item]));
  let records = [];
  let selection = [];
  let busy = false;
  root.innerHTML = `<div class="admin-top"><h2>Coleções</h2><button type="button" class="button primary" data-new-collection>Nova coleção</button></div>
    <div data-collection-editor></div><div class="admin-list" data-admin-collections><p role="status">Carregando coleções…</p></div>`;
  const editor = $('[data-collection-editor]', root);
  const list = $('[data-admin-collections]', root);

  async function load() {
    try {
      records = (await api(collectionRoute, { signal })).collections;
      if (signal.aborted) return;
      list.innerHTML = records.length ? records.map((record) => `<article class="admin-row"><div><strong>${esc(record.name)}</strong>
        <p class="helper">${record.published ? 'Publicada' : 'Rascunho'} · ${record.itemIds.length} ${record.itemIds.length === 1 ? 'item' : 'itens'}</p></div>
        <div class="actions">${record.published ? `<a class="button secondary small" href="/colecoes/${esc(record.slug)}" target="_blank" rel="noopener">Abrir coleção</a>` : ''}
        <button type="button" class="button secondary small" data-edit-collection="${esc(record.id)}">Editar</button></div></article>`).join('')
        : '<p class="empty">Nenhuma coleção cadastrada.</p>';
    } catch (error) {
      if (!signal.aborted && validResponse(error)) list.innerHTML = `<p class="notice error">${esc(error.message)}</p>`;
    }
  }

  function drawItems() {
    const search = normalize($('[data-find-item]', editor).value.trim());
    const available = items.filter((item) => !selection.includes(item.id) && item.state !== 'archived' && normalize(item.name + ' ' + item.code).includes(search));
    $('[data-collection-matches]', editor).innerHTML = available.slice(0, 12).map((item) =>
      `<button type="button" class="button secondary small" data-join="${esc(item.id)}">${esc(item.name)} · ${esc(item.code)}</button>`).join('')
      || '<span class="helper">Nenhum item para adicionar.</span>';
    $('[data-collection-items]', editor).innerHTML = selection.map((id, index) => {
      const item = byId.get(id);
      return `<li class="admin-row"><div><strong>${esc(item?.name || 'Item removido')}</strong>
        ${item?.state !== 'published' ? '<p class="helper">Fora da vitrine</p>' : ''}</div><div class="actions">
        <button type="button" class="button secondary small" data-item-move="-1" data-position="${index}" ${index === 0 ? 'disabled' : ''}>Mover antes</button>
        <button type="button" class="button secondary small" data-item-move="1" data-position="${index}" ${index === selection.length - 1 ? 'disabled' : ''}>Mover depois</button>
        <button type="button" class="button danger small" data-unjoin="${esc(id)}">Remover</button></div></li>`;
    }).join('');
  }

  function edit(record) {
    selection = [...(record?.itemIds || [])];
    editor.innerHTML = `<form class="admin-card admin-form">
      <h3>${record ? 'Editar coleção' : 'Nova coleção'}</h3>
      <div class="two-fields"><label class="field">Nome da coleção<input name="name" value="${esc(record?.name)}" maxlength="80" required></label>
        <label class="field">Endereço da coleção<input name="slug" value="${esc(record?.slug)}" maxlength="80" placeholder="Criado a partir do nome"></label></div>
      <label class="field">Apresentação<textarea name="intro" maxlength="340" rows="2">${esc(record?.intro)}</textarea></label>
      <label class="field">Ordem na vitrine<input type="number" name="sort" min="-10000" max="10000" value="${record?.sort ?? records.length}" required></label>
      <label class="field check"><input type="checkbox" name="published" ${record?.published ? 'checked' : ''}>Publicar na vitrine</label>
      <label class="field check"><input type="checkbox" name="showEmpty" ${record?.showEmpty ? 'checked' : ''}>Exibir coleção mesmo sem itens</label>
      <label class="field">Imagem da coleção (caminho local)<input name="image" value="${esc(record?.image)}" maxlength="240" placeholder="/natal/categoria-enfeites.webp"></label>
      <fieldset><legend>Itens da coleção</legend>
        <ol class="admin-list collection-edit-items" data-collection-items></ol>
        <label class="field">Buscar por nome ou código<input type="search" data-find-item maxlength="100"></label>
        <div class="actions" data-collection-matches></div>
      </fieldset>
      <p class="notice error" data-error role="alert" tabindex="-1" hidden></p>
      <div class="actions"><button type="submit" class="button primary">Salvar coleção</button><button type="button" class="button secondary" data-cancel-collection>Cancelar</button></div>
    </form>`;
    const form = $('form', editor);
    drawItems();
    form.querySelector('[name=name]').focus();
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (busy) return;
      busy = true;
      const finish = pendingButton(event.submitter, 'Salvando…');
      form.inert = true;
      formError(form, '');
      try {
        const values = new FormData(form);
        await api(collectionRoute + (record ? '/' + record.id : ''), { method: record ? 'PUT' : 'POST', signal, data: {
          ...Object.fromEntries(values), sort: Number(values.get('sort')), published: values.has('published'),
          showEmpty: values.has('showEmpty'), itemIds: selection,
        } });
        if (signal.aborted) return;
        editor.replaceChildren();
        toast('Coleção salva.');
        await load();
      } catch (error) {
        if (!signal.aborted && validResponse(error)) {
          form.inert = false;
          formError(form, error.message);
        }
      } finally {
        busy = false;
        form.inert = false;
        finish();
      }
    }, { signal });
  }

  editor.addEventListener('input', (event) => {
    if (event.target.matches('[data-find-item]')) drawItems();
  }, { signal });
  root.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button || busy) return;
    if (button.hasAttribute('data-new-collection')) edit();
    if (button.dataset.editCollection) edit(records.find(({ id }) => id === button.dataset.editCollection));
    if (button.hasAttribute('data-cancel-collection')) editor.replaceChildren();
    if (button.dataset.join) {
      if (selection.length >= 60) { toast('Selecione até 60 itens por coleção.', 'error'); return; }
      selection.push(button.dataset.join);
      drawItems();
      $('[data-find-item]', editor).focus();
    }
    if (button.dataset.unjoin) {
      selection = selection.filter((id) => id !== button.dataset.unjoin);
      drawItems();
      $('[data-find-item]', editor).focus();
    }
    if (button.dataset.itemMove) {
      const from = Number(button.dataset.position);
      const to = from + Number(button.dataset.itemMove);
      selection.splice(to, 0, selection.splice(from, 1)[0]);
      drawItems();
      ($( `[data-position="${to}"]:not(:disabled)`, editor) || $('[data-find-item]', editor)).focus();
    }
  }, { signal });
  void load();
  return () => lifecycle.abort();
}
