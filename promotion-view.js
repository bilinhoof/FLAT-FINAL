import { currency, esc, icon } from './common.js?v=6';

export const promotionDestination = (id) => '/itens/' + encodeURIComponent(id);

function position(image) {
  return image.x + '% ' + image.y + '%';
}

export function promotionMarkup(campaign, { preview = false, device = 'desktop' } = {}) {
  const { mobile, title, text, coupon, productId, button } = campaign;
  const image = preview && device === 'mobile' ? mobile || campaign.image : campaign.image;
  const alternate = !preview && mobile;
  const href = productId ? promotionDestination(productId) : '';
  const previewLink = preview ? ' target="_blank" rel="noopener"' : '';
  const link = href ? ' href="' + esc(href) + '"' + previewLink + ' data-promo-link' : '';
  const art = image ? `<picture class="promotion-art" style="--promo-fit:${esc(image.fit)};--promo-position:${esc(position(image))};${alternate ? '--promo-mobile-fit:' + esc(mobile.fit) + ';--promo-mobile-position:' + esc(position(mobile)) : ''}">
    ${alternate ? '<source media="(max-width: 620px)" srcset="/midia/' + esc(mobile.id) + '">' : ''}
    <img src="/midia/${esc(image.id)}" alt="${esc(image.alt)}" data-alt="${esc(image.alt)}" ${alternate ? 'data-mobile-alt="' + esc(mobile.alt) + '"' : ''}></picture>`
    : '<div class="promotion-art promotion-art-empty">Prévia da imagem</div>';
  const couponMarkup = coupon ? `<div class="promotion-coupon">
    <p><strong>Cupom ${esc(coupon.code)}</strong> · ${coupon.type === 'percent' ? esc(new Intl.NumberFormat('pt-BR').format(coupon.value / 100)) + '% nas categorias participantes' : currency(coupon.value) + ' de desconto nas categorias participantes'}</p>
    ${coupon.minCents || coupon.capCents ? `<small>${coupon.minCents ? 'Subtotal mínimo elegível de ' + currency(coupon.minCents) + '. ' : ''}${coupon.capCents ? 'Desconto limitado a ' + currency(coupon.capCents) + '.' : ''}</small>` : ''}
    <button type="button" class="button small secondary" data-promo-copy="${esc(coupon.code)}">Copiar cupom</button>
  </div>` : '';
  const close = preview ? ' data-promo-preview-close' : ' data-close="promotion-dialog" autofocus';
  return `<div class="promotion-head"><h2 id="${preview ? 'promo-preview-title' : 'promotion-title'}"${title ? '' : ' class="sr-only"'}>${esc(title || 'Novidades da FLAT3D')}</h2>
    <button type="button" class="icon-button" aria-label="Fechar campanha"${close}>${icon('close')}</button></div>
    <div class="promotion-body">
      ${link ? '<a class="promotion-image-link" aria-label="' + esc([image?.alt || 'Imagem da campanha', 'Abrir produto'].join(' · ')) + '"' + link + '>' + art + '</a>' : art}
      ${text ? '<p class="promotion-copy">' + esc(text) + '</p>' : ''}
      ${couponMarkup}
      ${link ? '<a class="button primary"' + link + '>' + esc(button || 'Ver produto') + '</a>'
        : '<button type="button" class="button primary" disabled>' + esc(button || 'Ver produto') + '</button>'}
    </div>`;
}
