const route = '/api/admin/fotos-hero';

export async function createDisplayVariant(source, maxPixels = 1600, quality = .92, maxBytes = 800000) {
  const image = await createImageBitmap(source).catch(() => { throw new Error('Não foi possível preparar a versão de exibição.'); });
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) { image.close?.(); throw new Error('Este navegador não conseguiu preparar a foto.'); }
  try {
    for (const max of [maxPixels, Math.round(maxPixels * .82), Math.round(maxPixels * .65)]) {
      const scale = Math.min(1, max / Math.max(image.width, image.height));
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', quality));
      if (blob?.type === 'image/webp' && blob.size <= maxBytes) return blob;
    }
  } finally {
    image.close?.();
  }
  throw new Error('Não foi possível preparar uma versão leve desta foto.');
}

function sendHeroUpload(path, body, onProgress, signal, contentType) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new DOMException('Upload interrompido.', 'AbortError'));
    const request = new XMLHttpRequest();
    const abort = () => request.abort();
    const failure = (message) => reject(new Error(message));
    request.open('POST', route + path);
    if (contentType) request.setRequestHeader('Content-Type', contentType);
    request.responseType = 'json';
    request.timeout = 90000;
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round(event.loaded * 100 / event.total));
    };
    request.onload = () => {
      if (request.status === 201 && request.response) resolve(request.response);
      else failure(request.response?.message || 'O servidor recusou o envio.');
    };
    request.onerror = () => failure('O envio falhou. Confira a conexão e tente novamente.');
    request.ontimeout = () => failure('O envio demorou demais. Tente novamente.');
    request.onabort = () => reject(new DOMException('Upload interrompido.', 'AbortError'));
    request.onloadend = () => signal.removeEventListener('abort', abort);
    signal.addEventListener('abort', abort, { once: true });
    request.send(body);
  });
}

export async function sendValidatedImage(file, optimized, onProgress, signal, chunkSize) {
  const hero = await createDisplayVariant(optimized, 1600, .93, 800000);
  const body = new FormData();
  body.append('optimized', optimized, 'hero.webp');
  body.append('hero', hero, 'hero-display.webp');
  if (!chunkSize || file.size + optimized.size + hero.size <= 5000000) {
    body.append('original', file);
    return sendHeroUpload('/upload', body, onProgress, signal);
  }
  const upload = crypto.randomUUID();
  const total = file.size + optimized.size + hero.size;
  const progress = (sent, size) => (percent) => onProgress(Math.round((sent + size * percent / 100) / total * 100));
  for (let offset = 0, index = 0; offset < file.size; offset += chunkSize, index++) {
    const fragment = file.slice(offset, offset + chunkSize, file.type);
    const path = '/fragmento?upload=' + upload + '&parte=' + index;
    const { receipt } = await sendHeroUpload(path, fragment, progress(offset, fragment.size), signal, file.type);
    body.append('receipt', receipt);
  }
  return sendHeroUpload('/upload', body, progress(file.size, optimized.size + hero.size), signal);
}
