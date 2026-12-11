import { renderIcon } from './interface-vendor.js';
import { mountInterface, motionTime, play, screenStatus } from './interface.js';

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
export const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
export const normalize = (value) => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
export const currency = (cents) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100);
export const availability = { available: 'Disponível', made_to_order: 'Sob encomenda', unavailable: 'Indisponível' };

export const icon = renderIcon;

export function drawIcons(root = document) {
  for (const target of $$('[data-icon]', root)) target.innerHTML = icon(target.dataset.icon);
}

export function photoMarkup(photo, { eager = false, kind = 'product' } = {}) {
  return photo
    ? `<img src="/midia/${esc(photo.id)}?size=${eager ? 'full' : 'card'}" alt="${esc(photo.alt)}" ${eager ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">`
    : `<div class="placeholder" aria-hidden="true">${icon(kind === 'service' ? 'layers' : 'paper')}</div>`;
}

export async function api(path, options = {}) {
  const headers = { Accept: 'application/json', ...options.headers };
  const init = { method: options.method || 'GET', headers, credentials: 'same-origin', signal: options.signal };
  if (options.data !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(options.data);
  }
  if (options.body) init.body = options.body;
  const response = await fetch(path, init);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(body.message || 'Não foi possível concluir. Tente novamente.');
    error.status = response.status;
    error.data = body;
    throw error;
  }
  return body;
}

export function priceMarkup(item, { extra = 0 } = {}) {
  if (item.priceMode === 'quote') return '<strong class="price">Sob consulta</strong>';
  return `${item.priceMode === 'from' ? '<span class="price-pre">A partir de</span>' : ''}
    <strong class="price">${currency(item.cents + extra)}</strong><span class="price-unit">por ${esc(item.unit)}</span>`;
}

export function totalMarkup(total) {
  return `<div class="totals">
    ${total.fixedCount ? `<div><span>Subtotal com preço definido</span><strong>${currency(total.defined)}</strong></div>` : ''}
    ${total.fromCount ? `<div><span>Subtotal a partir de</span><strong>${currency(total.starting)}</strong></div>` : ''}
    ${total.quotes ? `<div><span>Itens sob consulta</span><strong>${total.quotes}</strong></div>` : ''}
    ${total.coupon ? `<div><span>Desconto${total.coupon.code ? ' · ' + esc(total.coupon.code) : ''}</span><strong>−${currency(total.coupon.discountCents)}</strong></div>
      <div><span>${total.quotes ? 'Total conhecido após desconto' : 'Total após desconto'}</span>
      <strong>${total.fromCount ? 'A partir de ' : ''}${currency(total.net)}</strong></div>` : ''}
    ${total.fromCount || total.quotes ? '<p>O valor final será confirmado no atendimento.</p>' : ''}
  </div>`;
}

export function orderLineMarkup(line) {
  const choiceList = line.chosen?.map(({ label, value, extra }) =>
    `<li>${esc(label)}: ${esc(value)}${extra ? ' (+' + currency(extra) + ' por ' + esc(line.unit) + ')' : ''}</li>`).join('') || '';
  return `<article class="line"><div class="line-image">${photoMarkup(line.photo)}</div><div>
    <h3>${esc(line.name)}</h3>
    <p>Cód. ${esc(line.code)} · ${line.quantity} × ${esc(line.unit)}</p>
    ${choiceList ? '<ul>' + choiceList + '</ul>' : ''}
    ${line.turnaround ? `<p>Prazo estimado: ${esc(line.turnaround)}</p>` : ''}
    <strong>${line.priceMode === 'quote' ? 'Sob consulta' : (line.priceMode === 'from' ? 'A partir de ' : '') + currency(line.subtotal)}</strong>
    </div></article>`;
}

let toastTimer;
export function toast(message, kind = 'success') {
  const target = $('#toast');
  ($$('dialog[open]:not([data-dialog-phase="closing"])').at(-1) || document.body).append(target);
  screenStatus(target, message, kind);
  target.dataset.kind = kind;
  target.hidden = false;
  clearTimeout(toastTimer);
  play(target, { opacity: [0, 1], transform: ['translateY(7px)', 'none'] }, { duration: motionTime.panel });
  toastTimer = setTimeout(() => {
    play(target, { opacity: [1, 0], transform: ['none', 'translateY(5px)'] }, {
      duration: motionTime.panel, done: () => { target.hidden = true; },
    });
  }, 3600);
}

addEventListener('pagehide', () => {
  clearTimeout(toastTimer);
  const target = $('#toast');
  if (target) target.hidden = true;
});
document.addEventListener('close', (event) => {
  const target = $('#toast');
  if (target && event.target instanceof HTMLDialogElement && event.target.contains(target)) {
    ($$('dialog[open]:not([data-dialog-phase="closing"])').at(-1) || document.body).append(target);
  }
}, true);

export function formError(form, message) {
  const target = $('[data-error]', form);
  if (!target) return;
  target.hidden = !message;
  screenStatus(target, message || '', message ? 'error' : null);
  if (message) target.focus({ preventScroll: true });
}

export const useDialogs = mountInterface;

export async function copyText(value, fallback) {
  try {
    await navigator.clipboard.writeText(value);
    toast('Copiado.');
  } catch {
    fallback?.focus();
    fallback?.select();
    toast('Use a seleção para copiar o texto.', 'info');
  }
}
