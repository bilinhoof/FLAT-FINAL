import { $, api, currency, esc, formError, icon, toast } from './common.js?v=6';
import { pendingButton } from './interface.js';

const couponRoute = '/api/admin/cupons';
const couponStates = { active: 'Ativo', inactive: 'Inativo', archived: 'Arquivado' };
const couponActions = {
  created: 'Criação', edited: 'Edição', activated: 'Ativação', deactivated: 'Desativação',
  duplicated: 'Duplicação', archived: 'Arquivamento',
};
const couponDateTime = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Recife' });
const percent = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });
const couponFormError = '<p class="notice error" data-error tabindex="-1" role="alert" hidden></p>';
const codeInput = (value = '') => `<label class="field">Código do cupom
  <input name="code" value="${esc(value)}" required minlength="3" maxlength="32" autocomplete="off" autocapitalize="characters" spellcheck="false"></label>`;
const inputMoney = (value) => value == null ? '' : (value / 100).toFixed(2).replace('.', ',');
const couponButton = (label, action, { style = 'secondary', glyph = '', small = true } = {}) =>
  `<button type="button" class="button ${style}${small ? ' small' : ''}" data-action="${action}">${icon(glyph)}${label}</button>`;
const formatCoupon = (coupon) => coupon.type === 'percent' ? percent.format(coupon.value / 100) + '%' : currency(coupon.value);
const formatDay = (date) => date ? date.split('-').reverse().join('/') : '';
const formatPeriod = ({ startsOn, endsOn }) => {
  if (startsOn && endsOn) return formatDay(startsOn) + ' a ' + formatDay(endsOn);
  if (startsOn) return 'A partir de ' + formatDay(startsOn);
  return endsOn ? 'Até ' + formatDay(endsOn) : 'Sem restrição de data';
};

function minorUnits(value, label, empty = 0) {
  const input = value.trim();
  if (!input) return empty;
  if (!/^\d{1,7}([,.]\d{1,2})?$/.test(input)) throw new Error('Informe um valor com até duas casas decimais em “' + label + '”.');
  const [integer, decimal = ''] = input.split(/[,.]/);
  return Number(integer) * 100 + Number(decimal.padEnd(2, '0'));
}

export function couponsPage(root, categories, validResponse) {
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  const names = new Map(categories.map(({ id, name }) => [id, name]));
  let coupons = [];
  let offset = 0;
  let busy = false;
  let more = false;
  let subpage = null;
  const request = (path = '', options = {}) => api(couponRoute + path, { ...options, signal });
  const categoryNames = (ids) => ids.map((id) => names.get(id) || 'Categoria removida (' + id + ')').join(', ');

  root.innerHTML = `<div class="admin-top"><h2>Cupons de desconto</h2>
    ${couponButton('Novo cupom', 'new', { style: 'primary', glyph: 'plus' })}</div>
    <p class="intro">Defina descontos para categorias específicas e acompanhe os usos nas pré-ordens.</p>
    <div data-coupon-editor></div>
    <div data-coupon-list><p role="status">Carregando cupons…</p></div>`;
  const list = $('[data-coupon-list]', root);
  const editor = $('[data-coupon-editor]', root);

  function drawList() {
    list.innerHTML = `<div class="admin-list">${coupons.map((coupon) => `<article class="admin-row" data-coupon-id="${esc(coupon.id)}">
      <div><strong>${esc(coupon.code)}</strong> <span class="badge ${coupon.state === 'active' ? 'tinted' : 'dim'}">${couponStates[coupon.state]}</span><br>
      <span class="helper">${formatCoupon(coupon)} · ${coupon.uses} ${coupon.uses === 1 ? 'uso' : 'usos'}${coupon.maxUses ? ' de ' + coupon.maxUses : ''}
      · ${formatPeriod(coupon)}</span></div>
      <div class="actions">
      ${coupon.state !== 'archived' ? couponButton('Editar', 'edit', { glyph: 'edit' }) : ''}
      ${coupon.state !== 'archived' ? couponButton(coupon.state === 'active' ? 'Desativar' : 'Ativar', coupon.state === 'active' ? 'desativar' : 'ativar') : ''}
      ${couponButton('Duplicar', 'duplicate', { glyph: 'copy' })}
      ${couponButton('Utilizações', 'utilizacoes')}${couponButton('Histórico', 'historico')}
      ${coupon.state !== 'archived' ? couponButton('Arquivar', 'arquivar', { style: 'danger', glyph: 'archive' }) : ''}
      </div></article>`).join('') || '<p class="empty">Nenhum cupom cadastrado.</p>'}</div>
      <div class="actions detail-row">${offset ? couponButton('Página anterior', 'previous') : ''}
      ${more ? couponButton('Próxima página', 'next') : ''}</div>`;
  }

  async function load(nextOffset = offset) {
    const result = await request('?offset=' + nextOffset);
    if (signal.aborted) return;
    coupons = result.rows;
    more = result.more;
    offset = nextOffset;
    drawList();
  }

  function drawEditor(coupon = null, duplicate = false) {
    subpage = null;
    const data = coupon || { type: 'percent', value: null, categoryIds: [], startsOn: '', endsOn: '', minCents: 0 };
    const heading = duplicate ? 'Duplicar ' + coupon.code : coupon ? 'Editar ' + coupon.code : 'Cadastrar cupom';
    const priceLabel = data.type === 'percent' ? 'Percentual (%)' : 'Valor fixo (R$)';
    const missing = data.categoryIds.filter((id) => !names.has(id));
    editor.innerHTML = `<section class="admin-card form-card">
      <h3>${esc(heading)}</h3>
      <form class="admin-form">
      ${duplicate ? `<p class="helper">A cópia começa inativa, com as mesmas regras e sem utilizações registradas.</p>${codeInput()}` : `
      ${codeInput(data.code)}
      <div class="two-fields">
        <label class="field">Tipo de desconto<select name="type"><option value="percent">Percentual</option><option value="fixed" ${data.type === 'fixed' ? 'selected' : ''}>Valor fixo</option></select></label>
        <label class="field"><span data-value-label>${priceLabel}</span><input name="value" required inputmode="decimal" value="${inputMoney(data.value)}" maxlength="10"></label>
      </div>
      <fieldset><legend>Categorias participantes</legend>
        <p class="helper">O desconto vale para produtos com preço informado nas categorias selecionadas.</p>
        ${missing.length ? '<p class="notice">Revise a seleção. Algumas categorias deste cupom foram removidas.</p>' : ''}
        <div class="coupon-choices">${categories.map(({ id, name }) => `<label class="field check">
          <input type="checkbox" name="category" value="${esc(id)}" ${data.categoryIds.includes(id) ? 'checked' : ''}> ${esc(name)}</label>`).join('')
          || '<p class="helper">Cadastre uma categoria na aba Categorias para criar cupons.</p>'}</div>
      </fieldset>
      <div class="two-fields">
        <label class="field">Início da validade<input type="date" name="startsOn" value="${esc(data.startsOn)}"></label>
        <label class="field">Último dia da validade<input type="date" name="endsOn" value="${esc(data.endsOn)}"></label>
      </div>
      <p class="helper">Datas opcionais, no horário de Recife. O último dia é incluído.</p>
      <div class="two-fields">
        <label class="field">Subtotal mínimo elegível (R$)<input name="minimum" inputmode="decimal" value="${inputMoney(data.minCents)}" maxlength="10"></label>
        <label class="field">Desconto máximo por pré-ordem (R$)<input name="cap" inputmode="decimal" value="${inputMoney(data.capCents)}" maxlength="10" placeholder="Sem limite"></label>
      </div>
      <label class="field">Limite total de utilizações<input type="number" name="maxUses" min="1" max="1000000" step="1" value="${esc(data.maxUses)}" placeholder="Sem limite"></label>
      <label class="field">Observações internas<textarea name="notes" rows="2" maxlength="600">${esc(data.notes)}</textarea></label>`}
      ${couponFormError}<div class="actions">
      <button class="button primary" type="submit">${icon('save')}${duplicate ? 'Criar cópia' : 'Salvar cupom'}</button>
      ${couponButton('Cancelar', 'cancel')}</div>
      </form></section>`;
    const form = $('form', editor);
    const code = $('[name="code"]', form);
    const type = $('[name="type"]', form);
    if (type) type.onchange = () => { $('[data-value-label]', form).textContent = type.value === 'percent' ? 'Percentual (%)' : 'Valor fixo (R$)'; };
    code.focus();
    form.onsubmit = (event) => {
      event.preventDefault();
      const button = $('button[type="submit"]', form);
      void run(button, 'Salvando…', async () => {
        formError(form, '');
        const fields = new FormData(form);
        const path = coupon ? '/' + coupon.id + (duplicate ? '/duplicar' : '') : '';
        const values = duplicate ? { code: fields.get('code') } : {
          code: fields.get('code'), type: fields.get('type'), value: minorUnits(fields.get('value'), 'Desconto'),
          categoryIds: fields.getAll('category'), startsOn: fields.get('startsOn'), endsOn: fields.get('endsOn'),
          minCents: minorUnits(fields.get('minimum'), 'Subtotal mínimo'),
          capCents: minorUnits(fields.get('cap'), 'Desconto máximo', null),
          maxUses: fields.get('maxUses') ? Number(fields.get('maxUses')) : null, notes: fields.get('notes'),
        };
        await request(path, { method: coupon && !duplicate ? 'PUT' : 'POST', data: { ...values, revision: coupon?.revision } });
        if (signal.aborted) return;
        toast(duplicate ? 'Cópia criada como inativa.' : 'Cupom salvo.');
        editor.replaceChildren();
        await load(0);
        $('[data-action="new"]', root)?.focus({ preventScroll: true });
      }, (error) => {
        if (form.isConnected) formError(form, error.message);
        else toast(error.message, 'error');
      });
    };
  }

  function ruleDetails(rule, label) {
    if (!rule) return '';
    return `<details><summary>${label}</summary><dl>
      <dt>Código</dt><dd>${esc(rule.code)}</dd><dt>Estado</dt><dd>${couponStates[rule.state]}</dd>
      <dt>Desconto</dt><dd>${formatCoupon(rule)}</dd><dt>Categorias</dt><dd>${esc(categoryNames(rule.categoryIds))}</dd>
      <dt>Validade</dt><dd>${formatPeriod(rule)}</dd><dt>Subtotal mínimo</dt><dd>${currency(rule.minCents)}</dd>
      <dt>Limite de usos</dt><dd>${rule.maxUses ?? 'Sem limite'}</dd>
      <dt>Teto do desconto</dt><dd>${rule.capCents == null ? 'Sem limite' : currency(rule.capCents)}</dd>
      ${rule.notes ? '<dt>Observações</dt><dd>' + esc(rule.notes) + '</dd>' : ''}</dl></details>`;
  }

  async function history(id, kind, position = 0) {
    const result = await request('/' + id + '/' + kind + '?offset=' + position);
    if (signal.aborted) return;
    subpage = { id, kind, position };
    const events = kind === 'historico';
    const content = result.rows.map((row) => events
      ? `<article class="admin-row coupon-history">
        <p><strong>${couponActions[row.action]}</strong> · ${esc(row.admin_email)}<br><span class="helper">${couponDateTime.format(row.created_at)}</span></p>
        ${row.details.sourceCode ? '<p class="helper">Copiado de ' + esc(row.details.sourceCode) + '</p>' : ''}
        ${ruleDetails(row.details.before, 'Regras anteriores')}${ruleDetails(row.details.after, 'Regras registradas')}</article>`
      : `<article class="admin-row"><div><strong>${esc(row.reference)}</strong><br><span class="helper">
        ${esc(row.code)} · ${couponDateTime.format(row.created_at)}</span></div><strong>−${currency(row.discount_cents)}</strong></article>`).join('');
    editor.innerHTML = `<section class="admin-card" aria-labelledby="coupon-history-title">
      <div class="admin-top"><h3 tabindex="-1" id="coupon-history-title">${events ? 'Histórico' : 'Utilizações'} · ${esc(result.code)}</h3>
        ${couponButton('Fechar', 'cancel')}</div>
      <div class="admin-list">${content || '<p class="helper">Nenhum registro até o momento.</p>'}</div>
      <div class="actions detail-row">${position ? couponButton('Página anterior', 'history-prev') : ''}
      ${result.more ? couponButton('Próxima página', 'history-next') : ''}</div></section>`;
    $('#coupon-history-title', editor).focus();
  }

  async function run(button, pending, task, onError = (error) => toast(error.message, 'error')) {
    if (busy || signal.aborted) return;
    busy = true;
    const finish = pendingButton(button, pending);
    try {
      await task();
    } catch (error) {
      if (!signal.aborted && validResponse(error)) onError(error);
    } finally {
      finish();
      busy = false;
    }
  }

  root.onclick = (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button || busy) return;
    const action = button.dataset.action;
    const coupon = coupons.find(({ id }) => id === button.closest('[data-coupon-id]')?.dataset.couponId);
    if (action === 'new' || action === 'edit' || action === 'duplicate') {
      drawEditor(coupon || null, action === 'duplicate');
    } else if (action === 'cancel') {
      editor.replaceChildren();
      subpage = null;
      $('[data-action="new"]', root)?.focus({ preventScroll: true });
    } else if (action === 'previous' || action === 'next') {
      void run(button, 'Carregando…', () => load(offset + (action === 'previous' ? -30 : 30)));
    } else if (coupon && (action === 'historico' || action === 'utilizacoes')) {
      void run(button, 'Carregando…', () => history(coupon.id, action));
    } else if (subpage && (action === 'history-prev' || action === 'history-next')) {
      const { id, kind, position } = subpage;
      void run(button, 'Carregando…', () => history(id, kind, position + (action === 'history-prev' ? -20 : 20)));
    } else if (coupon && ['ativar', 'desativar', 'arquivar'].includes(action)) {
      if (action === 'arquivar' && !confirm('Arquivar ' + coupon.code + '? As utilizações e o histórico continuarão disponíveis.')) return;
      void run(button, 'Atualizando…', async () => {
        await request('/' + coupon.id + '/' + action, { method: 'POST', data: { revision: coupon.revision } });
        if (signal.aborted) return;
        toast({ ativar: 'Cupom ativado.', desativar: 'Cupom desativado.', arquivar: 'Cupom arquivado.' }[action]);
        await load();
        const nextAction = { ativar: 'desativar', desativar: 'ativar', arquivar: 'historico' }[action];
        const next = $('[data-coupon-id="' + CSS.escape(coupon.id) + '"] [data-action="' + nextAction + '"]', root);
        (next || $('[data-action="new"]', root))?.focus({ preventScroll: true });
      });
    }
  };
  void run(null, 'Carregando…', () => load(), (error) => {
    list.innerHTML = `<p class="notice error" role="alert">${esc(error.message)}</p>`;
  });
  return () => { lifecycle.abort(); root.onclick = null; };
}
