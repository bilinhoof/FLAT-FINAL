class AnnouncementBar extends HTMLElement {
  connectedCallback() {
    this.stop ??= mountAnnouncement(this);
  }

  disconnectedCallback() {
    this.stop?.();
    this.stop = null;
  }
}

function mountAnnouncement(bar) {
  const viewport = bar.querySelector('[data-announcement-viewport]');
  const track = bar.querySelector('[data-announcement-track]');
  const cycle = bar.querySelector('[data-announcement-cycle]');
  const toggle = bar.querySelector('[data-announcement-toggle]');
  const preference = matchMedia('(prefers-reduced-motion: reduce)');
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  const events = { signal };
  let hovering = matchMedia('(hover: hover)').matches && bar.matches(':hover');
  let manuallyPaused = bar.hasAttribute('data-user-paused');
  let animation;
  let cycleWidth = 0;
  let phase = 0;
  let copies = [];
  let frame;
  let timer;
  let refreshing = false;
  let nextChange = Number(bar.dataset.nextChange) || 0;

  function syncPause() {
    if (!animation) return;
    if (manuallyPaused || document.hidden || hovering || bar.contains(document.activeElement)) animation.pause();
    else animation.play();
  }

  function updateToggle() {
    toggle.hidden = !animation;
    toggle.textContent = manuallyPaused ? 'Reproduzir' : 'Pausar';
    toggle.setAttribute('aria-label', toggle.textContent + ' movimento da faixa de avisos');
  }

  function stopMotion() {
    phase = animation?.effect.getComputedTiming().progress ?? phase;
    animation?.cancel();
    animation = null;
    bar.removeAttribute('data-moving');
    copies.forEach((copy) => copy.remove());
    copies = [];
    updateToggle();
  }

  function measure() {
    if (signal.aborted) return;
    if (bar.hidden || bar.dataset.mode !== 'scroll' || preference.matches || typeof track.animate !== 'function') {
      stopMotion();
      return;
    }
    if (cycle.querySelector('a:focus-visible')) return;
    bar.setAttribute('data-moving', '');
    const width = cycle.getBoundingClientRect().width;
    const visible = viewport.clientWidth;
    if (!width || !visible) { stopMotion(); return; }

    const count = Math.ceil(visible / width) + 1;
    while (copies.length > count) copies.pop().remove();
    while (copies.length < count) {
      const copy = cycle.cloneNode(true);
      copy.removeAttribute('data-announcement-cycle');
      copy.setAttribute('data-announcement-copy', '');
      copy.setAttribute('aria-hidden', 'true');
      copy.querySelectorAll('a').forEach((link) => { link.tabIndex = -1; });
      track.append(copy);
      copies.push(copy);
    }
    if (!animation || width !== cycleWidth) {
      phase = animation?.effect.getComputedTiming().progress ?? phase;
      animation?.cancel();
      cycleWidth = width;
      const duration = 1000 * width / Number(bar.dataset.speed);
      const poses = ['translate3d(0,0,0)', 'translate3d(' + -width + 'px,0,0)'];
      if (bar.dataset.direction === 'right') poses.reverse();
      animation = track.animate(poses.map((transform) => ({ transform })), { duration, iterations: Infinity, easing: 'linear' });
      animation.currentTime = duration * phase;
    }
    updateToggle();
    syncPause();
  }

  function requestMeasure() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(measure);
  }

  function schedule() {
    clearTimeout(timer);
    if (nextChange && !signal.aborted && !document.hidden) {
      timer = setTimeout(refresh, Math.min(2147483647, Math.max(0, nextChange - Date.now())));
    }
  }

  async function refresh() {
    if (refreshing || signal.aborted || document.hidden) return;
    if (Date.now() < nextChange) { schedule(); return; }
    refreshing = true;
    try {
      const response = await fetch('/api/faixa-avisos', { signal, cache: 'no-store' });
      if (!response.ok) throw new Error('Não foi possível atualizar a faixa.');
      const { html } = await response.json();
      if (signal.aborted) return;
      const template = document.createElement('template');
      template.innerHTML = html;
      const incoming = template.content.querySelector('announcement-bar');
      if (!incoming) { bar.remove(); return; }
      if (manuallyPaused) incoming.setAttribute('data-user-paused', '');
      const focused = document.activeElement;
      const retainLink = focused instanceof HTMLAnchorElement && cycle.contains(focused);
      const retainControl = focused === toggle;
      bar.replaceWith(incoming);
      if (retainLink) {
        const next = [...incoming.querySelectorAll('[data-announcement-cycle] a')].find((link) => link.href === focused.href && link.textContent === focused.textContent);
        next?.focus({ preventScroll: true });
      } else if (retainControl) requestAnimationFrame(() => incoming.querySelector('[data-announcement-toggle]')?.focus({ preventScroll: true }));
    } catch {
      if (signal.aborted) return;
      const now = Date.now();
      const expired = [...cycle.children].filter((message) => message.dataset.endsAt && Number(message.dataset.endsAt) <= now);
      if (expired.length) {
        stopMotion();
        expired.forEach((message) => message.remove());
        bar.hidden = !cycle.children.length;
        requestMeasure();
      }
      nextChange = now + 15000;
    } finally {
      refreshing = false;
      schedule();
    }
  }

  toggle.addEventListener('click', () => {
    manuallyPaused = !manuallyPaused;
    updateToggle();
    syncPause();
    if (!manuallyPaused && !toggle.matches(':focus-visible')) toggle.blur();
  }, events);
  bar.addEventListener('pointerenter', (event) => {
    if (event.pointerType === 'mouse') { hovering = true; syncPause(); }
  }, events);
  bar.addEventListener('pointerleave', (event) => {
    if (event.pointerType === 'mouse') { hovering = false; syncPause(); }
  }, events);
  bar.addEventListener('focusin', syncPause, events);
  bar.addEventListener('focusout', () => queueMicrotask(() => {
    if (signal.aborted) return;
    syncPause();
    requestMeasure();
  }), events);
  preference.addEventListener('change', requestMeasure, events);
  document.addEventListener('visibilitychange', () => { syncPause(); schedule(); }, events);
  window.addEventListener('pageshow', () => { requestMeasure(); schedule(); }, events);
  const resize = new ResizeObserver(requestMeasure);
  resize.observe(viewport);
  resize.observe(cycle);
  document.fonts?.ready.then(() => { if (!signal.aborted) requestMeasure(); });
  measure();
  schedule();
  return () => {
    lifecycle.abort();
    resize.disconnect();
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    stopMotion();
  };
}

customElements.define('announcement-bar', AnnouncementBar);
