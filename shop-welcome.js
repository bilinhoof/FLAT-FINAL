import { $, api } from './common.js?v=6';
import { claimMarketingDialog } from './interface.js';
import { welcomePresentation } from './welcome-view.js';

export function mountWelcome({ hasBag, apply, canAuto }) {
  const dialog = $('#welcome-dialog');
  const abort = new AbortController();
  const { signal } = abort;
  let campaign, issue, assistance;
  let source = 'botao';
  let timer, expiryTimer, seen = false, interactingUntil = 0;
  const button = $('#welcome-open');
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Recife', dateStyle: 'short' });
  const presentation = welcomePresentation(dialog, {
    hasBag, apply, assistance: () => assistance,
    onCatalog: () => {
      const target = $('#catalogo');
      if (!target) location.assign('/#catalogo');
      else {
        target.tabIndex = -1;
        target.focus({ preventScroll: true });
        target.scrollIntoView();
      }
    },
    async recover(key) {
      const result = await api('/api/boas-vindas/recuperar', { method: 'POST', data: { key } });
      issue = result.issue;
      refreshButton();
      return result;
    },
    async submit(data) {
      const result = await api('/api/boas-vindas', { method: 'POST', data: { ...data, source } });
      issue = result.issue;
      refreshButton();
      return result;
    },
  });

  function refreshButton() {
    button.hidden = !campaign?.button && !issue;
    const label = issue ? 'Meu cupom' : campaign?.button || '';
    $('[data-welcome-label]', button).textContent = label;
    button.setAttribute('aria-label', label);
  }

  function frequency() {
    return campaign.frequency === 'day' ? [localStorage, day.format(new Date())] : [sessionStorage, 'shown'];
  }

  function shown() {
    if (seen) return true;
    try {
      const [storage, marker] = frequency();
      return storage.getItem('flat3d:welcome:' + campaign.id) === marker;
    } catch { return false; }
  }

  function markShown() {
    clearTimeout(timer);
    seen = true;
    if (!campaign) return;
    try {
      const [storage, marker] = frequency();
      storage.setItem('flat3d:welcome:' + campaign.id, marker);
    } catch { /* Keep the in-memory marker in this tab. */ }
  }

  function expire() {
    clearTimeout(expiryTimer);
    if (!campaign?.endsAt) return;
    const delay = campaign.endsAt - Date.now();
    if (delay > 0) expiryTimer = setTimeout(expire, Math.min(delay, 2147483647));
    else {
      campaign = null;
      clearTimeout(timer);
      refreshButton();
    }
  }

  function open(origin) {
    expire();
    const recovery = origin === 'recuperacao';
    if (presentation.open(recovery ? null : campaign, recovery ? null : issue, recovery)) {
      source = origin;
      claimMarketingDialog(true);
      markShown();
    }
  }

  function auto() {
    if (signal.aborted || !campaign || issue || shown() || claimMarketingDialog()) return;
    if (document.hidden || document.querySelector('dialog[open],[aria-busy="true"],#menu-button[aria-expanded="true"]') ||
        document.activeElement?.matches('input,textarea,select,[contenteditable]') || Date.now() < interactingUntil) {
      timer = setTimeout(auto, 1250);
      return;
    }
    open('automatico');
  }

  function hashOpen() {
    if (location.hash === '#recuperar-cupom') { open('recuperacao'); return; }
    if (location.hash !== '#boas-vindas') return;
    if (!campaign && !issue) return;
    history.replaceState(history.state, '', location.pathname + location.search);
    open('faixa');
  }

  button.addEventListener('click', () => open('botao'), { signal });
  document.addEventListener('click', (event) => {
    if (!event.target.closest('a[href="/#boas-vindas"]') || (!campaign && !issue)) return;
    event.preventDefault();
    open('faixa');
  }, { signal });
  for (const type of ['input', 'keydown', 'pointerdown', 'wheel', 'touchmove']) document.addEventListener(type, () => {
    interactingUntil = Date.now() + 2300;
  }, { passive: true, signal });
  window.addEventListener('hashchange', hashOpen, { signal });

  function init() {
    void api('/api/boas-vindas', { signal }).then((data) => {
      if (signal.aborted) return;
      ({ campaign, issue, assistance } = data);
      refreshButton();
      expire();
      hashOpen();
      if (canAuto && campaign && campaign.frequency !== 'never' && !issue && !shown()) timer = setTimeout(auto, campaign.delay * 1000);
    }).catch(() => { /* The catalogue remains usable if campaign data is unavailable. */ });
  }
  window.addEventListener('pagehide', (event) => {
    clearTimeout(timer);
    clearTimeout(expiryTimer);
    if (!event.persisted) { presentation.destroy(); abort.abort(); }
  }, { signal });
  window.addEventListener('pageshow', (event) => { if (event.persisted) init(); }, { signal });
  init();
}
