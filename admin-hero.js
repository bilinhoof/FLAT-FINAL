import { $, $$, api, esc, icon, toast } from './common.js?v=5';
import { sendValidatedImage } from './admin-image-upload.js';
import { patchList, pendingButton, screenStatus } from './interface.js';

const route = '/api/admin/fotos-hero';
const extensions = 'image/jpeg,image/png,image/webp';
const devices = { desktop: { label: 'Computador', width: 1280, height: 570 }, mobile: { label: 'Celular', width: 390, height: 750 } };
const placeholder = (image) => ({
  ...image, active: true, fit: 'auto', x: 50, y: 50,
});

function rowMarkup(photo, index, length) {
  const mode = { auto: 'Padrão do Hero', contain: 'Mostrar imagem inteira', cover: 'Preencher com recorte' };
  return `<li class="hero-editor-row" data-hero-id="${esc(photo.id)}">
    <div class="hero-thumb" draggable="true" title="Arraste para reordenar">
      <img src="/midia/${esc(photo.id)}" alt="" draggable="false" loading="lazy">
      <span class="hero-grip">${icon('grip')}</span>
    </div>
    <div class="hero-editor-fields">
      <div class="hero-row-heading"><strong>Foto ${index + 1}</strong><span class="badge tinted" data-first-photo hidden>Primeira no Hero</span></div>
      <label class="field">Texto alternativo <input type="text" data-field="alt" maxlength="180" value="${esc(photo.alt)}"></label>
      <label class="field check"><input type="checkbox" data-field="active" ${photo.active ? 'checked' : ''}> Exibir no Hero</label>
      <details class="hero-framing">
        <summary>Enquadramento e ponto focal</summary>
        <label class="field"><span id="fit-${esc(photo.id)}">Enquadramento</span>
          <select data-field="fit" aria-labelledby="fit-${esc(photo.id)}">
          ${Object.entries(mode).map(([value, label]) => `<option value="${value}" ${value === photo.fit ? 'selected' : ''}>${label}</option>`).join('')}
        </select></label>
        <div class="two-fields">
          <label class="field">Ponto focal horizontal <input type="range" data-field="x" min="0" max="100" value="${photo.x}"></label>
          <label class="field">Ponto focal vertical <input type="range" data-field="y" min="0" max="100" value="${photo.y}"></label>
        </div>
      </details>
      <div class="actions hero-row-actions">
        <button type="button" class="button secondary small" data-move="-1" ${index === 0 ? 'disabled' : ''}>Mover para antes</button>
        <button type="button" class="button secondary small" data-move="1" ${index === length - 1 ? 'disabled' : ''}>Mover para depois</button>
        <button type="button" class="button secondary small" data-replace>${icon('upload')}Substituir</button>
        <button type="button" class="button danger small" data-remove>${icon('trash')}Remover</button>
        <input type="file" data-replacement accept="${extensions}" hidden>
      </div>
    </div>
  </li>`;
}

export function heroPhotosPage(root, optimize) {
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  let saved = null;
  let chunkSize = 0;
  let photos = [];
  let device = 'desktop';
  let busy = '';
  let dragged = null;
  let previewTimer;
  let previewRequest;
  let previewGeneration = 0;

  root.innerHTML = `<h3>Fotos do Hero</h3>
    <p class="intro">Organize as fotos da abertura. A primeira foto ativa aparece primeiro. A vitrine recebe a sequência quando você publica.</p>
    <section class="admin-card hero-editor" aria-label="Sequência de fotos">
      <div class="hero-editor-top">
        <label class="field">Adicionar fotos <input type="file" data-add accept="${extensions}" multiple disabled></label>
        <button type="button" class="button secondary small" data-view-preview>${icon('eye')}Ver prévia do Hero</button>
      </div>
      <div class="hero-upload-progress" data-progress hidden>
        <p class="helper" role="status" data-progress-note></p>
        <progress max="100" value="0" aria-label="Progresso do upload"></progress>
      </div>
      <p class="notice error hero-editor-message" role="alert" data-error hidden></p>
      <ol class="hero-editor-list"></ol>
      <p class="helper" role="status" data-editor-status>Carregando fotos…</p>
      <div class="actions hero-editor-actions">
        <button type="button" class="button secondary" data-save>${icon('save')}Salvar rascunho</button>
        <button type="button" class="button primary" data-publish>${icon('upload')}Publicar alterações</button>
        <button type="button" class="button danger" data-discard>${icon('trash')}Descartar alterações</button>
      </div>
    </section>
    <section class="admin-card hero-preview" aria-label="Prévia do Hero">
      <div class="hero-editor-top"><h3 tabindex="-1">Prévia do Hero</h3>
        <div class="actions" role="group" aria-label="Tamanho da prévia">
          <button type="button" class="chip" data-device="desktop" aria-pressed="true">Computador</button>
          <button type="button" class="chip" data-device="mobile" aria-pressed="false">Celular</button>
        </div>
      </div>
      <p class="helper" role="status" data-preview-status>Carregando prévia…</p>
      <div class="hero-preview-viewport"><iframe title="Prévia do Hero no computador" sandbox="allow-scripts allow-same-origin"></iframe></div>
    </section>`;

  const list = $('.hero-editor-list', root);
  const add = $('[data-add]', root);
  const status = $('[data-editor-status]', root);
  const previewStatus = $('[data-preview-status]', root);
  const frame = $('iframe', root);
  const viewport = $('.hero-preview-viewport', root);
  const progress = $('[data-progress]', root);
  const meter = $('progress', progress);
  const progressNote = $('[data-progress-note]', root);
  const errorArea = $('[data-error]', root);
  const saveButton = $('[data-save]', root);
  const publishButton = $('[data-publish]', root);
  const discardButton = $('[data-discard]', root);
  const rowFor = (id) => $$('[data-hero-id]', list).find((row) => row.dataset.heroId === id);
  const matching = (first, second) => JSON.stringify(first) === JSON.stringify(second);

  function error(message) {
    screenStatus(errorArea, message, message ? 'error' : null);
    errorArea.hidden = !message;
  }

  function syncActions() {
    const dirty = !!saved && !matching(photos, saved.draft ?? saved.published);
    const awaitingPublication = !!saved && !matching(photos, saved.published);
    saveButton.disabled = !dirty || !!busy;
    publishButton.disabled = !awaitingPublication || !!busy;
    discardButton.disabled = !saved || (!dirty && !saved.draft) || !!busy;
    add.disabled = !saved || photos.length >= 10 || !!busy;
    list.inert = busy === 'save';
    $$('[data-replace]', list).forEach((button) => { button.disabled = !!busy; });
    status.textContent = !saved ? 'Carregando fotos…'
      : dirty ? 'Alterações ainda não salvas.'
      : saved.draft ? 'Rascunho salvo. A versão publicada está na vitrine.'
      : 'Fotos sincronizadas com a versão publicada.';
  }

  function syncRow(row, photo) {
    const img = $('img', row);
    img.style.objectPosition = photo.x + '% ' + photo.y + '%';
    img.style.objectFit = photo.fit === 'contain' ? 'contain' : 'cover';
    row.classList.toggle('hero-row-inactive', !photo.active);
    $('[data-first-photo]', row).hidden = photo !== photos.find((entry) => entry.active);
  }

  function drawRows(relocate = true) {
    patchList(list, photos.length ? photos.map((photo, index) => rowMarkup(photo, index, photos.length)).join('')
      : '<li class="empty">Adicione uma foto para exibi-la no Hero.</li>', 'data-hero-id', { relocate, reuse: true });
    photos.forEach((photo, index) => {
      const row = rowFor(photo.id);
      $('strong', row).textContent = 'Foto ' + (index + 1);
      $('[data-move="-1"]', row).disabled = index === 0;
      $('[data-move="1"]', row).disabled = index === photos.length - 1;
      $('[data-field="active"]', row).checked = photo.active;
      for (const field of ['alt', 'fit', 'x', 'y']) {
        const input = $('[data-field="' + field + '"]', row);
        if (input.value !== String(photo[field])) input.value = photo[field];
      }
      syncRow(row, photo);
    });
    syncActions();
  }

  function fitFrame() {
    const view = devices[device];
    const scale = Math.min(1, viewport.clientWidth / view.width);
    frame.style.width = view.width + 'px';
    const height = frame.contentDocument?.querySelector('.hero')?.offsetHeight || view.height;
    frame.style.height = height + 'px';
    frame.style.left = (viewport.clientWidth - view.width * scale) / 2 + 'px';
    frame.style.transform = 'scale(' + scale + ')';
    viewport.style.height = Math.ceil(height * scale) + 'px';
  }

  function refreshPreview() {
    clearTimeout(previewTimer);
    previewRequest?.abort();
    const generation = ++previewGeneration;
    previewStatus.textContent = 'Atualizando prévia…';
    previewTimer = setTimeout(async () => {
      const request = new AbortController();
      previewRequest = request;
      try {
        const response = await api(route + '/previa', { method: 'POST', data: { photos }, signal: request.signal });
        if (signal.aborted || generation !== previewGeneration) return;
        frame.srcdoc = response.html;
        previewStatus.textContent = '';
      } catch (failure) {
        if (!signal.aborted && failure.name !== 'AbortError') previewStatus.textContent = failure.message;
      }
    }, 160);
  }

  function edited() {
    syncActions();
    refreshPreview();
  }

  function reorder(id, to, focus) {
    const from = photos.findIndex((photo) => photo.id === id);
    if (from < 0 || to < 0 || to >= photos.length || from === to) return;
    photos.splice(to, 0, photos.splice(from, 1)[0]);
    drawRows(Boolean(focus));
    if (focus) {
      const row = rowFor(id);
      ($(`[data-move="${focus}"]:not(:disabled)`, row) || $('[data-move]:not(:disabled)', row))?.focus();
    }
    refreshPreview();
  }

  async function uploadFiles(files, replacementId) {
    if (!files.length || busy || !saved) return;
    if (!replacementId && photos.length + files.length > 10) {
      error('A sequência aceita até 10 fotos.');
      return;
    }
    busy = 'upload';
    syncActions();
    error('');
    progress.hidden = false;
    const failures = [];
    try {
      for (const [index, file] of files.entries()) {
        if (signal.aborted) break;
        const label = (index + 1) + ' de ' + files.length + ' — ' + file.name;
        meter.removeAttribute('value');
        screenStatus(progressNote, 'Preparando ' + label, 'loading');
        try {
          const optimized = await optimize(file);
          const result = await sendValidatedImage(file, optimized, (percent) => {
            meter.value = percent;
            progressNote.lastElementChild.textContent = 'Enviando ' + label + ' · ' + percent + '%';
          }, signal, chunkSize);
          if (signal.aborted) break;
          const index = replacementId ? photos.findIndex((photo) => photo.id === replacementId) : -1;
          if (index >= 0) {
            const old = photos[index];
            photos[index] = { ...old, id: result.id };
          } else {
            const alt = file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').slice(0, 180);
            photos.push(placeholder({ id: result.id, alt }));
          }
          drawRows();
          refreshPreview();
        } catch (failure) {
          if (!signal.aborted) failures.push(file.name + ' — ' + failure.message);
        }
      }
    } finally {
      if (!signal.aborted) {
        busy = '';
        add.value = '';
        progress.hidden = true;
        screenStatus(progressNote, '', null);
        error(failures.join('\n'));
        drawRows();
      }
    }
  }

  async function persist(action) {
    if (!saved || busy) return;
    if (action === 'discard' && !confirm('Descartar o rascunho e voltar às fotos publicadas?')) return;
    const publish = action === 'publish';
    const discard = action === 'discard';
    const finish = pendingButton(publish ? publishButton : discard ? discardButton : saveButton,
      publish ? 'Publicando…' : discard ? 'Descartando…' : 'Salvando…');
    busy = 'save';
    syncActions();
    error('');
    try {
      const updated = await api(route + (publish ? '/publicacao' : '/rascunho'), {
        method: discard ? 'DELETE' : 'PUT',
        data: discard ? { revision: saved.revision } : { revision: saved.revision, photos },
      });
      if (signal.aborted) return;
      saved = updated;
      photos = structuredClone(saved.draft ?? saved.published);
      refreshPreview();
      toast(publish ? 'Fotos do Hero publicadas.' : discard ? 'Alterações descartadas.' : 'Rascunho do Hero salvo.');
    } catch (failure) {
      if (!signal.aborted) error(failure.message);
    } finally {
      finish();
      if (!signal.aborted) {
        busy = '';
        drawRows();
      }
    }
  }

  list.oninput = (event) => {
    const field = event.target.dataset.field;
    if (!field) return;
    const row = event.target.closest('[data-hero-id]');
    const photo = photos.find((entry) => entry.id === row.dataset.heroId);
    if (field === 'active') photo.active = event.target.checked;
    else if (field === 'x' || field === 'y') {
      photo[field] = Number(event.target.value);
      photo.fit = 'cover';
      $('[data-field="fit"]', row).value = 'cover';
    } else photo[field] = event.target.value;
    photos.forEach((item) => syncRow(rowFor(item.id), item));
    edited();
  };
  list.onchange = (event) => {
    if (event.target.matches('[data-replacement]')) {
      const row = event.target.closest('[data-hero-id]');
      void uploadFiles(Array.from(event.target.files ?? []), row.dataset.heroId);
    }
  };
  list.onclick = (event) => {
    const button = event.target.closest('button');
    const row = button?.closest('[data-hero-id]');
    if (!row) return;
    const id = row.dataset.heroId;
    const index = photos.findIndex((photo) => photo.id === id);
    if (button.dataset.move) reorder(id, index + Number(button.dataset.move), button.dataset.move);
    if (button.hasAttribute('data-replace')) $('[data-replacement]', row).click();
    if (button.hasAttribute('data-remove') && !busy) {
      photos.splice(index, 1);
      drawRows();
      refreshPreview();
      (list.querySelector('[data-remove]') || add).focus();
    }
  };
  list.ondragstart = (event) => {
    const thumb = event.target.closest('.hero-thumb');
    if (!thumb || busy) return event.preventDefault();
    dragged = thumb.closest('[data-hero-id]').dataset.heroId;
    event.dataTransfer.setData('text/plain', dragged);
    event.dataTransfer.effectAllowed = 'move';
  };
  list.ondragover = (event) => {
    const row = event.target.closest('[data-hero-id]');
    if (!dragged || !row) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    $$('[data-hero-id]', list).forEach((item) => item.classList.toggle('hero-drop-target', item === row));
  };
  function resetDrag() {
    dragged = null;
    $('.hero-drop-target', list)?.classList.remove('hero-drop-target');
  }
  list.ondragend = resetDrag;
  list.ondrop = (event) => {
    const row = event.target.closest('[data-hero-id]');
    if (!dragged || !row) return;
    event.preventDefault();
    const id = dragged;
    resetDrag();
    reorder(id, photos.findIndex((photo) => photo.id === row.dataset.heroId));
  };

  add.onchange = () => void uploadFiles(Array.from(add.files ?? []));
  saveButton.onclick = () => void persist('save');
  publishButton.onclick = () => void persist('publish');
  discardButton.onclick = () => void persist('discard');
  $('[data-view-preview]', root).onclick = () => {
    const heading = $('.hero-preview h3', root);
    heading.focus({ preventScroll: true });
    heading.scrollIntoView({ block: 'center' });
  };
  $$('[data-device]', root).forEach((button) => {
    button.onclick = () => {
      device = button.dataset.device;
      $$('[data-device]', root).forEach((control) => control.setAttribute('aria-pressed', String(control === button)));
      frame.title = 'Prévia do Hero — ' + devices[device].label;
      fitFrame();
    };
  });
  frame.onload = fitFrame;
  const resize = new ResizeObserver(fitFrame);
  resize.observe(viewport);
  syncActions();
  void api(route, { signal }).then((data) => {
    if (signal.aborted) return;
    saved = data;
    chunkSize = data.chunkSize || 0;
    photos = structuredClone(saved.draft ?? saved.published);
    drawRows();
    refreshPreview();
  }).catch((failure) => {
    if (!signal.aborted) {
      error(failure.message);
      status.textContent = 'Fotos indisponíveis no momento.';
      previewStatus.textContent = '';
    }
  });

  return () => {
    lifecycle.abort();
    previewRequest?.abort();
    clearTimeout(previewTimer);
    resize.disconnect();
  };
}
