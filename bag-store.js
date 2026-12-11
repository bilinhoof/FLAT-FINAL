// FLAT3D — persistência da sacola no navegador (localStorage).
// Guarda apenas código do produto + quantidade, numa chave própria e
// versionada. Nome e telefone do cliente NUNCA entram aqui.
// Se o armazenamento estiver indisponível ou com dados inválidos, a
// sacola funciona em memória durante a visita, sem travar a vitrine.

export const BAG_KEY = "flat3d:sacola:v1";
const MAX_QTY = 999;

// Converte o JSON salvo em Map código -> quantidade, descartando
// qualquer entrada inválida. Dado corrompido vira sacola vazia.
export function parseBag(raw) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return new Map();
  }
  if (!Array.isArray(data)) return new Map();
  const bag = new Map();
  for (const entry of data) {
    if (!entry || typeof entry.code !== "string" || !entry.code) continue;
    const qty = Math.floor(Number(entry.qty));
    if (!Number.isFinite(qty) || qty < 1) continue;
    bag.set(entry.code, Math.min(MAX_QTY, (bag.get(entry.code) || 0) + qty));
  }
  return bag;
}

export function serializeBag(bag) {
  return JSON.stringify([...bag.entries()].map(([code, qty]) => ({ code, qty })));
}

function safeStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

// Restaura a sacola salva. Sem nada salvo (ou dado inválido), devolve
// sacola vazia e limpa a chave corrompida para a próxima visita.
export function loadBag(storage = safeStorage()) {
  if (!storage) return new Map();
  try {
    const raw = storage.getItem(BAG_KEY);
    if (raw == null) return new Map();
    const bag = parseBag(raw);
    if (bag.size === 0) storage.removeItem(BAG_KEY);
    return bag;
  } catch {
    return new Map();
  }
}

// Salva a sacola atual. Sacola vazia remove a chave, para continuar
// vazia depois de recarregar.
export function saveBag(bag, storage = safeStorage()) {
  if (!storage) return;
  try {
    if (bag.size === 0) storage.removeItem(BAG_KEY);
    else storage.setItem(BAG_KEY, serializeBag(bag));
  } catch {
    /* armazenamento indisponível: a sacola segue utilizável em memória */
  }
}
