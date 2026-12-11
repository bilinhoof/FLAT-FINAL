import { $, api, toast } from './common.js?v=6';
import { claimMarketingDialog, showDialog } from './interface.js';
import { promotionMarkup } from './promotion-view.js';

const sessionKey = 'flat3d:popups';
const cookieKey = 'flat3d_popups';
const windowPrefix = 'flat3d.popups:';
const day = 86400000;
const memory = new Map();

function storageValue(storage, key) {
  try { return window[storage].getItem(key); } catch { return null; }
}

function writeStorage(storage, key, value) {
  try { window[storage].setItem(key, value); return true; } catch { return false; }
}

function sessionRecord() {
  try {
    let cookie = '';
    try { cookie = document.cookie; } catch { /* Cookies can be restricted independently of Web Storage. */ }
    const entry = cookie.split('; ').find((part) => part.startsWith(cookieKey + '='));
    const windowValue = window.name.startsWith(windowPrefix) ? window.name.slice(windowPrefix.length) : null;
    const value = windowValue || (entry && decodeURIComponent(entry.slice(cookieKey.length + 1))) || storageValue('sessionStorage', sessionKey);
    const record = value && JSON.parse(value);
    if (typeof record?.opened === 'boolean' && record.first && typeof record.first === 'object') return record;
  } catch { /* The page can still keep in-memory state. */ }
  return memory.get(sessionKey) || { opened: false, first: {} };
}

function writeSession(record) {
  memory.set(sessionKey, record);
  const serialized = JSON.stringify(record);
  if (writeStorage('sessionStorage', sessionKey, serialized)) {
    if (window.name.startsWith(windowPrefix)) window.name = '';
    return;
  }
  // Keep the same-tab visit even when both Web Storage and cookies are blocked.
  if (!window.name || window.name.startsWith(windowPrefix)) {
    window.name = windowPrefix + serialized;
    return;
  }
  try {
    document.cookie = cookieKey + '=' + encodeURIComponent(serialized)
      + '; Path=/; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : '');
  } catch { /* Some browsers block all storage. */ }
}

const campaignKey = (campaign) => campaign.id + ':' + campaign.generation;
const timeKey = (campaign) => sessionKey + ':' + campaignKey(campaign);

function permitted(campaign, session, now) {
  if (session.opened || (campaign.endsAt != null && campaign.endsAt <= now)) return false;
  if (campaign.frequency === 'session') return true;
  const value = Number(storageValue('localStorage', timeKey(campaign)) || memory.get(timeKey(campaign)));
  return !value || (campaign.frequency === 'daily' && now - value >= day);
}

export function mountPromotions(page, beforeNavigate) {
  if (!['home', 'item'].includes(page)) return;
  const params = new URLSearchParams({ page });
  if (page === 'item') params.set('item', location.pathname.split('/').filter(Boolean).at(-1));
  const route = '/api/popups?' + params;
  const dialog = $('#promotion-dialog');
  let lifecycle;
  let timer;
  let interactingUntil = 0;
  let previousFocus;
  const mobile = matchMedia('(max-width: 620px)');
  const busy = () => Date.now() < interactingUntil || !!$('dialog[open],[aria-busy="true"]')
    || document.activeElement?.matches('input,textarea,select,[contenteditable]');

  function matchAlt() {
    const image = $('[data-alt]', dialog);
    if (!image) return;
    image.alt = mobile.matches ? image.dataset.mobileAlt || image.dataset.alt : image.dataset.alt;
    $('[data-promo-link]', dialog)?.setAttribute('aria-label', (image.alt || 'Imagem da campanha') + ' · Abrir produto');
  }

  dialog.addEventListener('close', () => {
    if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
  });
  dialog.addEventListener('click', (event) => {
    const copy = event.target.closest('[data-promo-copy]');
    if (copy) {
      const clipboard = navigator.clipboard;
      if (clipboard) void clipboard.writeText(copy.dataset.promoCopy)
        .then(() => toast('Cupom copiado.'), () => toast('Selecione o código exibido para copiar.', 'info'));
      else toast('Selecione o código exibido para copiar.', 'info');
    }
    if (event.target.closest('[data-promo-link]') && !event.defaultPrevented) {
      beforeNavigate();
      dialog.close();
    }
  });
  for (const type of ['pointerdown', 'keydown', 'wheel', 'touchmove']) {
    document.addEventListener(type, () => { interactingUntil = Date.now() + 800; }, { passive: true });
  }
  mobile.addEventListener('change', matchAlt);

  async function start() {
    if (sessionRecord().opened) return;
    lifecycle = new AbortController();
    const { signal } = lifecycle;
    async function schedule(candidates, fresh = false) {
      if (signal.aborted || claimMarketingDialog()) return;
      const session = sessionRecord();
      const now = Date.now();
      const selected = candidates.find((campaign) => permitted(campaign, session, now));
      if (!selected) return;
      const key = campaignKey(selected);
      if (!session.first[key]) {
        session.first[key] = now;
        writeSession(session);
      }
      if (document.hidden) {
        document.addEventListener('visibilitychange', () => void schedule(candidates), { once: true, signal });
        return;
      }
      const wait = session.first[key] + selected.delay * 1000 - now;
      if (wait > 0 || busy()) {
        timer = setTimeout(() => void schedule(candidates), Math.max(wait, 350));
        return;
      }
      if (!fresh) {
        try { await schedule((await api(route, { signal })).campaigns, true); } catch { /* Campaigns are optional. */ }
        return;
      }
      previousFocus = document.activeElement;
      dialog.innerHTML = promotionMarkup(selected);
      matchAlt();
      showDialog(dialog);
      if (dialog.open) {
        claimMarketingDialog(true);
        session.opened = true;
        writeSession(session);
        if (selected.frequency !== 'session') {
          const value = String(now);
          memory.set(timeKey(selected), value);
          writeStorage('localStorage', timeKey(selected), value);
        }
      }
    }

    try { await schedule((await api(route, { signal })).campaigns, true); } catch { /* Campaigns are optional. */ }
  }

  addEventListener('pagehide', () => { clearTimeout(timer); lifecycle?.abort(); });
  addEventListener('pageshow', (event) => { if (event.persisted) void start(); });
  void start();
}
