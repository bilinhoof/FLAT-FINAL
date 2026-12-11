import { animate, renderIcon } from './interface-vendor.js';

export const motionTime = Object.freeze({ control: .17, icon: .21, list: .20, panel: .25 });
const settle = [.22, .72, .28, 1];
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const hover = matchMedia('(hover: hover) and (pointer: fine)');
const active = new Map();
const controlSelector = '.button, .icon-button, .chip, .stepper button';
const states = new WeakMap();
const closing = new WeakSet();
let pressed = null;
let marketingDialogShown = false;

export function claimMarketingDialog(claim = false) {
  if (claim) marketingDialogShown = true;
  return marketingDialogShown;
}

function effectsEnabled() {
  return !reduced.matches && !document.hidden && typeof Element.prototype.animate === 'function';
}

export function stop(element, complete = false) {
  const entry = active.get(element);
  if (!entry) return;
  active.delete(element);
  clearTimeout(entry.timer);
  try { entry.player.cancel(); } catch { /* The visual effect must never block the action. */ }
  for (const [property, value, priority] of entry.styles) {
    if (value) element.style.setProperty(property, value, priority);
    else element.style.removeProperty(property);
  }
  if (complete) entry.done?.();
}

export function play(element, frames, { duration = motionTime.control, repeat = 0, ease = settle, delay = 0, done } = {}) {
  if (!element) { done?.(); return; }
  stop(element);
  if (!effectsEnabled() || !element.isConnected) { done?.(); return; }
  const styles = Object.keys(frames).map((property) => [
    property, element.style.getPropertyValue(property), element.style.getPropertyPriority(property),
  ]);
  try {
    const player = animate(element, frames, { duration, repeat, ease, delay });
    const entry = { player, styles, done, timer: undefined };
    active.set(element, entry);
    if (repeat !== Infinity) {
      const finish = () => { if (active.get(element) === entry) stop(element, true); };
      entry.timer = setTimeout(finish, (duration + delay) * 1000 + 70);
      void Promise.resolve(player).then(finish, finish);
    }
  } catch {
    done?.();
  }
}

export function pulse(element, amount = 1.12) {
  play(element, { transform: ['scale(1)', 'scale(' + amount + ')', 'scale(1)'] }, { duration: .29 });
}

export function spin(element) {
  play(element, { transform: ['rotate(0deg)', 'rotate(360deg)'] }, { duration: 1, repeat: Infinity, ease: 'linear' });
}

export function screenStatus(element, message, symbol) {
  if (!element) return;
  const previous = element.querySelector('[data-symbol]');
  if (previous) stop(previous);
  const icon = renderIcon(symbol);
  const label = document.createElement('span');
  label.textContent = message;
  element.replaceChildren();
  if (icon) element.insertAdjacentHTML('afterbegin', icon);
  element.append(label);
  element.classList.toggle('ui-status', Boolean(symbol));
  if (symbol === 'loading') spin(element.querySelector('[data-symbol="loading"]'));
}

export function pendingButton(button, label) {
  if (!button || button.hasAttribute('aria-busy')) return () => {};
  const content = Array.from(button.childNodes);
  const disabled = button.disabled;
  button.style.setProperty('--pending-width', button.offsetWidth + 'px');
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  screenStatus(button, label, 'loading');
  return () => {
    const spinner = button.querySelector('[data-symbol="loading"]');
    if (spinner) stop(spinner);
    button.replaceChildren(...content);
    button.classList.remove('ui-status');
    button.style.removeProperty('--pending-width');
    button.disabled = disabled;
    button.removeAttribute('aria-busy');
  };
}

function activeControl(event) {
  const button = event.target instanceof Element && event.target.closest(controlSelector);
  return button && !button.hasAttribute('data-welcome-control') && !button.matches(':disabled,[aria-disabled="true"]') ? button : null;
}

function controlState(button, key, value) {
  const state = states.get(button) || {};
  if (state[key] === value) return;
  state[key] = value;
  states.set(button, state);
  const danger = button.classList.contains('danger');
  const to = state.press ? '0.975' : (state.hover || state.focus) && !danger ? '1.025' : '1';
  if ((button.dataset.uiScale || '1') === to) return;
  const from = getComputedStyle(button).scale || '1';
  button.dataset.uiScale = to;
  play(button, { scale: [from === 'none' ? '1' : from, to] });
  if ((key === 'hover' || key === 'focus') && value && !danger) {
    const icon = button.querySelector('[data-symbol="plus"],[data-symbol="edit"],[data-symbol="gear"]');
    play(icon, { transform: ['rotate(0deg)', 'rotate(10deg)', 'rotate(0deg)'] }, { duration: motionTime.icon });
  }
}

function mountControls() {
  document.addEventListener('pointerover', (event) => {
    if (!hover.matches || event.pointerType !== 'mouse') return;
    const button = activeControl(event);
    if (button && !button.contains(event.relatedTarget)) controlState(button, 'hover', true);
  });
  document.addEventListener('pointerout', (event) => {
    if (event.pointerType !== 'mouse') return;
    const button = event.target instanceof Element && event.target.closest(controlSelector);
    if (button && !button.contains(event.relatedTarget)) controlState(button, 'hover', false);
  });
  document.addEventListener('focusin', (event) => {
    const button = activeControl(event);
    if (button?.matches(':focus-visible')) controlState(button, 'focus', true);
  });
  document.addEventListener('focusout', (event) => {
    const button = event.target instanceof Element && event.target.closest(controlSelector);
    if (button) controlState(button, 'focus', false);
  });
  document.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    pressed = activeControl(event);
    if (pressed) controlState(pressed, 'press', true);
  });
  function release() {
    if (pressed) controlState(pressed, 'press', false);
    pressed = null;
  }
  document.addEventListener('pointerup', release);
  document.addEventListener('pointercancel', release);
  document.addEventListener('keydown', (event) => {
    if (event.repeat || !['Enter', ' '].includes(event.key)) return;
    const button = activeControl(event);
    if (button) controlState(button, 'press', true);
  });
  document.addEventListener('keyup', (event) => {
    if (!['Enter', ' '].includes(event.key)) return;
    const button = activeControl(event);
    if (button) controlState(button, 'press', false);
  });
}

export function showDialog(dialog) {
  if (!dialog || dialog.open) return;
  const move = dialog.classList.contains('drawer') ? 'translateX(22px)' : 'translateY(8px) scale(.985)';
  dialog.dataset.dialogPhase = effectsEnabled() ? 'opening' : 'open';
  dialog.showModal();
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (dialog.dataset.dialogPhase === 'opening') dialog.dataset.dialogPhase = 'open';
  }));
  play(dialog, { opacity: [0, 1], transform: [move, 'none'] }, { duration: motionTime.panel });
}

export function closeDialog(dialog) {
  if (!dialog?.open || closing.has(dialog)) return;
  closing.add(dialog);
  dialog.dataset.dialogPhase = 'closing';
  const move = dialog.classList.contains('drawer') ? 'translateX(22px)' : 'translateY(8px) scale(.985)';
  const current = getComputedStyle(dialog);
  play(dialog, { opacity: [current.opacity, 0], transform: [current.transform, move] }, {
    duration: motionTime.panel, done: () => {
      dialog.close();
      delete dialog.dataset.dialogPhase;
      closing.delete(dialog);
    },
  });
}

function mountDialogs() {
  document.addEventListener('cancel', (event) => {
    if (!(event.target instanceof HTMLDialogElement) || event.target.hasAttribute('data-managed-dialog')) return;
    event.preventDefault();
    closeDialog(event.target);
  }, true);
  document.addEventListener('click', (event) => {
    if (event.target.closest('dialog[data-dialog-phase="closing"]')) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, true);
  document.addEventListener('click', (event) => {
    const button = event.target.closest('[data-close]');
    if (button) closeDialog(document.getElementById(button.dataset.close));
    if (!(event.target instanceof HTMLDialogElement) || event.target.hasAttribute('data-managed-dialog')) return;
    const rect = event.target.getBoundingClientRect();
    if (event.clientX < rect.x || event.clientX > rect.right || event.clientY < rect.y || event.clientY > rect.bottom) closeDialog(event.target);
  });
}

function mountNav() {
  const trigger = document.getElementById('menu-button');
  const nav = document.getElementById('nav');
  if (!trigger || !nav) return;
  const close = (focus = false) => {
    if (trigger.getAttribute('aria-expanded') !== 'true') return;
    trigger.setAttribute('aria-expanded', 'false');
    nav.inert = true;
    if (focus) trigger.focus();
    play(nav, { opacity: [getComputedStyle(nav).opacity, 0], transform: ['none', 'translateY(-6px)'] }, {
      duration: motionTime.panel, done: () => nav.classList.remove('open'),
    });
  };
  trigger.onclick = () => {
    if (trigger.getAttribute('aria-expanded') === 'true') { close(true); return; }
    nav.inert = false;
    nav.classList.add('open');
    trigger.setAttribute('aria-expanded', 'true');
    play(nav, { opacity: [0, 1], transform: ['translateY(-6px)', 'none'] }, { duration: motionTime.panel });
  };
  nav.addEventListener('click', (event) => { if (event.target.closest('a')) close(true); });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && (event.target === trigger || nav.contains(event.target))) close(true);
  });
  matchMedia('(max-width:620px)').addEventListener('change', () => {
    stop(nav);
    nav.classList.remove('open');
    nav.inert = false;
    trigger.setAttribute('aria-expanded', 'false');
  });
}

function mountTheme() {
  const holder = document.querySelector('[data-theme-control]');
  if (!holder) return;
  const options = { light: ['Claro', 'sun'], dark: ['Escuro', 'moon'], system: ['Automático', 'monitor'] };
  holder.innerHTML = `<button type="button" class="icon-button theme-trigger" aria-expanded="false" aria-controls="theme-options"><span class="theme-glyph"></span></button>
    <div class="theme-popup" id="theme-options" role="group" aria-label="Tema de aparência" hidden>
    ${Object.entries(options).map(([value, [label, icon]]) => `<label><input type="radio" name="appearance" value="${value}">${renderIcon(icon)}${label}</label>`).join('')}
    </div>`;
  const trigger = holder.querySelector('button');
  const glyphs = holder.querySelector('.theme-glyph');
  const popup = holder.querySelector('.theme-popup');
  const root = document.documentElement;
  function sync() {
    const choice = root.dataset.themeChoice || 'light';
    const kind = root.dataset.theme === 'dark' ? 'moon' : 'sun';
    popup.querySelector('input[value="' + choice + '"]').checked = true;
    trigger.setAttribute('aria-label', 'Tema: ' + options[choice][0]);
    const previous = glyphs.lastElementChild;
    if (previous?.dataset.kind === kind) return;
    for (const old of Array.from(glyphs.children)) {
      if (old !== previous) {
        stop(old);
        old.remove();
      }
    }
    const next = document.createElement('span');
    next.dataset.kind = kind;
    next.innerHTML = renderIcon(kind);
    glyphs.append(next);
    if (previous) {
      play(previous, { opacity: [1, 0], transform: ['rotate(0deg)', 'rotate(-32deg)'] }, {
        duration: motionTime.icon, done: () => previous.remove(),
      });
      play(next, { opacity: [0, 1], transform: ['rotate(32deg)', 'rotate(0deg)'] }, { duration: motionTime.icon });
    }
  }
  function close(focus = false) {
    if (trigger.getAttribute('aria-expanded') !== 'true') return;
    trigger.setAttribute('aria-expanded', 'false');
    popup.inert = true;
    if (focus) trigger.focus();
    play(popup, { opacity: [getComputedStyle(popup).opacity, 0], transform: ['none', 'translateY(-5px)'] }, {
      duration: motionTime.panel, done: () => { popup.hidden = true; },
    });
  }
  trigger.onclick = () => {
    if (trigger.getAttribute('aria-expanded') === 'true') { close(true); return; }
    popup.hidden = false;
    popup.inert = false;
    trigger.setAttribute('aria-expanded', 'true');
    popup.querySelector(':checked')?.focus();
    play(popup, { opacity: [0, 1], transform: ['translateY(-5px)', 'none'] }, { duration: motionTime.panel });
  };
  popup.addEventListener('change', (event) => {
    if (event.target.name === 'appearance') document.dispatchEvent(new CustomEvent('flat3d:mudar-tema', { detail: event.target.value }));
  });
  document.addEventListener('click', (event) => { if (!holder.contains(event.target)) close(holder.contains(document.activeElement)); });
  holder.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { event.stopPropagation(); close(true); }
  });
  document.addEventListener('flat3d:tema', sync);
  sync();
}

let initialized = false;
export function mountInterface() {
  if (initialized) return;
  initialized = true;
  document.documentElement.style.setProperty('--ui-panel-duration', motionTime.panel + 's');
  mountControls();
  mountDialogs();
  mountNav();
  mountTheme();
  const observer = new MutationObserver(() => {
    for (const element of active.keys()) if (!element.isConnected) stop(element);
  });
  observer.observe(document.body, { subtree: true, childList: true });
  reduced.addEventListener('change', () => { for (const element of active.keys()) stop(element, true); });
  addEventListener('pagehide', () => {
    observer.disconnect();
    for (const element of active.keys()) stop(element, true);
  });
  addEventListener('pageshow', () => observer.observe(document.body, { subtree: true, childList: true }));
}

const visible = (box) => box.bottom > 0 && box.top < window.innerHeight;
export function patchList(container, markup, key, { relocate = true, reuse = false } = {}) {
  const template = document.createElement('template');
  template.innerHTML = markup;
  const old = Array.from(container.children).filter((node) => !node.classList.contains('ui-ghost'));
  const keyed = new Map(old.filter((node) => node.hasAttribute(key)).map((node) => [node.getAttribute(key), node]));
  const next = Array.from(template.content.children).map((node) => {
    const existing = keyed.get(node.getAttribute(key));
    return existing && (reuse || existing.isEqualNode(node)) ? existing : node;
  });
  const keep = new Set(next);
  const nextKeys = new Set(next.filter((node) => node.hasAttribute(key)).map((node) => node.getAttribute(key)));
  const animated = effectsEnabled() && visible(container.getBoundingClientRect());
  const place = animated ? container.getBoundingClientRect() : null;
  const positions = animated ? new Map([...keyed].map(([id, node]) => [id, node.getBoundingClientRect()])) : new Map();
  if (animated) for (const node of keyed.values()) stop(node);
  const scrollX = container.scrollLeft;
  const scrollY = container.scrollTop;

  if (animated) {
    // Exit copies are decorative and detached from actions. The actual rows change immediately.
    for (const [id, node] of keyed) {
      const box = positions.get(id);
      if (nextKeys.has(id) || !visible(box)) continue;
      const ghost = node.cloneNode(true);
      ghost.classList.add('ui-ghost');
      ghost.removeAttribute(key);
      ghost.removeAttribute('id');
      for (const child of ghost.querySelectorAll('[id]')) child.removeAttribute('id');
      ghost.setAttribute('aria-hidden', 'true');
      ghost.inert = true;
      ghost.style.width = box.width + 'px';
      ghost.style.height = box.height + 'px';
      ghost.style.left = box.left - place.left + scrollX + 'px';
      ghost.style.top = box.top - place.top + scrollY + 'px';
      container.append(ghost);
      play(ghost, { opacity: [1, 0], transform: ['none', 'translateY(-4px)'] }, {
        duration: motionTime.list, done: () => ghost.remove(),
      });
    }
  }

  for (const node of old) if (!keep.has(node)) node.remove();
  let cursor = container.firstElementChild;
  for (const node of next) {
    if (node !== cursor) container.insertBefore(node, cursor);
    cursor = node.nextElementSibling;
  }

  if (!animated) return;
  for (const node of next) {
    if (!node.hasAttribute(key)) continue;
    const box = node.getBoundingClientRect();
    if (!visible(box)) continue;
    const before = positions.get(node.getAttribute(key));
    if (!before) {
      play(node, { opacity: [0, 1], transform: ['translateY(5px)', 'none'] }, { duration: motionTime.list });
    } else if (relocate) {
      const x = before.left - box.left;
      const y = before.top - box.top;
      if (Math.abs(x) > 1 || Math.abs(y) > 1) {
        play(node, { transform: ['translate(' + x + 'px,' + y + 'px)', 'none'] }, { duration: motionTime.list });
      }
    }
  }
}
