const ROTATION_DELAY = 4000;
const TRANSITION_TIME = 850;
const HANDOFF = 0.44;
const FRONT_DELAY = 30;
const LIFT_EASING = 'cubic-bezier(.34,0,.24,1)';
const SETTLE_EASING = 'cubic-bezier(.33,0,.24,1)';
const MAX_VISIBLE = 3;
const peelPose = 'var(--stack-peel)';
const pose = (depth) => 'var(--stack-pose-' + Math.min(depth, MAX_VISIBLE - 1) + ')';

function mountStack(root) {
  const stage = root.querySelector('[data-stack-stage]');
  const cards = Array.from(root.querySelectorAll('[data-stack-card]'));
  if (cards.length < 2) return () => {};

  const nextButton = root.querySelector('[data-stack-next]');
  const playButton = root.querySelector('[data-stack-play]');
  const controls = root.querySelector('[data-stack-controls]');
  const status = root.querySelector('[data-stack-status]');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const abort = new AbortController();
  const events = { signal: abort.signal };
  let active = Math.max(0, cards.findIndex((card) => card.hasAttribute('aria-current')));
  let timeout;
  let running = null;
  let ready = false;
  let manuallyPaused = false;
  let hovering = matchMedia('(hover: hover)').matches && stage.matches(':hover');
  let focused = root.contains(document.activeElement) && document.activeElement.matches(':focus-visible');
  let suspended = false;
  let touch = null;
  const loads = new Map();
  const failed = new Set();

  const indexAfter = (index, distance = 1) => (index + distance) % cards.length;
  const orderFrom = (front) => cards.map((_, offset) => indexAfter(front, offset)).filter((index) => !failed.has(index));
  const hidden = () => document.hidden || suspended;
  const motionOff = () => motion.matches || typeof cards[0].animate !== 'function';
  const paused = () => !ready || hidden() || motionOff() || manuallyPaused || hovering || focused || touch !== null;

  function loadImage(index) {
    if (loads.has(index)) return loads.get(index);
    const img = cards[index].querySelector('img');
    if (!img.hasAttribute('src')) img.src = img.dataset.src;
    const loaded = img.complete
      ? Promise.resolve(img.naturalWidth > 0)
      : img.decode().then(() => true, () => false);
    const result = loaded.then((ok) => {
      if (!ok) {
        failed.add(index);
        if (index !== active) cards[index].hidden = true;
      }
      return ok;
    });
    loads.set(index, result);
    return result;
  }

  async function nextLoaded(index) {
    for (const candidate of orderFrom(index)) {
      if (abort.signal.aborted) return null;
      if (candidate !== index && await loadImage(candidate)) return candidate;
    }
    return null;
  }

  function preload() {
    if (abort.signal.aborted) return;
    // Keep the next card decoded and the card just beyond the stack on its way.
    for (const index of orderFrom(active).slice(1, MAX_VISIBLE + 1)) void loadImage(index);
  }

  function schedule() {
    clearTimeout(timeout);
    if (!paused() && !running && !abort.signal.aborted && orderFrom(active).length > 1) {
      timeout = setTimeout(() => void advance(false), ROTATION_DELAY);
    }
  }

  function show(index) {
    active = index;
    const order = orderFrom(active);
    root.hidden = order.length === 0;
    controls.hidden = !ready || order.length < 2;
    cards.forEach((card, position) => {
      const depth = order.indexOf(position);
      card.dataset.depth = String(depth < 0 ? MAX_VISIBLE - 1 : Math.min(depth, MAX_VISIBLE - 1));
      card.hidden = depth < 0 || depth >= MAX_VISIBLE;
      card.style.removeProperty('z-index');
      if (depth === 0) {
        card.setAttribute('aria-current', 'true');
        card.removeAttribute('aria-hidden');
      } else {
        card.removeAttribute('aria-current');
        card.setAttribute('aria-hidden', 'true');
      }
    });
    preload();
  }

  function finish(run, index, announce = false) {
    if (running !== run) return;
    running = null;
    run.animations.forEach((animation) => animation.cancel());
    const changed = index !== active;
    show(index);
    if (announce) status.textContent = 'Foto ' + (index + 1) + ' de ' + cards.length + '.';
    else if (changed) status.textContent = '';
    schedule();
  }

  function animateCard(run, card, keyframes, timing) {
    const animation = card.animate(keyframes, { duration: TRANSITION_TIME, fill: 'both', ...timing });
    run.animations.add(animation);
    if (hidden()) animation.pause();
    return animation.finished.catch(() => {});
  }

  async function advance(manual) {
    if (!ready || running || hidden() || abort.signal.aborted) return;
    clearTimeout(timeout);
    const run = { next: null, manual, animations: new Set() };
    running = run;
    try {
      run.next = await nextLoaded(active);
      if (run.next === null || running !== run || hidden() || (!manual && paused())) return;
      if (motionOff()) {
        finish(run, run.next, manual);
        return;
      }

      const animations = [];
      const incomingOrder = orderFrom(run.next);
      cards.forEach((card, index) => {
        if (index === active) return;
        const depth = incomingOrder.indexOf(index);
        if (depth < 0 || depth >= MAX_VISIBLE) return;
        const previous = Number(card.dataset.depth);
        card.hidden = false;
        card.style.zIndex = String(MAX_VISIBLE - Math.min(previous, MAX_VISIBLE - 1));
        animations.push(animateCard(run, card, [{ transform: pose(previous) }, { transform: pose(depth) }], {
          duration: TRANSITION_TIME - FRONT_DELAY, delay: FRONT_DELAY, easing: SETTLE_EASING,
        }));
      });

      const outgoing = cards[active];
      // Both effects start together. Drawing order switches at the turn in the continuous transform.
      animations.push(
        animateCard(run, outgoing, [
          { transform: pose(0), offset: 0, easing: LIFT_EASING },
          { transform: peelPose, offset: HANDOFF, easing: SETTLE_EASING },
          { transform: pose(incomingOrder.length - 1), offset: 1 },
        ]),
        animateCard(run, outgoing, [{ zIndex: 3 }, { zIndex: 0 }], {
          duration: TRANSITION_TIME * HANDOFF, easing: 'steps(1, end)',
        }),
      );
      await Promise.all(animations);
      finish(run, run.next, manual);
    } finally {
      if (running === run) finish(run, active);
    }
  }

  function updatePlay() {
    playButton.disabled = motionOff();
    playButton.textContent = motionOff() ? 'Pausado' : manuallyPaused ? 'Reproduzir' : 'Pausar';
    playButton.setAttribute('aria-label', motionOff()
      ? 'Troca automática indisponível com o movimento reduzido'
      : (manuallyPaused ? 'Reproduzir' : 'Pausar') + ' troca automática de fotos');
  }

  nextButton.addEventListener('click', () => void advance(true), events);
  playButton.addEventListener('click', () => {
    manuallyPaused = !manuallyPaused;
    updatePlay();
    schedule();
  }, events);

  stage.addEventListener('pointerenter', (event) => {
    if (event.pointerType !== 'mouse') return;
    hovering = true;
    schedule();
  }, events);
  stage.addEventListener('pointerleave', (event) => {
    if (event.pointerType !== 'mouse') return;
    hovering = false;
    schedule();
  }, events);
  root.addEventListener('focusin', (event) => {
    focused = event.target.matches(':focus-visible');
    schedule();
  }, events);
  root.addEventListener('keydown', () => {
    focused = true;
    schedule();
  }, events);
  root.addEventListener('pointerdown', () => {
    focused = false;
    schedule();
  }, events);
  root.addEventListener('focusout', (event) => {
    focused = root.contains(event.relatedTarget) && event.relatedTarget.matches(':focus-visible');
    schedule();
  }, events);

  stage.addEventListener('pointerdown', (event) => {
    if (event.pointerType !== 'touch' || !event.isPrimary) return;
    touch = { id: event.pointerId, x: event.clientX, y: event.clientY };
    schedule();
  }, events);
  stage.addEventListener('pointerup', (event) => {
    if (touch?.id !== event.pointerId) return;
    const dx = Math.abs(event.clientX - touch.x);
    const dy = Math.abs(event.clientY - touch.y);
    touch = null;
    const threshold = Math.max(28, Math.min(52, stage.clientWidth * 0.12));
    if (dx >= threshold && dx > dy * 1.45) void advance(true);
    else schedule();
  }, events);
  stage.addEventListener('pointercancel', (event) => {
    if (touch?.id !== event.pointerId) return;
    touch = null;
    schedule();
  }, events);

  document.addEventListener('visibilitychange', () => {
    running?.animations.forEach((animation) => {
      if (animation.playState === 'finished') return;
      if (hidden()) animation.pause();
      else animation.play();
    });
    schedule();
  }, events);
  window.addEventListener('pagehide', () => {
    suspended = true;
    touch = null;
    if (running) finish(running, active);
    schedule();
  }, events);
  window.addEventListener('pageshow', () => {
    suspended = false;
    schedule();
  }, events);
  motion.addEventListener('change', () => {
    if (motionOff() && running?.animations.size) finish(running, running.next, running.manual);
    updatePlay();
    schedule();
  }, events);

  updatePlay();
  show(active);
  void (async () => {
    const first = await loadImage(active) ? active : await nextLoaded(active);
    if (abort.signal.aborted) return;
    ready = true;
    show(first ?? active);
    schedule();
  })();

  return () => {
    abort.abort();
    clearTimeout(timeout);
    if (running) finish(running, active);
  };
}

customElements.define('hero-photo-stack', class extends HTMLElement {
  connectedCallback() {
    this.stopStack ??= mountStack(this);
  }

  disconnectedCallback() {
    this.stopStack?.();
    this.stopStack = null;
  }
});

const singleHero = document.querySelector('.hero-visual .hero-image');
if (singleHero) {
  const fallback = () => { singleHero.hidden = true; };
  singleHero.addEventListener('error', fallback, { once: true });
  if (singleHero.complete && !singleHero.naturalWidth) fallback();
}
