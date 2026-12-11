import { $, currency, esc, icon } from './common.js?v=6';
import { pendingButton, play, stop } from './interface.js';

export const welcomeDate = new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Recife',
});
export const welcomeStates = { available: 'Disponível', used: 'Utilizado', expired: 'Expirado', revoked: 'Revogado', ineligible: 'Primeira compra confirmada' };
const percent = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });
export const benefitText = ({ type, value }) => type === 'fixed' ? currency(value) + ' de desconto' : percent.format(value / 100) + '% de desconto';

function welcomeRecoveryForm() {
  return `<form data-welcome-recovery class="section">
    <label class="field">Chave de recuperação<input name="key" autocomplete="off" pattern="[a-fA-F0-9]{24}" maxlength="24" required></label>
    <p class="helper">Solicite a chave ao atendimento após conferir seu número.</p>
    <p class="welcome-error" role="alert" hidden></p>
    <div><button class="button secondary" type="submit">Recuperar cupom</button></div>
  </form>`;
}

function welcomeForm(campaign, recover) {
  return `<div class="welcome-content">
    <div class="welcome-hero" data-welcome-group>
      <p class="eyebrow">♡ ${esc(campaign.greeting)}</p>
      <h2 id="welcome-title">${esc(campaign.title)} <span>${esc(benefitText(campaign))}</span></h2>
      <p>${esc(campaign.description)}</p>
    </div>
    <form data-welcome-form novalidate>
      <div data-welcome-group>
        <label class="field" for="welcome-phone">Seu WhatsApp com DDD
          <input id="welcome-phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="(00) 00000-0000"
            maxlength="32" required aria-describedby="welcome-use welcome-error">
        </label>
        <p id="welcome-error" class="welcome-error" role="alert" hidden></p>
        <p id="welcome-use" class="helper">Usamos seu número para cadastrar, vincular e conferir o benefício. <a href="/privacidade" target="_blank" rel="noopener">Política de privacidade</a></p>
        <label class="field check welcome-optin"><input name="marketing" type="checkbox"> Quero receber novidades e promoções da FLAT3D pelo WhatsApp.</label>
        ${campaign.hasEligibleProducts === false ? '<p class="helper">Os produtos participantes estão em preparação. Guarde o cupom para usar quando estiverem disponíveis, dentro da validade.</p>' : ''}
        <p class="helper welcome-terms">${esc(campaign.terms)} Compras anteriores confirmadas pela loja, inclusive pelo atendimento, contam para a elegibilidade.</p>
        <a data-welcome-assistance hidden class="welcome-assistance" target="_blank" rel="noopener">Falar com o atendimento</a>
      </div>
      <button type="submit" data-welcome-group data-welcome-control class="button primary welcome-submit">${esc(campaign.submit)}</button>
    </form>
    ${recover ? '<details><summary>Já tenho uma chave de recuperação</summary>' + welcomeRecoveryForm() + '</details>' : ''}
  </div>`;
}

function welcomeSuccess(issue, hasBag, another, preview) {
  const usable = issue.status === 'available';
  return `<div class="welcome-content" data-welcome-success>
    <div class="welcome-result-icon">${icon('check')}</div>
    <h2 id="welcome-title" tabindex="-1">${usable ? 'Seu cupom está pronto!' : 'Seu cupom de boas-vindas'}</h2>
    ${usable ? '' : `<p role="status">${esc(welcomeStates[issue.status])}</p>`}
    <div class="welcome-ticket">
      <strong>${esc(benefitText(issue))}</strong>
      <input id="welcome-code" class="welcome-code" aria-label="Código do cupom" readonly value="${esc(issue.code)}">
      <dl><dt>Categorias</dt><dd>${esc(issue.categories.join(', '))}</dd>
      <dt>Validade</dt><dd>${esc(welcomeDate.format(issue.expiresAt))} (Recife)</dd>
      ${issue.minCents ? '<dt>Subtotal elegível mínimo</dt><dd>' + currency(issue.minCents) + '</dd>' : ''}
      ${issue.capCents ? '<dt>Teto do desconto</dt><dd>' + currency(issue.capCents) + '</dd>' : ''}</dl>
    </div>
    <p class="helper welcome-terms">${esc(issue.terms)}</p>
    <div class="welcome-actions">
      <button class="button primary" type="button" data-welcome-control data-welcome-copy>Copiar cupom</button>
      <button class="button secondary" type="button" data-welcome-control data-welcome-catalog>Continuar no catálogo</button>
      ${issue.contact || preview ? `<a class="button secondary" data-welcome-control ${preview ? 'aria-disabled="true"' : 'href="' + esc(issue.contact) + '" target="_blank" rel="noopener"'}>Conversar no WhatsApp</a>` : ''}
      ${usable && hasBag ? '<button class="button secondary" type="button" data-welcome-control data-welcome-apply>Aplicar na minha sacola</button>' : ''}
      ${another ? '<button class="button secondary" type="button" data-welcome-control data-welcome-new>Ver campanha atual</button>' : ''}
    </div>
    <p class="helper" data-welcome-feedback aria-live="polite"></p>
  </div>`;
}

function welcomeMask(value) {
  if (/[^+\d ()-]/.test(value)) return value;
  let digits = value.replace(/\D/g, '');
  const international = value.trimStart().startsWith('+') || (digits.length > 11 && digits.startsWith('55'));
  if (international && !digits.startsWith('55')) return value;
  if (international) digits = digits.slice(2);
  if (!digits || digits.length > 11) return value;
  const country = international ? '+55 ' : '';
  if (digits.length <= 2) return country + '(' + digits;
  const local = digits.slice(2);
  const split = local.length > 8 ? 5 : 4;
  return country + '(' + digits.slice(0, 2) + ') ' + local.slice(0, split) + (local.length > split ? '-' + local.slice(split) : '');
}

export function welcomePresentation(dialog, { submit, recover, hasBag, apply, onCatalog, assistance, onClose, preview = false }) {
  const abort = new AbortController();
  const { signal } = abort;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let campaign, issue, phone = '', previous, closeAction, closing = false, finishPending;
  let transition = false;
  let formEpoch = 0;
  const motion = () => reduced.matches ? 'off' : campaign?.motion || issue?.motion || 'off';

  function animate(element, keyframes, options) {
    if (motion() === 'off') options.done?.();
    else play(element, keyframes, options);
  }

  function cancelVisuals() {
    stop(dialog);
    for (const element of dialog.querySelectorAll('*')) stop(element);
    dialog.style.removeProperty('height');
  }

  function body(markup) {
    $('[data-welcome-body]', dialog).innerHTML = markup;
  }

  function draw() {
    body(issue
      ? welcomeSuccess(issue, hasBag?.(), Boolean(campaign && campaign.id !== issue.campaignId && issue.status !== 'used'), preview)
      : campaign ? welcomeForm(campaign, recover)
        : '<div class="welcome-content"><h2 id="welcome-title" tabindex="-1">Recuperar meu cupom</h2>' + welcomeRecoveryForm() + '</div>');
  }

  function catalogFocus() {
    if (onCatalog) onCatalog();
  }

  function close(action) {
    if (!dialog.open || closing) return;
    closing = true;
    closeAction = action;
    formEpoch += 1;
    finishPending?.();
    finishPending = null;
    cancelVisuals();
    const content = $('[data-welcome-body]', dialog);
    content.inert = true;
    dialog.dataset.dialogPhase = 'closing';
    animate(dialog, { opacity: [1, 0] }, { duration: .18, done: () => dialog.close() });
  }

  dialog.addEventListener('close', () => {
    cancelVisuals();
    const action = closeAction;
    closeAction = undefined;
    closing = false;
    transition = false;
    delete dialog.dataset.dialogPhase;
    $('[data-welcome-body]', dialog).inert = false;
    previous?.isConnected && previous.focus({ preventScroll: true });
    onClose?.();
    action?.();
  }, { signal });
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    close();
  }, { signal });
  dialog.addEventListener('input', (event) => {
    if (event.target.id !== 'welcome-phone') return;
    const input = event.target;
    if (event.inputType !== 'deleteContentBackward' && input.selectionStart === input.value.length) input.value = welcomeMask(input.value);
    input.removeAttribute('aria-invalid');
    $('#welcome-error', dialog).hidden = true;
  }, { signal });

  dialog.addEventListener('click', async (event) => {
    const target = event.target.closest('button');
    if (target?.matches('[data-welcome-close]')) close();
    if (event.target === dialog) {
      const bounds = dialog.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) close();
    }
    if (target?.matches('[data-welcome-catalog]') && !preview) close(catalogFocus);
    if (target?.matches('[data-welcome-new]')) {
      issue = null;
      draw();
      $('#welcome-phone', dialog)?.focus({ preventScroll: true });
    }
    if (target?.matches('[data-welcome-apply]') && !preview) {
      const code = issue.code;
      close(() => apply(code, phone));
    }
    if (target?.matches('[data-welcome-copy]') && !preview) {
      const feedback = $('[data-welcome-feedback]', dialog);
      try {
        await navigator.clipboard.writeText(issue.code);
        feedback.textContent = 'Copiado!';
      } catch {
        const field = $('#welcome-code', dialog);
        field.focus({ preventScroll: true });
        field.select();
        feedback.textContent = 'Selecione e copie o código.';
      }
    }
  }, { signal });

  dialog.addEventListener('submit', async (event) => {
    if (event.target.matches('[data-welcome-recovery]')) {
      event.preventDefault();
      if (!recover || finishPending || closing) return;
      const form = event.target;
      const epoch = formEpoch;
      finishPending = pendingButton($('button', form), 'Recuperando…');
      try {
        const result = await recover(new FormData(form).get('key'));
        if (epoch !== formEpoch) return;
        issue = result.issue;
        phone = '';
        draw();
        $('#welcome-title', dialog).focus({ preventScroll: true });
      } catch (error) {
        if (epoch !== formEpoch) return;
        const feedback = $('[role="alert"]', form);
        feedback.textContent = error.message;
        feedback.hidden = false;
      } finally {
        if (epoch === formEpoch) { finishPending?.(); finishPending = null; }
      }
      return;
    }
    if (!event.target.matches('[data-welcome-form]')) return;
    event.preventDefault();
    if (!submit || finishPending || transition || closing) return;
    const form = event.target;
    const data = new FormData(form);
    const field = $('#welcome-phone', dialog);
    const errorField = $('#welcome-error', dialog);
    errorField.hidden = true;
    const value = String(data.get('phone')).trim();
    const epoch = formEpoch;
    try {
      if (!value || value.replace(/\D/g, '').length < 10) throw new Error('Informe seu WhatsApp com DDD.');
      finishPending = pendingButton($('.welcome-submit', form), 'Gerando seu cupom…');
      const result = await submit({ phone: value, marketing: data.has('marketing'), campaignId: campaign.id });
      if (epoch !== formEpoch || !dialog.open || closing) return;
      issue = result.issue;
      phone = value;
      finishPending();
      finishPending = null;
      transition = true;
      form.inert = true;
      const content = $('.welcome-content', dialog);
      animate(content, { opacity: [1, 0], ...(motion() === 'full' ? { transform: ['none', 'translateY(-4px)'] } : {}) }, {
        duration: .15, done: () => {
          if (closing) return;
          const oldHeight = dialog.getBoundingClientRect().height;
          draw();
          const height = dialog.getBoundingClientRect().height;
          const title = $('#welcome-title', dialog);
          title.focus({ preventScroll: true });
          if (motion() === 'full') play(dialog, { height: [oldHeight + 'px', height + 'px'] }, { duration: .24 });
          animate($('.welcome-content', dialog), { opacity: [0, 1], ...(motion() === 'full' ? { transform: ['translateY(6px)', 'none'] } : {}) },
            { duration: .23, done: () => { transition = false; } });
          if (motion() === 'full') play($('.welcome-result-icon', dialog), { transform: ['scale(.91)', 'scale(1)'] }, { duration: .23 });
        },
      });
    } catch (error) {
      if (epoch !== formEpoch || closing) return;
      finishPending?.();
      finishPending = null;
      errorField.textContent = error.message;
      errorField.hidden = false;
      if (!error.status || error.status === 400) field.setAttribute('aria-invalid', 'true');
      field.focus({ preventScroll: true });
      animate(errorField, { opacity: [0, 1] }, { duration: .17 });
      const link = $('[data-welcome-assistance]', dialog);
      if (assistance && error.status === 409) {
        link.href = assistance();
        link.hidden = !link.getAttribute('href');
      }
    }
  }, { signal });

  return {
    open(configuration, recovered, recoveryOnly = false) {
      if (dialog.open || document.querySelector('dialog[open]') || (!configuration && !recovered && !recoveryOnly)) return false;
      campaign = configuration;
      issue = recovered;
      if (!issue || preview) phone = '';
      previous = document.activeElement;
      dialog.innerHTML = `<button class="icon-button modal-close" type="button" aria-label="Fechar boas-vindas" data-welcome-close data-welcome-control>${icon('close')}</button>
        <div data-welcome-body></div>`;
      draw();
      const full = motion() === 'full';
      dialog.dataset.welcomeMotion = motion();
      dialog.dataset.dialogPhase = motion() === 'off' ? 'open' : 'opening';
      dialog.showModal();
      ($('#welcome-phone', dialog) || $('#welcome-title', dialog)).focus({ preventScroll: true });
      requestAnimationFrame(() => { if (dialog.dataset.dialogPhase === 'opening') dialog.dataset.dialogPhase = 'open'; });
      animate(dialog, { opacity: [0, 1], ...(full ? { transform: ['translateY(12px) scale(.97)', 'none'] } : {}) },
        { duration: full ? .31 : .18 });
      if (full) dialog.querySelectorAll('[data-welcome-group]').forEach((element, index) =>
        play(element, { opacity: [0, 1], transform: ['translateY(4px)', 'none'] }, { duration: .15, delay: index * .04 }));
      return true;
    },
    destroy() {
      abort.abort();
      formEpoch += 1;
      finishPending?.();
      cancelVisuals();
      if (dialog.open) dialog.close();
    },
  };
}
