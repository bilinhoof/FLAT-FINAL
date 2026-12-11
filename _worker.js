// FLAT3D — _worker.js (Advanced Mode do Cloudflare Pages)
//
// Por que este arquivo existe: o upload por arrastar-e-soltar no painel da
// Cloudflare NÃO compila a pasta `functions/` de Pages Functions (docs da
// Cloudflare, "Direct Upload" e "Known issues"). Já um `_worker.js` na raiz
// do site É suportado pelo upload do painel. Então TODA a API do site vive
// aqui: registro de pedidos, autenticação do painel, área administrativa,
// vitrine pública (faixa de avisos, hero, pop-ups, boas-vindas) e mídia.
//
// Arquitetura:
//   POST /api/orders        -> registra o pedido no Supabase (service-role)
//   POST /api/auth/*        -> login / primeiro acesso / sair / trocar senha
//   /api/admin/*            -> painel administrativo (exige sessão de admin)
//   GET  /api/site          -> configurações públicas da vitrine (+ hero)
//   GET  /api/catalogo      -> catálogo público (itens, categorias, coleções)
//   GET  /api/itens/:id     -> item público
//   GET  /api/faixa-avisos  -> HTML da faixa de avisos
//   GET  /api/popups        -> campanhas promocionais ativas
//   /api/boas-vindas        -> campanha de boas-vindas (cadastro/recuperação)
//   GET  /api/resumo/:token -> resumo público de um pedido
//   GET  /midia/:id         -> foto do bucket product-images (ou do catálogo)
//   GET  /admin             -> shell do painel (data-auth/data-setup dinâmicos)
//   qualquer outro caminho  -> arquivos estáticos via env.ASSETS
//
// Backend: Supabase REST (Postgres) com a service-role key de
// env.SUPABASE_SERVICE_ROLE_KEY. Autenticação de admin: Supabase Auth
// (GoTrue) + cookie de sessão próprio guardado em `public.admin_sessions`.
// NÃO coloque nenhuma chave neste arquivo: SUPABASE_URL,
// SUPABASE_ANON_KEY e SUPABASE_SERVICE_ROLE_KEY vêm do painel Cloudflare,
// e ADMIN_SETUP_KEY (primeiro acesso) também é variável do painel.
//
// Regras de marca: FLAT3D (nunca o nome antigo com Q), códigos de produto F3D-01..,
// cupons individuais de boas-vindas "F3D-XXXXXXXX", WhatsApp 5579999990966.

const DAY_MS = 86400000;
const SESSION_COOKIE = 'flat3d_session';
const WELCOME_COOKIE = 'flat3d_welcome';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 h, como no original
const WELCOME_COOKIE_DAYS = 400;

// ---------------------------------------------------------------------------
// Erros e respostas
// ---------------------------------------------------------------------------
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function invalid(message) {
  throw new HttpError(400, message);
}

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

function answer(body, status = 200, headers = {}) {
  return new Response(body, { status, headers: { 'cache-control': 'no-store', ...headers } });
}

function errJson(message, status = 400) {
  return json({ message }, status);
}

const secureHeaders = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: blob:; font-src 'self' https://fonts.gstatic.com; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

const brl = (cents) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100);

// ---------------------------------------------------------------------------
// Validação e normalização (port de server/model.js)
// ---------------------------------------------------------------------------
const has = (object, key) => Object.hasOwn(object, key);
const utf8 = new TextEncoder();
const idPattern = /^[a-z0-9-]{8,64}$/i;
const slugPattern = /^[a-z0-9-]{2,40}$/i;

function clean(value, max, label, required = false) {
  if (typeof value !== 'string') value = '';
  const result = value.trim().replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
  if (required && !result) invalid(`Preencha “${label}”.`);
  if (result.length > max) invalid(`“${label}” deve ter até ${max} caracteres.`);
  return result;
}

function integer(value, min, max, label) {
  if (!Number.isSafeInteger(value) || value < min || value > max) invalid(`Informe um número entre ${min} e ${max} em “${label}”.`);
  return value;
}

function listOf(input, limit, label) {
  if (!Array.isArray(input) || input.length > limit) invalid(`Confira “${label}” (até ${limit} entradas).`);
  return input;
}

function id(value) {
  if (typeof value !== 'string' || !idPattern.test(value)) invalid('Referência inválida.');
  return value;
}

const shade = (value) => {
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) invalid('Informe uma cor hexadecimal válida.');
  return value;
};

function ratio(a, b) {
  function luminance(color) {
    const channels = color.match(/[0-9a-f]{2}/gi).map((hex) => parseInt(hex, 16) / 255)
      .map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  }
  const levels = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (levels[0] + 0.05) / (levels[1] + 0.05);
}

const recifeClock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Recife', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});

function recifeInstant(value, required = false) {
  if ((value === '' || value == null) && !required) return null;
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) invalid('Confira a data e a hora de Recife.');
  const target = Date.parse(value + ':00Z');
  if (!Number.isFinite(target) || new Date(target).toISOString().slice(0, 16) !== value) invalid('Confira a data e a hora de Recife.');
  let time = target;
  for (let attempt = 0; attempt < 3; attempt++) {
    const displayed = recifeClock.format(time).replace(' ', 'T');
    if (displayed === value) return time;
    time += target - Date.parse(displayed + ':00Z');
  }
  invalid('Esse horário não está disponível no fuso de Recife.');
}

function photo(value, requireAlt = true) {
  if (!value || typeof value !== 'object') invalid('Confira as imagens selecionadas.');
  if (typeof value.id !== 'string' || !/^[a-f0-9]{40}$/.test(value.id)) invalid('Referência de imagem inválida.');
  return { id: value.id, alt: clean(value.alt, 180, 'texto alternativo da imagem', requireAlt) };
}

function normalizeHeroPhotos(input, publishing = false) {
  const photos = listOf(input, 10, 'fotos do Hero').map((entry) => {
    if (!entry || typeof entry.active !== 'boolean' || !['auto', 'cover', 'contain'].includes(entry.fit)) {
      invalid('Confira a ativação e o enquadramento das fotos do Hero.');
    }
    return {
      ...photo(entry, publishing && entry.active), active: entry.active, fit: entry.fit,
      x: integer(entry.x, 0, 100, 'ponto focal horizontal'),
      y: integer(entry.y, 0, 100, 'ponto focal vertical'),
    };
  });
  if (new Set(photos.map(({ id }) => id)).size !== photos.length) invalid('Use cada imagem apenas uma vez no Hero.');
  return photos;
}

function slugify(text) {
  return String(text || '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function token(size = 32) {
  return Array.from(crypto.getRandomValues(new Uint8Array(size)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

const hex = (buffer) => Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('');
async function digest(value) {
  return hex(await crypto.subtle.digest('SHA-256', utf8.encode(value)));
}

function sameSecret(a, b) {
  let different = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) different |= a.charCodeAt(i) ^ (b.charCodeAt(i) || 0);
  return different === 0;
}

function emailAddress(value) {
  const email = clean(value, 180, 'e-mail', true).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) invalid('Informe um e-mail válido.');
  return email;
}

function newPassword(value) {
  if (typeof value !== 'string' || value.length < 12 || value.length > 160) invalid('Use uma senha com 12 a 160 caracteres.');
  return value;
}

function webpSize(bytes) {
  if (bytes.length < 30 || bytes.length > 2000000) invalid('Envie uma imagem WebP de até 2 MB.');
  const type = (offset) => String.fromCharCode(...bytes.slice(offset, offset + 4));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (type(0) !== 'RIFF' || type(8) !== 'WEBP' || view.getUint32(4, true) + 8 !== bytes.length) invalid('O arquivo recebido não é um WebP válido.');
  let offset = 12;
  let images = 0;
  while (offset + 8 <= bytes.length) {
    const chunk = type(offset);
    const size = view.getUint32(offset + 4, true);
    if ((chunk === 'VP8 ' && size >= 10) || (chunk === 'VP8L' && size >= 5)) images++;
    if (chunk === 'ANIM' || chunk === 'ANMF') invalid('Use imagens estáticas.');
    offset += 8 + size + size % 2;
  }
  if (offset !== bytes.length || images !== 1) invalid('O arquivo recebido não é um WebP válido.');
  let width;
  let height;
  const format = type(12);
  if (format === 'VP8 ' && bytes[23] === 157 && bytes[24] === 1 && bytes[25] === 42) {
    width = view.getUint16(26, true) & 0x3fff;
    height = view.getUint16(28, true) & 0x3fff;
  } else if (format === 'VP8L' && bytes[20] === 47) {
    const bits = view.getUint32(21, true);
    width = (bits & 0x3fff) + 1;
    height = ((bits >> 14) & 0x3fff) + 1;
  } else if (format === 'VP8X' && !(bytes[20] & 2)) {
    width = (view.getUint32(24, true) & 0xffffff) + 1;
    height = (view.getUint32(26, true) >>> 8) + 1;
  }
  if (!width || !height || width > 1800 || height > 1800) invalid('Use imagens estáticas com até 1.800 pixels por lado.');
  return { width, height };
}

const STAGES = {
  registered: 'Registrada no site',
  handling: 'Em atendimento',
  confirmed: 'Confirmada',
  awaiting_approval: 'Aguardando aprovação',
  production: 'Em produção',
  ready: 'Pronta para entrega',
  completed: 'Concluída',
  cancelled: 'Cancelada',
};

const AVAILABILITY = { available: 'Disponível', made_to_order: 'Sob encomenda', unavailable: 'Indisponível' };

function orderDate(value, label = 'data desejada') {
  if (value == null || value === '') return '';
  const time = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(value + 'T00:00:00Z') : NaN;
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value) invalid('Confira a data em “' + label + '”.');
  return value;
}

function orderForm(input) {
  const name = clean(input.name, 100, 'nome', true);
  const date = orderDate(clean(input.date, 10, 'data desejada'));
  return { name, date, notes: clean(input.notes, 700, 'observações') };
}

// ---------------------------------------------------------------------------
// Supabase REST (service-role)
// ---------------------------------------------------------------------------
function sbBase(env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new HttpError(503, 'O banco de dados não está configurado (falta SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY na Cloudflare).');
  }
  return env.SUPABASE_URL.replace(/\/$/, '');
}

function sbHeaders(env, extra = {}) {
  return {
    apikey: env.SUPABASE_SERVICE_ROLE_KEY,
    authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    'content-type': 'application/json',
    ...extra,
  };
}

// GET em uma tabela. `query` é a string de query já codificada (sem '?').
async function sbSelect(env, table, query = '') {
  const res = await fetch(`${sbBase(env)}/rest/v1/${table}${query ? '?' + query : ''}`, { headers: sbHeaders(env) });
  if (!res.ok) throw new HttpError(502, `Falha ao ler ${table} (${res.status}).`);
  return res.json();
}

async function sbSelectOne(env, table, query = '') {
  const rows = await sbSelect(env, table, query);
  return rows[0] ?? null;
}

// INSERT; devolve as linhas criadas (array). `onConflict` para upsert.
async function sbInsert(env, table, body, { onConflict = null, returning = true } = {}) {
  const prefer = returning ? 'return=representation' : 'return=minimal';
  const url = `${sbBase(env)}/rest/v1/${table}${onConflict ? '?on_conflict=' + encodeURIComponent(onConflict) : ''}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: sbHeaders(env, { prefer: onConflict ? prefer + ',resolution=merge-duplicates' : prefer }),
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const detail = await res.text();
    console.error(`Supabase insert ${table} falhou`, res.status, detail.slice(0, 500));
    throw new HttpError(502, `Falha ao gravar em ${table} (${res.status}).`);
  }
  return returning ? res.json() : [];
}

// UPDATE com filtro (ex.: 'id=eq.xxx'); devolve as linhas alteradas.
async function sbUpdate(env, table, filter, patch) {
  const res = await fetch(`${sbBase(env)}/rest/v1/${table}?${filter}`, {
    method: 'PATCH',
    headers: sbHeaders(env, { prefer: 'return=representation' }),
    body: JSON.stringify(patch),
  });
  if (!res.ok) {
    const detail = await res.text();
    console.error(`Supabase update ${table} falhou`, res.status, detail.slice(0, 500));
    throw new HttpError(502, `Falha ao atualizar ${table} (${res.status}).`);
  }
  return res.json();
}

// DELETE com filtro; devolve as linhas removidas.
async function sbDelete(env, table, filter) {
  const res = await fetch(`${sbBase(env)}/rest/v1/${table}?${filter}`, {
    method: 'DELETE',
    headers: sbHeaders(env, { prefer: 'return=representation' }),
  });
  if (!res.ok) throw new HttpError(502, `Falha ao remover de ${table} (${res.status}).`);
  return res.json();
}

function enc(value) {
  return encodeURIComponent(value);
}

// Converte timestamptz ISO (ou null) em epoch ms (ou null).
function ms(value) {
  if (value == null) return null;
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : null;
}

function iso(time) {
  return new Date(time).toISOString();
}

// ---------------------------------------------------------------------------
// Storage (bucket product-images)
// ---------------------------------------------------------------------------
async function storagePut(env, objectName, bytes, contentType) {
  const res = await fetch(`${sbBase(env)}/storage/v1/object/product-images/${enc(objectName)}`, {
    method: 'POST',
    headers: { ...sbHeaders(env), 'content-type': contentType, 'x-upsert': 'true' },
    body: bytes,
  });
  if (!res.ok) {
    const detail = await res.text();
    console.error('Storage upload falhou', res.status, detail.slice(0, 300));
    throw new HttpError(502, 'Não foi possível enviar a foto ao armazenamento.');
  }
}

async function storageGet(env, objectName) {
  const res = await fetch(`${sbBase(env)}/storage/v1/object/product-images/${enc(objectName)}`, {
    headers: sbHeaders(env),
  });
  if (!res.ok) return null;
  return { body: await res.arrayBuffer(), contentType: res.headers.get('content-type') || 'image/webp' };
}

async function storageHead(env, objectName) {
  const res = await fetch(`${sbBase(env)}/storage/v1/object/product-images/${enc(objectName)}`, {
    method: 'HEAD',
    headers: sbHeaders(env),
  });
  return res.ok;
}

// ---------------------------------------------------------------------------
// Supabase Auth (GoTrue) — login por senha e criação de usuário admin
// ---------------------------------------------------------------------------
async function authPasswordLogin(env, email, password) {
  const res = await fetch(`${sbBase(env)}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: env.SUPABASE_ANON_KEY || env.SUPABASE_SERVICE_ROLE_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) return null;
  return res.json();
}

async function authAdminCreateUser(env, email, password) {
  const res = await fetch(`${sbBase(env)}/auth/v1/admin/users`, {
    method: 'POST',
    headers: sbHeaders(env),
    body: JSON.stringify({ email, password, email_confirm: true }),
  });
  if (!res.ok) {
    const detail = await res.text();
    console.error('Auth Admin create falhou', res.status, detail.slice(0, 300));
    throw new HttpError(502, 'Não foi possível criar o usuário administrador.');
  }
  return res.json();
}

async function authAdminUpdateUser(env, userId, patch) {
  const res = await fetch(`${sbBase(env)}/auth/v1/admin/users/${enc(userId)}`, {
    method: 'PUT',
    headers: sbHeaders(env),
    body: JSON.stringify(patch),
  });
  if (!res.ok) {
    const detail = await res.text();
    console.error('Auth Admin update falhou', res.status, detail.slice(0, 300));
    throw new HttpError(502, 'Não foi possível atualizar o usuário administrador.');
  }
  return res.json();
}

// ---------------------------------------------------------------------------
// Configurações da vitrine (settings.id = 1, data jsonb)
// ---------------------------------------------------------------------------
const FLAT3D_DEFAULTS = {
  brand: 'FLAT3D',
  headline: 'Impressão 3D para dar vida às',
  headlineAccent: 'suas ideias!',
  headlineEnding: '',
  intro: 'Peças decorativas, presentes e personalizados impressos em 3D, feitos sob encomenda. Monte sua sacola e confirme valores, disponibilidade e prazo pelo WhatsApp.',
  announcement: '',
  catalogTitle: 'Catálogo',
  catalogIntro: 'Explore as peças, monte sua sacola e confirme o pedido no WhatsApp.',
  aboutTitle: 'Sobre a vitrine e os envios',
  about: 'Conheça a vitrine FLAT3D, explore as categorias e entre em contato para personalizar suas peças e consultar prazos de produção.\n\nO frete é combinado no atendimento. Valores, disponibilidade e prazo são confirmados pelo WhatsApp.',
  reviewTitle: 'Vamos dar forma à sua ideia?',
  whatsapp: '5579999990966',
  instagram: 'flat3dof',
  primary: '#4d19ae',
  accent: '#f05226',
  ink: '#1a0b3d',
  font: 'rounded',
  slogan: 'Impressão 3D para dar vida às suas ideias!',
  hours: '',
  delivery: '',
  seoTitle: 'FLAT3D — Impressão 3D para dar vida às suas ideias!',
  seoDescription: 'Vitrine FLAT3D: peças impressas em 3D, feitas sob encomenda. Monte sua sacola e confirme valores, disponibilidade e prazo pelo WhatsApp.',
  logo: null,
  favicon: null,
  hero: null,
  heroGallery: [],
  faq: [],
};

async function readSettings(env) {
  const row = await sbSelectOne(env, 'settings', 'select=data&id=eq.1');
  return { ...FLAT3D_DEFAULTS, ...(row?.data || {}) };
}

function heroState(row, settings) {
  const legacy = [settings.hero, ...settings.heroGallery].filter(Boolean)
    .map((image) => ({ ...image, active: true, fit: 'auto', x: 50, y: 50 }));
  return {
    published: row?.published == null ? legacy : row.published,
    draft: row?.draft == null ? null : row.draft,
    revision: row?.revision ?? 0,
  };
}

async function readHeroPhotos(env, settings) {
  const row = await sbSelectOne(env, 'hero_photos', 'select=published,draft,revision&id=eq.1');
  return heroState(row, settings);
}

function withHeroPhotos(settings, photos) {
  const active = photos.filter((photo) => photo.active);
  return { ...settings, hero: active[0] ?? null, heroGallery: active.slice(1) };
}

async function readPublicSettings(env) {
  const settings = await readSettings(env);
  return withHeroPhotos(settings, (await readHeroPhotos(env, settings)).published);
}

async function bumpCatalogRevision(env) {
  const row = await sbSelectOne(env, 'catalog_revision', 'select=revision&id=eq.1');
  const next = (row?.revision ?? 0) + 1;
  await sbInsert(env, 'catalog_revision', { id: 1, revision: next }, { onConflict: 'id', returning: false });
}

async function saveSettings(env, settings) {
  await sbInsert(env, 'settings', { id: 1, data: settings }, { onConflict: 'id', returning: false });
  await bumpCatalogRevision(env);
}

function normalizeSettings(input) {
  const fields = {
    brand: 60, headline: 85, headlineAccent: 65, headlineEnding: 85, intro: 360, announcement: 145,
    about: 1800, slogan: 120, hours: 220, delivery: 700, seoTitle: 120, seoDescription: 280,
  };
  const result = {};
  for (const [key, limit] of Object.entries(fields)) {
    result[key] = clean(input[key], limit, { brand: 'nome da marca', headline: 'texto da abertura' }[key] || 'texto do site', ['brand', 'headline'].includes(key));
  }
  result.catalogTitle = clean(input.catalogTitle ?? FLAT3D_DEFAULTS.catalogTitle, 100, 'título do catálogo', true);
  result.headlineEnding = clean(input.headlineEnding ?? FLAT3D_DEFAULTS.headlineEnding, 85, 'complemento da abertura');
  result.catalogIntro = clean(input.catalogIntro ?? FLAT3D_DEFAULTS.catalogIntro, 360, 'texto do catálogo');
  result.aboutTitle = clean(input.aboutTitle ?? FLAT3D_DEFAULTS.aboutTitle, 100, 'título da apresentação');
  result.reviewTitle = clean(input.reviewTitle ?? FLAT3D_DEFAULTS.reviewTitle, 100, 'frase da revisão');
  result.whatsapp = clean(input.whatsapp, 30, 'WhatsApp').replace(/\D/g, '');
  if (result.whatsapp && !/^[1-9]\d{9,14}$/.test(result.whatsapp)) invalid('Informe o WhatsApp com DDI, DDD e número.');
  result.instagram = clean(input.instagram, 35, 'Instagram').replace(/^@/, '');
  if (result.instagram && !/^[\w.]{1,30}$/.test(result.instagram)) invalid('Informe o usuário do Instagram, sem o endereço completo.');
  for (const key of ['primary', 'accent', 'ink']) result[key] = shade(input[key]);
  if (ratio(result.primary, '#ffffff') < 4.5 || ratio(result.ink, '#ffffff') < 7 || ratio(result.ink, result.accent) < 4.5) {
    invalid('Ajuste as cores para garantir contraste entre o texto, os botões e o destaque.');
  }
  result.font = ['rounded', 'system', 'serif'].includes(input.font) ? input.font : 'rounded';
  for (const key of ['logo', 'favicon', 'hero']) result[key] = input[key] ? photo(input[key]) : null;
  const extraPhotos = listOf(input.heroGallery ?? [], result.hero ? 9 : 10, 'fotos da abertura').map(photo);
  const heroPhotos = [result.hero, ...extraPhotos].filter(Boolean);
  if (new Set(heroPhotos.map(({ id }) => id)).size !== heroPhotos.length) {
    invalid('Cada imagem pode aparecer uma vez na abertura.');
  }
  result.hero = heroPhotos[0] ?? null;
  result.heroGallery = heroPhotos.slice(1);
  result.faq = listOf(input.faq || [], 20, 'perguntas frequentes').map((row) => ({
    question: clean(row?.question, 150, 'pergunta', true),
    answer: clean(row?.answer, 700, 'resposta', true),
  }));
  return result;
}

// ---------------------------------------------------------------------------
// Corpo da requisição, cookies e CSRF
// ---------------------------------------------------------------------------
async function readBody(request, limit) {
  const reader = request.body?.getReader();
  if (!reader) invalid('Nenhum dado recebido.');
  const contentLength = Number(request.headers.get('Content-Length'));
  if (contentLength > limit) throw new HttpError(413, 'O arquivo ou formulário ultrapassa o tamanho permitido.');
  const chunks = [];
  let length = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > limit) {
      void reader.cancel().catch(() => {});
      throw new HttpError(413, 'O arquivo ou formulário ultrapassa o tamanho permitido.');
    }
    chunks.push(value);
  }
  const result = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

async function payload(request) {
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) {
    throw new HttpError(415, 'Formato do formulário inválido.');
  }
  const bytes = await readBody(request, 180000);
  let value;
  try {
    value = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    invalid('O formulário contém dados inválidos.');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('Confira os dados do formulário.');
  return value;
}

function parseCookies(request) {
  const out = {};
  for (const part of (request.headers.get('cookie') || '').split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name) out[name] = rest.join('=');
  }
  return out;
}

function appOrigin(request, env) {
  return env.PUBLIC_BASE_URL ? new URL(env.PUBLIC_BASE_URL).origin : new URL(request.url).origin;
}

function applyCsrf(request, env) {
  if (['GET', 'HEAD'].includes(request.method)) return;
  const origin = request.headers.get('origin');
  if ((origin && origin !== appOrigin(request, env) && origin !== new URL(request.url).origin)
      || request.headers.get('sec-fetch-site') === 'cross-site') {
    throw new HttpError(403, 'Abra esta página diretamente para continuar.');
  }
}

function remoteIp(request) {
  return request.headers.get('CF-Connecting-IP') || request.headers.get('X-Local-Client') || 'local';
}

// ---------------------------------------------------------------------------
// Rate limit (tabela auth_attempts)
// ---------------------------------------------------------------------------
async function limitAttempt(env, key, threshold, durationMs = 15 * 60000) {
  const now = Date.now();
  const row = await sbSelectOne(env, 'auth_attempts', `select=key,attempts,expires_at&key=eq.${enc(key)}`);
  const expiresAt = ms(row?.expires_at);
  if (!row || (expiresAt !== null && expiresAt <= now)) {
    await sbInsert(env, 'auth_attempts', { key, attempts: 1, expires_at: iso(now + durationMs) }, { onConflict: 'key', returning: false });
    return;
  }
  const attempts = (row.attempts || 0) + 1;
  await sbUpdate(env, 'auth_attempts', `key=eq.${enc(key)}`, { attempts });
  if (attempts > threshold) throw new HttpError(429, 'Muitas tentativas. Aguarde alguns minutos e tente de novo.');
}

async function clearAttempts(env, key) {
  await sbDelete(env, 'auth_attempts', `key=eq.${enc(key)}`);
}

// ---------------------------------------------------------------------------
// Sessão de admin (cookie próprio + tabela admin_sessions + Supabase Auth)
// ---------------------------------------------------------------------------
function sessionCookie(request, env, secret = '') {
  const prefix = SESSION_COOKIE + '=' + secret + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + (secret ? 43200 : 0);
  return appOrigin(request, env).startsWith('https:') ? prefix + '; Secure' : prefix;
}

async function getSession(env, request) {
  const secret = parseCookies(request)[SESSION_COOKIE];
  if (!secret || !/^[a-f0-9]{64}$/.test(secret)) return null;
  const hash = await digest(secret);
  const row = await sbSelectOne(env, 'admin_sessions', `select=hash,admin_id,expires_at&hash=eq.${hash}`);
  if (!row || ms(row.expires_at) === null || ms(row.expires_at) <= Date.now()) return null;
  const admin = await sbSelectOne(env, 'admins', `select=id,email&id=eq.${row.admin_id}`);
  if (!admin) return null;
  return { id: admin.id, email: admin.email, hash };
}

async function requireAdmin(env, request) {
  const admin = await getSession(env, request);
  if (!admin) throw new HttpError(401, 'Sua sessão expirou. Entre novamente.');
  return admin;
}

async function startAdminSession(request, env, adminId) {
  const secret = token();
  // Apaga sessões expiradas e cria a nova.
  await sbDelete(env, 'admin_sessions', `expires_at=lt.${iso(Date.now())}`);
  await sbInsert(env, 'admin_sessions', { hash: await digest(secret), admin_id: adminId, expires_at: iso(Date.now() + SESSION_TTL_MS) });
  return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(request, env, secret) });
}

async function firstAdmin(env) {
  const rows = await sbSelect(env, 'admins', 'select=id&limit=1');
  return rows.length === 0;
}

// ---------------------------------------------------------------------------
// Autenticação: /api/auth/*
// ---------------------------------------------------------------------------
async function authRoute(request, env, route) {
  if (route === 'login' || route === 'configurar') {
    const data = await payload(request);
    if (route === 'login') {
      const email = emailAddress(data.email);
      const password = clean(data.password, 160, 'senha', true);
      await limitAttempt(env, 'login-ip:' + remoteIp(request), 35);
      const key = 'login-email:' + await digest(email);
      await limitAttempt(env, key, 9);
      const login = await authPasswordLogin(env, email, password);
      if (!login?.user?.id) throw new HttpError(401, 'E-mail ou senha inválidos.');
      const admin = await sbSelectOne(env, 'admins', `select=id,email&id=eq.${login.user.id}`);
      if (!admin) throw new HttpError(401, 'E-mail ou senha inválidos.');
      await clearAttempts(env, key);
      return startAdminSession(request, env, admin.id);
    }
    // configurar — primeiro acesso, uso único
    if (typeof env.ADMIN_SETUP_KEY !== 'string' || env.ADMIN_SETUP_KEY.length < 32 || !await firstAdmin(env)) {
      throw new HttpError(404, 'Configuração inicial indisponível.');
    }
    await limitAttempt(env, 'configurar:' + remoteIp(request), 8);
    const provided = clean(data.key, 256, 'chave de configuração', true);
    if (!sameSecret(await digest(provided), await digest(env.ADMIN_SETUP_KEY))) throw new HttpError(403, 'Chave de configuração inválida.');
    const email = emailAddress(data.email);
    const password = newPassword(data.password);
    const created = await authAdminCreateUser(env, email, password);
    const adminId = created?.id || created?.user?.id;
    if (!adminId) throw new HttpError(502, 'Não foi possível criar o usuário administrador.');
    const inserted = await sbInsert(env, 'admins', { id: adminId, email });
    if (!inserted.length) throw new HttpError(409, 'O primeiro acesso já foi configurado.');
    return startAdminSession(request, env, adminId);
  }
  const admin = await getSession(env, request);
  if (!admin) throw new HttpError(401, 'Sua sessão expirou. Entre novamente.');
  if (route === 'sair') {
    await sbDelete(env, 'admin_sessions', `hash=eq.${admin.hash}`);
    return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(request, env) });
  }
  // senha — troca de senha
  const data = await payload(request);
  await limitAttempt(env, 'senha:' + admin.id, 10);
  const current = typeof data.current === 'string' && data.current.length <= 160 ? data.current : '';
  const check = await authPasswordLogin(env, admin.email, current);
  if (!check?.user?.id) throw new HttpError(400, 'A senha atual está incorreta.');
  const updated = newPassword(data.password);
  await authAdminUpdateUser(env, admin.id, { password: updated });
  await sbDelete(env, 'admin_sessions', `admin_id=eq.${admin.id}`);
  return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(request, env) });
}

// ---------------------------------------------------------------------------
// Fotos: validação e armazenamento no bucket product-images
// ---------------------------------------------------------------------------
async function assertPhotos(env, photos) {
  const confirmed = await Promise.all((photos || []).filter((image) => image)
    .map((image) => storageHead(env, image.id)));
  if (confirmed.some((ok) => !ok)) invalid('Uma das imagens não está disponível. Envie o arquivo novamente.');
}

async function storeWebp(env, bytes) {
  const size = webpSize(bytes);
  const id = token(20);
  await storagePut(env, id, bytes, 'image/webp');
  return { id, ...size };
}

// Upload de foto de item: corpo image/webp cru ou multipart (optimized + card).
async function uploadItemPhoto(request, env) {
  const contentType = request.headers.get('Content-Type') || '';
  if (contentType === 'image/webp') {
    const bytes = new Uint8Array(await (await readBody(request, 2000000)).buffer);
    return json(await storeWebp(env, bytes), 201);
  }
  if (!/^multipart\/form-data;/i.test(contentType)) throw new HttpError(415, 'Envie a foto em WebP.');
  const bytes = await readBody(request, 2600000);
  const fields = await new Response(bytes, { headers: { 'Content-Type': contentType } }).formData()
    .catch(() => invalid('Não foi possível ler os arquivos enviados.'));
  const optimized = fields.get('optimized');
  const card = fields.get('card');
  if (!(optimized instanceof File) || optimized.type !== 'image/webp' || optimized.size > 2000000) invalid('Envie a foto otimizada em WebP.');
  if (card && (!(card instanceof File) || card.type !== 'image/webp' || card.size > 450000)) {
    throw new HttpError(413, 'A miniatura excede o limite de 450 KB.');
  }
  const saved = await storeWebp(env, new Uint8Array(await optimized.arrayBuffer()));
  if (card) await storagePut(env, saved.id + '-card', new Uint8Array(await card.arrayBuffer()), 'image/webp');
  return json(saved, 201);
}

// Upload de foto do Hero / pop-ups: multipart (optimized + hero + original).
// Upload por fragmentos NÃO está implementado: o GET de fotos-hero devolve
// chunkSize 0 e o frontend envia tudo de uma vez (até 18 MB).
async function uploadHeroPhoto(request, env) {
  const contentType = request.headers.get('Content-Type') || '';
  if (!/^multipart\/form-data;/i.test(contentType)) throw new HttpError(415, 'Envie uma foto em JPG, PNG ou WebP.');
  const bytes = await readBody(request, 18000000);
  const fields = await new Response(bytes, { headers: { 'Content-Type': contentType } }).formData()
    .catch(() => invalid('Não foi possível ler os arquivos enviados.'));
  const original = fields.get('original');
  const optimized = fields.get('optimized');
  if (!(optimized instanceof File) || optimized.type !== 'image/webp') invalid('Envie a foto e sua versão otimizada.');
  if (optimized.size > 2000000) throw new HttpError(413, 'A foto otimizada excede o limite de 2 MB.');
  let source;
  if (original instanceof File) {
    if (original.size > 15000000) throw new HttpError(413, 'A foto excede o limite de 15 MB.');
    source = { size: original.size, type: original.type, header: new Uint8Array(await original.slice(0, 32).arrayBuffer()) };
  } else {
    invalid('Envie o arquivo original e a versão otimizada.');
  }
  validateHeroOriginal(source);
  const hero = fields.get('hero');
  if (hero && (!(hero instanceof File) || hero.type !== 'image/webp' || hero.size > 800000)) {
    throw new HttpError(413, 'A versão para exibição excede o limite de 800 KB.');
  }
  const saved = await storeWebp(env, new Uint8Array(await optimized.arrayBuffer()));
  if (hero) await storagePut(env, saved.id + '-hero', new Uint8Array(await hero.arrayBuffer()), 'image/webp');
  return json(saved, 201);
}

function validateHeroOriginal({ size, type, header }) {
  const png = [137, 80, 78, 71, 13, 10, 26, 10];
  const valid = type === 'image/jpeg' && size > 12 && header[0] === 255 && header[1] === 216 && header[2] === 255
    || type === 'image/png' && size > 32 && png.every((byte, index) => header[index] === byte)
      && String.fromCharCode(...header.slice(12, 16)) === 'IHDR'
    || type === 'image/webp' && header.length >= 20 && String.fromCharCode(...header.slice(0, 4)) === 'RIFF'
      && String.fromCharCode(...header.slice(8, 12)) === 'WEBP'
      && new DataView(header.buffer, header.byteOffset, header.byteLength).getUint32(4, true) + 8 === size;
  if (!valid) throw new HttpError(415, 'O arquivo original não é um JPG, PNG ou WebP válido.');
}

// ---------------------------------------------------------------------------
// Itens, categorias e coleções (leitura pública e admin)
// ---------------------------------------------------------------------------
function itemFromRow(row, admin = false) {
  const data = row.data || {};
  const item = {
    ...data, id: row.id, code: row.code, categoryId: row.category_id,
    category: row.category || '', state: row.state, sort: row.sort, demo: !!row.demo, updatedAt: ms(row.updated_at),
  };
  return admin
    ? { ...item, source: row.source || 'admin', sourceRef: row.source_ref || '', originSlug: row.origin_slug || '', needsReview: !!row.needs_review }
    : item;
}

function categoryFromRow(row) {
  return { id: row.id, slug: row.slug, name: row.name, sort: row.sort, hidden: !!row.hidden, show_empty: !!row.show_empty, demo: !!row.demo };
}

async function signedItem(item) {
  return { ...item, signature: await digest(JSON.stringify(item)) };
}

async function loadCategories(env, { visibleOnly = false } = {}) {
  const rows = await sbSelect(env, 'categories', 'select=id,slug,name,sort,hidden,show_empty,demo' + (visibleOnly ? '&hidden=eq.false' : '') + '&order=sort.asc,name.asc');
  return rows.map(categoryFromRow);
}

async function loadItems(env, { publishedOnly = false } = {}) {
  const rows = await sbSelect(env, 'items', 'select=id,code,category_id,state,sort,demo,data,updated_at,source,source_ref,origin_slug,needs_review' + (publishedOnly ? '&state=eq.published' : '') + '&order=sort.asc&limit=1000');
  const categories = await loadCategories(env);
  const catName = new Map(categories.map((c) => [c.id, c.name]));
  const catHidden = new Map(categories.map((c) => [c.id, c.hidden]));
  return rows.map((row) => {
    const item = itemFromRow({ ...row, category: catName.get(row.category_id) || '' });
    item._categoryHidden = catHidden.get(row.category_id) || false;
    return item;
  });
}

async function publicCatalog(env) {
  const [categories, items] = await Promise.all([loadCategories(env, { visibleOnly: true }), loadItems(env, { publishedOnly: true })]);
  const visible = items.filter((item) => !item._categoryHidden);
  const signed = await Promise.all(visible.map(async (item) => {
    const { _categoryHidden, ...rest } = item;
    return signedItem(rest);
  }));
  signed.sort((a, b) => a.sort - b.sort || String(a.name).localeCompare(String(b.name), 'pt-BR') || String(a.id).localeCompare(String(b.id)));
  const populated = new Set(signed.map((item) => item.categoryId));
  return { items: signed, categories: categories.filter((row) => populated.has(row.id) || row.show_empty) };
}

async function publicItem(env, itemId) {
  const items = await loadItems(env, { publishedOnly: true });
  const found = items.find((item) => item.id === itemId && !item._categoryHidden);
  if (!found) return null;
  const { _categoryHidden, ...rest } = found;
  return signedItem(rest);
}

async function adminData(env) {
  const [categories, items, orders] = await Promise.all([
    loadCategories(env),
    loadItems(env),
    sbSelect(env, 'orders', 'select=id'),
  ]);
  return {
    categories,
    items: items.map((item) => {
      const { _categoryHidden, ...rest } = item;
      return rest;
    }),
    orderCount: orders.length,
  };
}

// Normalização de item (port de normalizeItem em model.js)
function normalizeItem(input) {
  if (!['product', 'service'].includes(input.kind)) invalid('Selecione produto ou serviço.');
  if (!['fixed', 'from', 'quote'].includes(input.priceMode)) invalid('Selecione a modalidade de preço.');
  if (!['draft', 'published', 'archived'].includes(input.state)) invalid('Selecione o estado do cadastro.');
  if (!has(AVAILABILITY, input.availability)) invalid('Selecione a disponibilidade.');
  const photos = listOf(input.photos || [], 10, 'galeria').map(photo);
  if (new Set(photos.map((image) => image.id)).size !== photos.length) invalid('Cada imagem pode aparecer uma vez na galeria.');
  const used = new Set();
  const fieldKey = (key, reserved) => {
    if (typeof key !== 'string' || !slugPattern.test(key) || reserved.has(key)) invalid('Confira os identificadores de personalização.');
    reserved.add(key);
    return key;
  };
  const fields = listOf(input.fields || [], 12, 'personalizações').map((field) => {
    if (!field || !['text', 'select'].includes(field.type)) invalid('Confira o tipo da personalização.');
    const optionKeys = new Set();
    const options = field.type === 'select' ? listOf(field.options, 18, 'opções').map((option) => ({
      id: fieldKey(option?.id, optionKeys),
      label: clean(option?.label, 75, 'opção', true),
      extra: integer(option?.extra ?? 0, 0, 1000000, 'acréscimo por unidade'),
    })) : [];
    if (field.type === 'select' && !options.length) invalid('Inclua ao menos uma opção em cada lista.');
    return {
      id: fieldKey(field.id, used),
      label: clean(field.label, 65, 'nome da personalização', true),
      type: field.type,
      required: field.required === true,
      share: field.type === 'select' && field.share === true,
      options,
    };
  });
  return {
    kind: input.kind,
    categoryId: input.categoryId ? id(input.categoryId) : null,
    state: input.state,
    sort: integer(input.sort, -10000, 10000, 'ordem'),
    name: clean(input.name, 100, 'nome', true),
    short: clean(input.short, 220, 'descrição curta', input.state === 'published'),
    description: clean(input.description, 3600, 'descrição completa'),
    priceMode: input.priceMode,
    cents: input.priceMode === 'quote' ? null : integer(input.cents, 0, 10000000, 'preço em centavos'),
    unit: clean(input.unit, 40, 'unidade de cobrança', true),
    minimum: integer(input.minimum, 1, 10000, 'quantidade mínima'),
    increment: integer(input.increment, 1, 10000, 'incremento'),
    turnaround: clean(input.turnaround, 145, 'prazo estimado'),
    availability: input.availability,
    featured: input.featured === true,
    fields,
    photos,
  };
}

function normalizeCategory(input) {
  return {
    name: clean(input.name, 64, 'nome da categoria', true),
    sort: integer(input.sort, -10000, 10000, 'ordem'),
    hidden: input.hidden === true,
    show_empty: input.show_empty === true,
  };
}

async function saveItem(env, item, itemId = null) {
  const { categoryId, state, sort, ...draft } = item;
  const now = iso(Date.now());
  if (itemId) {
    const updated = await sbUpdate(env, 'items', `id=eq.${itemId}`, {
      category_id: categoryId, state, sort, data: draft, updated_at: now, needs_review: false,
    });
    if (!updated.length) throw new HttpError(404, 'Item não encontrado.');
    await bumpCatalogRevision(env);
    return itemId;
  }
  // Novo item: gera o próximo código F3D-%02d pela sequência.
  const seq = await sbSelectOne(env, 'item_code_sequence', 'select=last_number&id=eq.1');
  let last = seq?.last_number ?? 0;
  if (!last) {
    const codes = await sbSelect(env, 'items', 'select=code&order=code.desc&limit=1');
    const match = codes[0]?.code?.match(/^F3D-(\d+)$/);
    last = match ? Number(match[1]) : 0;
  }
  const next = last + 1;
  const code = 'F3D-' + String(next).padStart(2, '0');
  const target = crypto.randomUUID();
  await sbInsert(env, 'item_code_sequence', { id: 1, last_number: next }, { onConflict: 'id', returning: false });
  const created = await sbInsert(env, 'items', {
    id: target, code, category_id: categoryId, state, sort, data: draft, updated_at: now,
  });
  if (!created.length) throw new HttpError(409, 'Já existe um cadastro com esse código ou nome.');
  await bumpCatalogRevision(env);
  return target;
}

async function changeItemState(env, itemId, state) {
  const rows = await sbSelect(env, 'items', `select=id,data,needs_review&id=eq.${itemId}`);
  const row = rows[0];
  if (!row) throw new HttpError(409, 'Revise e salve o cadastro com uma descrição curta antes de publicar.');
  if (state === 'published' && (!String(row.data?.short || '').trim() || row.needs_review)) {
    throw new HttpError(409, 'Revise e salve o cadastro com uma descrição curta antes de publicar.');
  }
  await sbUpdate(env, 'items', `id=eq.${itemId}`, { state, updated_at: iso(Date.now()) });
  await bumpCatalogRevision(env);
}

async function saveCategory(env, category, categoryId = null) {
  const slug = slugify(category.name) || 'categoria';
  if (categoryId) {
    const updated = await sbUpdate(env, 'categories', `id=eq.${categoryId}`, {
      name: category.name, slug, sort: category.sort, hidden: category.hidden, show_empty: category.show_empty,
    });
    if (!updated.length) throw new HttpError(404, 'Categoria não encontrada.');
  } else {
    await sbInsert(env, 'categories', {
      name: category.name, slug, sort: category.sort, hidden: category.hidden, show_empty: category.show_empty,
    });
  }
  await bumpCatalogRevision(env);
}

async function deleteCategory(env, categoryId) {
  // Itens da categoria ficam sem categoria (category_id = NULL).
  await sbUpdate(env, 'items', `category_id=eq.${categoryId}`, { category_id: null });
  const removed = await sbDelete(env, 'categories', `id=eq.${categoryId}`);
  if (!removed.length) throw new HttpError(404, 'Categoria não encontrada.');
  await bumpCatalogRevision(env);
}

// Coleções
const collectionSlugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

async function listCollections(env, { admin = false, slug = null } = {}) {
  const collRows = await sbSelect(env, 'collections', 'select=id,slug,name,intro,sort,published,show_empty,image&order=sort.asc,name.asc,id.asc');
  const linkRows = await sbSelect(env, 'collection_items', 'select=collection_id,item_id,sort&order=sort.asc,item_id.asc&limit=5000');
  const items = await loadItems(env, { publishedOnly: !admin });
  const byId = new Map(items.map((i) => [i.id, i]));
  return collRows.flatMap((c) => {
    if (slug && c.slug !== slug) return [];
    if (!admin && !c.published) return [];
    const members = linkRows.filter((l) => l.collection_id === c.id)
      .map((l) => byId.get(l.item_id))
      .filter((item) => item && (admin || (!item._categoryHidden && item.state === 'published')));
    const itemIds = members.map((item) => item.id);
    if (admin) return [{ id: c.id, slug: c.slug, name: c.name, intro: c.intro, sort: c.sort, published: !!c.published, showEmpty: !!c.show_empty, image: c.image || '', itemIds }];
    return (itemIds.length || c.show_empty) ? [{ id: c.id, slug: c.slug, name: c.name, intro: c.intro, sort: c.sort, image: c.image || '', itemIds }] : [];
  });
}

async function saveCollection(env, input, existingId = null) {
  const name = clean(input.name, 80, 'nome da coleção', true);
  const slug = slugify(input.slug || name);
  if (!collectionSlugPattern.test(slug)) invalid('Informe um endereço que tenha letras ou números.');
  if (!Number.isInteger(input.sort) || Math.abs(input.sort) > 10000 || typeof input.published !== 'boolean') invalid('Confira a ordem e a visibilidade da coleção.');
  if (input.showEmpty !== undefined && typeof input.showEmpty !== 'boolean') invalid('Confira se a coleção deve aparecer mesmo sem itens.');
  const image = clean(input.image, 240, 'imagem da coleção');
  if (image && (!/^\/(?:natal\/img\/[A-Za-z0-9._-]+|assets\/[A-Za-z0-9._/-]+|images\/[A-Za-z0-9._/-]+|midia\/[a-f0-9]{40})$/.test(image) || image.includes('..'))) {
    invalid('Use uma imagem local da vitrine ou uma foto enviada pelo painel.');
  }
  if (!Array.isArray(input.itemIds) || input.itemIds.length > 60) invalid('Selecione até 60 itens por coleção.');
  const itemIds = [...new Set(input.itemIds.map(id))];
  if (input.published && !itemIds.length && !input.showEmpty) invalid('Selecione um item ou habilite a exibição da coleção sem itens.');
  const key = existingId || crypto.randomUUID();
  const intro = clean(input.intro, 340, 'apresentação da coleção');
  const values = {
    slug, name, intro, sort: input.sort, published: input.published, show_empty: input.showEmpty === true, image,
  };
  if (existingId) {
    const updated = await sbUpdate(env, 'collections', `id=eq.${key}`, values);
    if (!updated.length) throw new HttpError(404, 'Coleção não encontrada.');
  } else {
    await sbInsert(env, 'collections', { id: key, ...values });
  }
  await sbDelete(env, 'collection_items', `collection_id=eq.${key}`);
  if (itemIds.length) {
    await sbInsert(env, 'collection_items', itemIds.map((itemId, index) => ({ collection_id: key, item_id: itemId, sort: index })), { returning: false });
  }
  return { id: key, slug };
}

// ---------------------------------------------------------------------------
// Pré-ordens e agenda de produção
// ---------------------------------------------------------------------------
function orderRowToList(row) {
  return {
    id: row.id, reference: row.reference, status: row.status,
    created_at: ms(row.created_at), expires_at: ms(row.expires_at), revoked_at: ms(row.revoked_at),
    name: row.data?.name || '',
  };
}

async function orderList(env, offset) {
  const rows = await sbSelect(env, 'orders', `select=id,reference,status,created_at,expires_at,revoked_at,data&order=created_at.desc,id.desc&limit=31&offset=${offset}`);
  return { rows: rows.slice(0, 30).map(orderRowToList), more: rows.length > 30 };
}

async function adminOrder(env, orderId) {
  const row = await sbSelectOne(env, 'orders', `select=*&id=eq.${orderId}`);
  if (!row) throw new HttpError(404, 'Pré-ordem não encontrada.');
  const trackingPath = !row.revoked_at && ms(row.expires_at) > Date.now() ? '/resumo/' + row.token : null;
  return {
    id: row.id, reference: row.reference, data: row.data || {}, status: row.status,
    created_at: ms(row.created_at), expires_at: ms(row.expires_at), revoked_at: ms(row.revoked_at),
    production_due: row.production_due, tracking_note: row.tracking_note || '',
    welcome_issue_id: row.welcome_issue_id || null, customer_phone: row.customer_phone || null, trackingPath,
  };
}

async function updateOrder(env, orderId, { status, revoke, productionDue, trackingNote, expectedStatus = null }) {
  const now = Date.now();
  if (revoke) {
    const rows = await sbSelect(env, 'orders', `select=id,revoked_at&id=eq.${orderId}`);
    if (!rows.length) throw new HttpError(404, 'Pré-ordem não encontrada.');
    if (!rows[0].revoked_at) await sbUpdate(env, 'orders', `id=eq.${orderId}`, { revoked_at: iso(now) });
    return;
  }
  const current = await sbSelectOne(env, 'orders', `select=id,status&id=eq.${orderId}`);
  if (!current) throw new HttpError(404, 'Pré-ordem não encontrada.');
  if (expectedStatus !== null && current.status !== expectedStatus) {
    throw new HttpError(409, 'O status do pedido mudou. Confira a nova etapa antes de mover o cartão.');
  }
  const patch = { status, tracking_note: trackingNote ?? undefined };
  if (current.status !== status) patch.status_changed_at = iso(now);
  if (productionDue !== undefined) patch.production_due = productionDue || null;
  if (trackingNote !== undefined && trackingNote !== null) patch.tracking_note = trackingNote;
  await sbUpdate(env, 'orders', `id=eq.${orderId}`, patch);
}

async function productionAgenda(env, month, today) {
  const rows = await sbSelect(env, 'orders', 'select=id,reference,status,production_due,data,status_changed_at,created_at&limit=2000');
  const stillOpen = (status) => status !== 'completed' && status !== 'cancelled';
  const map = (row) => ({
    id: row.id, reference: row.reference, status: row.status, production_due: row.production_due,
    name: row.data?.name || '', requested_date: row.data?.date || null,
  });
  const inMonth = (value) => value && value.startsWith(month);
  const overdue = rows.filter((r) => r.production_due && r.production_due < today && stillOpen(r.status)).map(map);
  const scheduled = rows.filter((r) => inMonth(r.production_due) && r.production_due >= today && stillOpen(r.status)).map(map);
  const unplanned = rows.filter((r) => !r.production_due && stillOpen(r.status)).map(map);
  const closed = rows.filter((r) => !stillOpen(r.status) && inMonth((ms(r.status_changed_at) ? iso(ms(r.status_changed_at)) : iso(ms(r.created_at))).slice(0, 10))).map(map);
  return { today, month, overdue, scheduled, unplanned, closed };
}

// Dados de demonstração (mesmos do original: 3 categorias + 4 itens EX-*)
const demoItemBase = {
  kind: 'product', priceMode: 'fixed', unit: 'unidade',
  availability: 'made_to_order', minimum: 1, increment: 1, turnaround: '', featured: false, photos: [], fields: [],
};

async function demoData(env, add) {
  if (!add) {
    await sbDelete(env, 'items', 'demo=eq.true');
    await sbDelete(env, 'categories', 'demo=eq.true');
    await bumpCatalogRevision(env);
    return;
  }
  const cats = [
    { slug: 'demo-convites', name: 'Convites', sort: 10 },
    { slug: 'demo-festas', name: 'Festas', sort: 20 },
    { slug: 'demo-presentes', name: 'Presentes', sort: 30 },
  ];
  const catIds = {};
  for (const cat of cats) {
    const existing = await sbSelectOne(env, 'categories', `select=id&slug=eq.${cat.slug}`);
    if (existing) { catIds[cat.slug] = existing.id; continue; }
    const [created] = await sbInsert(env, 'categories', { ...cat, hidden: false, show_empty: false, demo: true });
    catIds[cat.slug] = created.id;
  }
  const items = [
    { code: 'EX-01', slug: 'demo-convites', sort: 10, data: { ...demoItemBase, name: 'Convite personalizado', short: 'Exemplo de convite com espaço para nome, tema e detalhes da ocasião.', description: 'Cadastro de demonstração para mostrar como funciona a escolha de tema e a personalização no catálogo.', cents: 650, minimum: 10, increment: 5, featured: true, fields: [
      { id: 'nome', label: 'Nome para o convite', type: 'text', required: true, share: false, options: [] },
      { id: 'paleta', label: 'Paleta', type: 'select', required: true, share: true, options: [
        { id: 'lilas', label: 'Lilás', extra: 0 },
        { id: 'rosa', label: 'Rosa e dourado', extra: 100 },
      ] },
    ] } },
    { code: 'EX-02', slug: 'demo-festas', sort: 20, data: { ...demoItemBase, name: 'Kit de tags para lembrancinhas', short: 'Exemplo de kit para identificar as lembranças da festa.', priceMode: 'from', unit: 'kit', cents: 1800 } },
    { code: 'EX-03', slug: 'demo-presentes', sort: 30, data: { ...demoItemBase, name: 'Cartão com mensagem', short: 'Exemplo de cartão com texto personalizado para acompanhar um presente.', priceMode: 'quote', cents: null } },
    { code: 'EX-04', slug: 'demo-festas', sort: 40, data: { ...demoItemBase, name: 'Papelaria para mesa de festa', short: 'Exemplo de serviço com itens coordenados para uma ocasião.', kind: 'service', priceMode: 'quote', unit: 'serviço', cents: null } },
  ];
  for (const item of items) {
    const existing = await sbSelectOne(env, 'items', `select=id&code=eq.${item.code}`);
    if (existing) continue;
    await sbInsert(env, 'items', {
      code: item.code, category_id: catIds[item.slug], state: 'published', sort: item.sort, demo: true, data: item.data,
    }, { returning: false });
  }
  await bumpCatalogRevision(env);
}

// ---------------------------------------------------------------------------
// Cupons de desconto
// ---------------------------------------------------------------------------
const couponCodePattern = /^[A-Z0-9][A-Z0-9_-]{2,31}$/;
const couponUnavailable = 'Este cupom está indisponível ou não atende às condições da sacola.';
const couponConflict = () => new HttpError(409, 'O cupom foi alterado ou o código já está em uso. Atualize a lista e confira o código.');
// Código individual de boas-vindas (prefixo FLAT3D, sem "QF").
const WELCOME_CODE_PATTERN = /^F3D-[A-Z2-9]{8}$/;

const couponClock = new Intl.DateTimeFormat('en', { timeZone: 'America/Recife', year: 'numeric', month: '2-digit', day: '2-digit' });
function couponDay() {
  const parts = Object.fromEntries(couponClock.formatToParts().map(({ type, value }) => [type, value]));
  return [parts.year, parts.month, parts.day].join('-');
}

function normalizeCouponCode(input) {
  const entered = typeof input === 'string' ? input.trim() : '';
  const code = entered.toUpperCase();
  if (!/^[a-zA-Z0-9_-]+$/.test(entered) || !couponCodePattern.test(code)) {
    invalid('Use de 3 a 32 letras sem acentos, números, hífens ou sublinhados no código. Comece com uma letra ou número.');
  }
  return code;
}

function couponDate(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) invalid('Confira as datas de validade.');
  const date = new Date(value + 'T00:00:00Z');
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) invalid('Confira as datas de validade.');
  return value;
}

function couponInteger(value, min, max, label) {
  if (!Number.isSafeInteger(value) || value < min || value > max) invalid('Confira o valor de “' + label + '”.');
  return value;
}

function normalizeCoupon(input) {
  const type = input.type;
  if (type !== 'percent' && type !== 'fixed') invalid('Selecione o tipo de desconto.');
  const value = couponInteger(input.value, 1, type === 'percent' ? 10000 : 100000000, 'Desconto');
  if (!Array.isArray(input.categoryIds) || input.categoryIds.length < 1 || input.categoryIds.length > 80) {
    invalid('Selecione de 1 a 80 categorias participantes.');
  }
  const categoryIds = [...new Set(input.categoryIds.map(id))].sort();
  const startsOn = couponDate(input.startsOn);
  const endsOn = couponDate(input.endsOn);
  if (startsOn && endsOn && startsOn > endsOn) invalid('A data final deve ser igual ou posterior à data inicial.');
  const minCents = couponInteger(input.minCents ?? 0, 0, 100000000, 'Subtotal mínimo');
  const capCents = input.capCents == null ? null : couponInteger(input.capCents, 1, 100000000, 'Desconto máximo');
  const maxUses = input.maxUses == null ? null : couponInteger(input.maxUses, 1, 1000000, 'Limite total de utilizações');
  const notes = clean(input.notes, 600, 'Observações internas');
  return { code: normalizeCouponCode(input.code), startsOn, endsOn, maxUses, type, value, categoryIds, minCents, capCents, notes };
}

function couponFromRow(row, uses = 0) {
  return {
    ...(row.rules || {}), id: row.id, code: row.code, state: row.state, startsOn: row.starts_on,
    endsOn: row.ends_on, maxUses: row.max_uses, revision: row.revision, updatedAt: ms(row.updated_at), uses,
  };
}

function couponSnapshot(coupon) {
  const { id: couponId, revision, updatedAt, uses, ...snapshot } = coupon;
  return snapshot;
}

async function couponUses(env, couponId) {
  const rows = await sbSelect(env, 'coupon_uses', `select=order_id&coupon_id=eq.${couponId}&limit=100000`);
  return rows.length;
}

async function listCoupons(env, offset) {
  const rows = await sbSelect(env, 'coupons', `select=*&order=state.asc,updated_at.desc,id.desc&limit=31&offset=${offset}`);
  // Ordem do original: não-arquivados primeiro, depois updated_at desc.
  rows.sort((a, b) => (a.state === 'archived' ? 1 : 0) - (b.state === 'archived' ? 1 : 0) || ms(b.updated_at) - ms(a.updated_at) || String(b.id).localeCompare(String(a.id)));
  const page = rows.slice(0, 30);
  const withUses = [];
  for (const row of page) withUses.push(couponFromRow(row, await couponUses(env, row.id)));
  return { rows: withUses, more: rows.length > 30 };
}

async function getCoupon(env, couponId) {
  const row = await sbSelectOne(env, 'coupons', `select=*&id=eq.${couponId}`);
  if (!row) throw new HttpError(404, 'Cupom não encontrado.');
  return couponFromRow(row, await couponUses(env, row.id));
}

async function couponHistory(env, couponId, kind, offset) {
  const coupon = await getCoupon(env, couponId);
  if (kind === 'historico') {
    const rows = await sbSelect(env, 'coupon_events', `select=action,admin_id,admin_email,created_at,details&coupon_id=eq.${couponId}&order=revision.desc&limit=21&offset=${offset}`);
    return { code: coupon.code, rows: rows.slice(0, 20).map((row) => ({ ...row, created_at: ms(row.created_at) })), more: rows.length > 20 };
  }
  const uses = await sbSelect(env, 'coupon_uses', `select=order_id,code,discount_cents,created_at&coupon_id=eq.${couponId}&order=created_at.desc,order_id.desc&limit=21&offset=${offset}`);
  const rows = [];
  for (const use of uses.slice(0, 20)) {
    const order = await sbSelectOne(env, 'orders', `select=reference&id=eq.${use.order_id}`);
    rows.push({ order_id: use.order_id, reference: order?.reference || '', code: use.code, discount_cents: use.discount_cents, created_at: ms(use.created_at) });
  }
  return { code: coupon.code, rows, more: uses.length > 20 };
}

async function changeCoupon(env, admin, action, input, sourceId = null) {
  const previous = sourceId ? await getCoupon(env, sourceId) : null;
  if (previous && input.revision !== previous.revision) throw couponConflict();
  if (previous?.state === 'archived' && action !== 'duplicated') throw new HttpError(409, 'Este cupom foi arquivado.');

  let next;
  if (action === 'created' || action === 'edited') {
    next = { ...normalizeCoupon(input), state: previous?.state || 'inactive' };
    const cats = await sbSelect(env, 'categories', `select=id&id=in.(${next.categoryIds.map(enc).join(',')})`);
    if (cats.length !== next.categoryIds.length) invalid('Selecione somente categorias cadastradas.');
  } else if (action === 'duplicated') {
    next = { ...couponSnapshot(previous), code: normalizeCouponCode(input.code), state: 'inactive' };
  } else {
    const state = { activated: 'active', deactivated: 'inactive', archived: 'archived' }[action];
    if (previous.state === state) return { id: previous.id };
    next = { ...couponSnapshot(previous), state };
  }

  const { code, state, startsOn, endsOn, maxUses, ...rules } = next;
  if (code !== previous?.code && WELCOME_CODE_PATTERN.test(code)) invalid('Esse formato é reservado aos cupons individuais.');

  const now = Date.now();
  const eventId = crypto.randomUUID();
  const create = action === 'created' || action === 'duplicated';
  const couponId = create ? crypto.randomUUID() : previous.id;
  const details = { before: create ? null : couponSnapshot(previous), after: next, ...(action === 'duplicated' ? { sourceId, sourceCode: previous.code } : {}) };
  try {
    if (create) {
      const clash = await sbSelectOne(env, 'coupons', `select=id&code=eq.${enc(code)}`);
      if (clash) throw couponConflict();
      await sbInsert(env, 'coupons', {
        id: couponId, code, state, starts_on: startsOn, ends_on: endsOn, max_uses: maxUses,
        rules, change_id: eventId, updated_at: iso(now),
      }, { returning: false });
    } else {
      const updated = await sbUpdate(env, 'coupons', `id=eq.${couponId}&revision=eq.${previous.revision}`, {
        code, state, starts_on: startsOn, ends_on: endsOn, max_uses: maxUses,
        rules, change_id: eventId, updated_at: iso(now), revision: previous.revision + 1,
      });
      if (!updated.length) throw couponConflict();
    }
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw couponConflict();
  }
  await sbInsert(env, 'coupon_events', {
    id: eventId, coupon_id: couponId, revision: (previous?.revision ?? 0) + 1, admin_id: admin.id,
    admin_email: admin.email, action, created_at: iso(now), details,
  }, { returning: false });
  return { id: couponId };
}

// Desconto por categoria (mesma regra do original).
function categoryDiscount(coupon, entries) {
  const categories = new Set(coupon.categoryIds);
  const eligible = entries.reduce((sum, entry) =>
    entry.item.kind === 'product' && !entry.item.demo && entry.item.priceMode !== 'quote' && categories.has(entry.item.categoryId)
      ? sum + entry.subtotal : sum, 0);
  if (eligible < coupon.minCents || eligible <= 0) return 0;
  const value = coupon.type === 'fixed' ? coupon.value : Number((BigInt(eligible) * BigInt(coupon.value) + 5000n) / 10000n);
  return Math.min(eligible, value, coupon.capCents ?? eligible);
}

// Avalia um cupom regular contra as linhas da sacola (entries no formato de review).
async function assessCoupon(env, code, review) {
  if (!code || !review.valid) return;
  const today = couponDay();
  const rows = await sbSelect(env, 'coupons', `select=*&code=eq.${enc(code)}&state=eq.active&limit=1`);
  const row = rows[0];
  if (row && (row.starts_on === null || row.starts_on <= today) && (row.ends_on === null || row.ends_on >= today)) {
    const uses = await couponUses(env, row.id);
    if (row.max_uses === null || uses < row.max_uses) {
      const coupon = couponFromRow(row, uses);
      const discountCents = categoryDiscount(coupon, review.entries);
      if (discountCents > 0) {
        const quote = await digest(JSON.stringify([coupon.id, coupon.revision, discountCents]));
        review.coupon = { id: coupon.id, revision: coupon.revision, code: coupon.code, discountCents, quote };
        return;
      }
    }
  }
  review.couponError = couponUnavailable;
}

// ---------------------------------------------------------------------------
// Pop-ups promocionais
// ---------------------------------------------------------------------------
const promotionPeriods = ['session', 'daily', 'campaign'];
const promotionPages = ['home', 'item'];

function campaignNumber(value, min, max, label) {
  if (!Number.isInteger(value) || value < min || value > max) invalid('Confira “' + label + '”.');
  return value;
}

function campaignImage(image, required, publishing) {
  if (!image) {
    if (required) invalid('Envie uma imagem principal.');
    return null;
  }
  if (!['contain', 'cover'].includes(image.fit)) invalid('Selecione o enquadramento da imagem.');
  const [{ active, ...normalized }] = normalizeHeroPhotos([{ ...image, active: true }], publishing);
  return normalized;
}

function normalizePromotion(input, publishing = false) {
  const name = clean(input.name, 90, 'nome interno', true);
  const title = clean(input.title, 100, 'título público');
  const text = clean(input.text, 320, 'texto de apoio');
  const button = clean(input.button, 45, 'texto do botão', publishing) || 'Ver produto';
  const startsAt = recifeInstant(input.starts, publishing);
  const endsAt = recifeInstant(input.ends);
  if (startsAt !== null && endsAt !== null && endsAt <= startsAt) invalid('O término deve ser posterior ao início.');
  const image = campaignImage(input.image, publishing, publishing);
  const mobile = campaignImage(input.mobile, false, publishing);
  const productId = input.productId || publishing ? id(input.productId) : null;
  const couponId = input.couponId ? id(input.couponId) : null;
  const frequency = input.frequency ?? 'session';
  if (!promotionPeriods.includes(frequency)) invalid('Selecione uma frequência.');
  const pages = input.pages ?? ['home'];
  if (!Array.isArray(pages) || pages.length < 1 || pages.length > 2 || pages.some((page) => !promotionPages.includes(page))) {
    invalid('Selecione as páginas em que a campanha pode aparecer.');
  }
  return {
    name, title, text, button, enabled: input.enabled !== false, startsAt, endsAt, image, mobile, productId, couponId, frequency, pages: [...new Set(pages)],
    delay: campaignNumber(input.delay ?? 3, 0, 120, 'tempo de espera'),
    priority: campaignNumber(input.priority ?? 0, 0, 1000, 'prioridade'),
  };
}

function promotionTarget(item) {
  if (!item) return null;
  return { id: item.id, code: item.code, name: item.data?.name, availability: item.data?.availability, photo: item.data?.photos?.[0] ?? null };
}

function promotionIssue({ item, coupon }, definition, today) {
  if (!definition.productId) return 'Selecione um produto publicado.';
  if (!item || item.data?.kind !== 'product' || item.state !== 'published' || item._categoryHidden) return 'O produto vinculado está fora do catálogo.';
  if (item.data?.availability === 'unavailable') return 'O produto vinculado está indisponível.';
  if (!definition.couponId) return '';
  if (!coupon || coupon.state !== 'active') return 'O cupom vinculado está desativado ou foi arquivado.';
  if ((coupon.starts_on && coupon.starts_on > today) || (coupon.ends_on && coupon.ends_on < today)) return 'O cupom vinculado está fora da validade.';
  if (coupon.max_uses != null && coupon.uses >= coupon.max_uses) return 'O cupom vinculado atingiu o limite de utilizações.';
  const rules = coupon.rules || {};
  if (!rules.categoryIds?.includes(item.category_id) || item.data?.priceMode === 'quote' || item.demo) {
    return 'O produto não atende às regras do cupom vinculado.';
  }
  return '';
}

function promotionState(row, published, now) {
  if (row.archived) return 'archived';
  if (!published) return 'draft';
  if (published.endsAt !== null && published.endsAt <= now) return 'expired';
  if (!row.enabled) return 'inactive';
  return published.startsAt > now ? 'scheduled' : 'active';
}

async function loadPromotionRefs(env, definitions) {
  const productIds = [...new Set(definitions.map((d) => d?.productId).filter(Boolean))];
  const couponIds = [...new Set(definitions.map((d) => d?.couponId).filter(Boolean))];
  const items = await loadItems(env);
  const itemById = new Map(items.map((i) => [i.id, i]));
  const coupons = new Map();
  for (const couponId of couponIds) {
    const row = await sbSelectOne(env, 'coupons', `select=*&id=eq.${couponId}`);
    if (row) coupons.set(couponId, { ...couponFromRow(row), uses: await couponUses(env, couponId) });
  }
  return { itemById, coupons, productIds, couponIds };
}

async function adminPromotions(env, offset) {
  const now = Date.now();
  const today = couponDay();
  const rows = await sbSelect(env, 'promotional_popups', `select=*&order=archived.asc,updated_at.desc,id.asc&limit=31&offset=${offset}`);
  const definitions = rows.map((r) => r.published || r.draft);
  const { itemById, coupons } = await loadPromotionRefs(env, definitions);
  const couponList = await sbSelect(env, 'coupons', 'select=id,code,state,rules,starts_on,ends_on&order=code.asc');
  return {
    rows: rows.slice(0, 30).map((row) => {
      const published = row.published || null;
      const draft = row.draft || null;
      const definition = published || draft;
      const item = definition?.productId ? itemById.get(definition.productId) : null;
      const coupon = definition?.couponId ? coupons.get(definition.couponId) : null;
      return {
        id: row.id, revision: row.revision, state: promotionState(row, published, now), enabled: !!row.enabled,
        published, draft, target: promotionTarget(item),
        issue: promotionIssue({ item, coupon }, definition || {}, today),
      };
    }),
    more: rows.length > 30,
    coupons: couponList.map((row) => {
      const rules = row.rules || {};
      return { id: row.id, code: row.code, state: row.state, type: rules.type, value: rules.value, categoryIds: rules.categoryIds, minCents: rules.minCents, capCents: rules.capCents, startsOn: row.starts_on, endsOn: row.ends_on };
    }),
  };
}

async function publicPromotions(env, page, productId) {
  if (!promotionPages.includes(page)) return [];
  const now = Date.now();
  const today = couponDay();
  const rows = await sbSelect(env, 'promotional_popups', 'select=*&archived=eq.false&enabled=eq.true&order=created_at.asc,id.asc&limit=100');
  const published = rows.filter((row) => row.published);
  const { itemById, coupons } = await loadPromotionRefs(env, published.map((r) => r.published));
  const out = [];
  for (const row of published) {
    const definition = row.published;
    if ((definition.startsAt ?? 0) > now) continue;
    if (definition.endsAt !== null && definition.endsAt <= now) continue;
    if (!definition.pages?.includes(page)) continue;
    if (productId && definition.productId === productId) continue;
    const item = definition.productId ? itemById.get(definition.productId) : null;
    const coupon = definition.couponId ? coupons.get(definition.couponId) : null;
    if (promotionIssue({ item, coupon }, definition, today)) continue;
    let couponOut = null;
    if (definition.couponId && coupon) {
      const rules = coupon.rules || {};
      couponOut = { code: coupon.code, type: rules.type, value: rules.value, minCents: rules.minCents, capCents: rules.capCents };
    }
    const { title, text, button, image, mobile, productId: target, frequency, delay, endsAt } = definition;
    out.push({ id: row.id, generation: row.generation, title, text, button, image, mobile, productId: target, frequency, delay, endsAt, coupon: couponOut });
  }
  out.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
  return out.slice(0, 20);
}

async function validatePromotionDestination(env, definition) {
  const items = await loadItems(env);
  const item = items.find((i) => i.id === definition.productId);
  if (!item || item.data?.kind !== 'product' || item.state !== 'published' || item._categoryHidden || item.data?.availability === 'unavailable') {
    invalid('Selecione um produto publicado e disponível.');
  }
  if (definition.couponId) {
    const coupon = await sbSelectOne(env, 'coupons', `select=rules&id=eq.${definition.couponId}`);
    const rules = coupon?.rules || {};
    if (!coupon || !rules.categoryIds?.includes(item.category_id) || item.demo || item.data?.priceMode === 'quote') {
      invalid('O produto escolhido não pertence às categorias elegíveis desse cupom ou não tem preço informado.');
    }
  }
}

async function savePromotion(env, input, action, campaignId, checkPhotos) {
  const now = Date.now();
  if (!campaignId) {
    const draft = normalizePromotion(input);
    await checkPhotos([draft.image, draft.mobile]);
    const newId = crypto.randomUUID();
    await sbInsert(env, 'promotional_popups', {
      id: newId, draft, published: null, enabled: false, archived: false, generation: 1, revision: 1,
      created_at: iso(now), updated_at: iso(now),
    }, { returning: false });
    return { id: newId };
  }
  const current = await sbSelectOne(env, 'promotional_popups', `select=*&id=eq.${campaignId}`);
  if (!current) throw new HttpError(404, 'Campanha não encontrada.');
  if (input.revision !== current.revision) throw new HttpError(409, 'A campanha foi alterada. Atualize a lista e confira a versão mais recente.');
  if (current.archived && action !== 'duplicate') throw new HttpError(409, 'Esta campanha foi arquivada.');
  if (action === 'duplicate') {
    const clone = JSON.parse(JSON.stringify(current.draft || current.published));
    clone.name = (clone.name + ' (cópia)').slice(0, 90);
    const cloneId = crypto.randomUUID();
    await sbInsert(env, 'promotional_popups', {
      id: cloneId, draft: clone, published: null, enabled: false, archived: false, generation: 1, revision: 1,
      created_at: iso(now), updated_at: iso(now),
    }, { returning: false });
    return { id: cloneId };
  }

  let draft = current.draft;
  let published = current.published;
  let enabled = current.enabled;
  let archived = current.archived;
  let generation = current.generation;
  if (action === 'draft' || action === 'publish') {
    const definition = normalizePromotion(input, action === 'publish');
    await checkPhotos([definition.image, definition.mobile]);
    if (action === 'publish') {
      await validatePromotionDestination(env, definition);
      if (typeof input.enabled !== 'boolean') invalid('Escolha se a publicação ficará ativa.');
      draft = null;
      published = definition;
      enabled = input.enabled;
    } else {
      draft = definition;
    }
  }
  if (action === 'activate' && !published) invalid('Publique o rascunho antes de ativar a campanha.');
  if (action === 'activate') enabled = true;
  if (action === 'deactivate' || action === 'archive') enabled = false;
  if (action === 'archive') archived = true;
  if (action === 'repeat') {
    if (!published) invalid('Publique o rascunho antes de redefinir a frequência.');
    generation++;
  }
  const updated = await sbUpdate(env, 'promotional_popups', `id=eq.${campaignId}&revision=eq.${current.revision}`, {
    draft, published, enabled, archived, generation, updated_at: iso(now), revision: current.revision + 1,
  });
  if (!updated.length) throw new HttpError(409, 'A campanha foi alterada. Atualize a lista e confira a versão mais recente.');
  return { id: campaignId };
}

// ---------------------------------------------------------------------------
// Faixa de avisos
// ---------------------------------------------------------------------------
const announcementPages = new Set(['/', '/#catalogo', '/#como-pedir', '/#sobre', '/#faq']);

function legacyAnnouncement(settings) {
  const text = (settings.announcement ?? '').trim();
  return {
    enabled: !!text,
    mode: 'scroll', direction: 'left', speed: 50,
    light: { background: settings.primary, text: '#ffffff' },
    dark: { background: '#8a0e14', text: '#fbeedd' },
    messages: text ? [{ text, active: true, link: null, startsAt: null, endsAt: null }] : [],
  };
}

function announcementState(row, settings) {
  return {
    published: row?.published == null ? legacyAnnouncement(settings) : row.published,
    draft: row?.draft == null ? null : row.draft,
    revision: row?.revision ?? 0,
  };
}

async function readAnnouncement(env, settings) {
  const row = await sbSelectOne(env, 'announcement_bar', 'select=published,draft,revision&id=eq.1');
  return announcementState(row, settings);
}

function announcementColors(input, label, preview) {
  const background = shade(input?.background);
  const text = shade(input?.text);
  if (!preview && ratio(background, text) < 4.5) invalid('Aumente o contraste entre fundo e texto no tema ' + label + '.');
  return { background, text };
}

function announcementLink(link) {
  if (link == null) return null;
  if (link.kind === 'page' && announcementPages.has(link.target)) return { kind: 'page', target: link.target };
  if (['product', 'category'].includes(link.kind)) return { kind: link.kind, target: id(link.target) };
  invalid('Selecione um destino interno válido para a mensagem.');
}

function normalizeAnnouncement(input, preview = false) {
  if (!input || typeof input.enabled !== 'boolean' || !['static', 'scroll'].includes(input.mode)
      || !['left', 'right'].includes(input.direction)) invalid('Confira as opções da faixa de avisos.');
  if (!Number.isInteger(input.speed) || input.speed < 20 || input.speed > 120) invalid('Escolha uma velocidade de 20 a 120 pixels por segundo.');
  if (!Array.isArray(input.messages) || input.messages.length > 20) invalid('Cadastre até 20 mensagens na faixa de avisos.');
  const messages = input.messages.map((message) => {
    if (!message || typeof message.active !== 'boolean') invalid('Confira quais mensagens estão ativas.');
    const text = clean(message.text, 200, 'texto da mensagem', true).replace(/\s+/g, ' ');
    const startsAt = recifeInstant(message.starts);
    const endsAt = recifeInstant(message.ends);
    if (startsAt !== null && endsAt !== null && endsAt <= startsAt) invalid('O fim de cada mensagem deve ser depois do início.');
    return { text, active: message.active, link: announcementLink(message.link), startsAt, endsAt };
  });
  return {
    enabled: input.enabled, mode: input.mode, direction: input.direction, speed: input.speed,
    light: announcementColors(input.light, 'claro', preview), dark: announcementColors(input.dark, 'escuro', preview), messages,
  };
}

async function announcementDestinations(env, messages) {
  const products = [...new Set(messages.filter(({ link }) => link?.kind === 'product').map(({ link }) => link.target))];
  const categories = [...new Set(messages.filter(({ link }) => link?.kind === 'category').map(({ link }) => link.target))];
  const ok = new Set();
  if (products.length) {
    const items = await loadItems(env, { publishedOnly: true });
    for (const item of items) {
      if (products.includes(item.id) && !item._categoryHidden && item.data?.kind === 'product') ok.add('product:' + item.id);
    }
  }
  if (categories.length) {
    const cats = await loadCategories(env);
    const items = await loadItems(env, { publishedOnly: true });
    for (const cat of cats) {
      if (!categories.includes(cat.id) || cat.hidden) continue;
      if (cat.show_empty || items.some((i) => i.categoryId === cat.id)) ok.add('category:' + cat.id);
    }
  }
  return ok;
}

function announcementHref(link) {
  if (!link) return null;
  if (link.kind === 'product') return '/itens/' + encodeURIComponent(link.target);
  if (link.kind === 'category') return '/?categoria=' + encodeURIComponent(link.target) + '#catalogo';
  return link.target;
}

async function announcementDisplay(env, bar, { now = Date.now(), preview = false } = {}) {
  let nextChangeAt = null;
  const messages = [];
  if (bar.enabled) {
    const active = bar.messages.filter(({ active, endsAt }) => active && (preview || endsAt === null || endsAt > now));
    const destinations = await announcementDestinations(env, active);
    for (const { text, link, startsAt, endsAt } of active) {
      if (link && link.kind !== 'page' && !destinations.has(link.kind + ':' + link.target)) continue;
      if (preview || startsAt === null || startsAt <= now) messages.push({ text, href: announcementHref(link), endsAt: preview ? null : endsAt });
      if (!preview) {
        const change = startsAt > now ? startsAt : endsAt;
        if (change !== null && (nextChangeAt === null || change < nextChangeAt)) nextChangeAt = change;
      }
    }
  }
  return { ...bar, messages, nextChangeAt };
}

async function saveAnnouncement(env, settings, { revision, bar }, action) {
  if (!Number.isSafeInteger(revision) || revision < 0) invalid('Reabra a seção para atualizar a versão da faixa.');
  const current = await readAnnouncement(env, settings);
  const conflict = () => new HttpError(409, 'Outro editor atualizou a faixa. Reabra a seção para conferir a versão atual.');
  if (current.revision !== revision) throw conflict();
  const next = action === 'disable' ? { ...current.published, enabled: false } : normalizeAnnouncement(bar);
  if (action === 'publish' && next.enabled) {
    const active = next.messages.filter(({ active }) => active);
    const targets = await announcementDestinations(env, active);
    if (active.some(({ link }) => link && link.kind !== 'page' && !targets.has(link.kind + ':' + link.target))) {
      invalid('Uma mensagem aponta para um destino indisponível. Confira os vínculos.');
    }
  }
  const published = action === 'draft' ? null : next;
  const draft = action === 'draft' ? next : (action === 'disable' && current.draft ? current.draft : null);
  const updated = await sbUpdate(env, 'announcement_bar', `id=eq.1&revision=eq.${revision}`, {
    published, draft, revision: revision + 1,
  });
  let row;
  if (updated.length) {
    row = updated[0];
  } else {
    // Primeira gravação (sem linha ainda) só vale com revision 0.
    if (revision !== 0) throw conflict();
    const inserted = await sbInsert(env, 'announcement_bar', { id: 1, published, draft, revision: 1 });
    row = inserted[0];
    if (!row) throw conflict();
  }
  return announcementState(row, settings);
}

function renderAnnouncement(bar, preview = false) {
  if (!bar.messages.length && !bar.nextChangeAt) return '';
  const style = `--notice-light-bg:${bar.light.background};--notice-light-text:${bar.light.text};--notice-dark-bg:${bar.dark.background};--notice-dark-text:${bar.dark.text}`;
  const items = bar.messages.map(({ text, href, endsAt }) => {
    const label = escapeHtml(text);
    const link = href ? `<a href="${escapeHtml(href)}"${preview ? ' target="_blank" rel="noopener"' : ''}>${label}</a>` : `<span>${label}</span>`;
    return `<li${endsAt == null ? '' : ` data-ends-at="${endsAt}"`}>${link}</li>`;
  }).join('');
  return `<announcement-bar class="announcement" id="announcement" role="region" aria-label="Avisos da loja"
    data-mode="${bar.mode}" data-direction="${bar.direction}" data-speed="${bar.speed}"
    ${bar.nextChangeAt ? `data-next-change="${bar.nextChangeAt}"` : ''} ${bar.messages.length ? '' : 'hidden'} style="${escapeHtml(style)}">
    <div class="announcement-viewport" data-announcement-viewport>
      <div class="announcement-track" data-announcement-track><ul data-announcement-cycle>${items}</ul></div>
    </div><button type="button" class="announcement-toggle" aria-label="Pausar movimento da faixa de avisos" data-announcement-toggle hidden>Pausar</button>
  </announcement-bar>`;
}

// ---------------------------------------------------------------------------
// Fotos do Hero
// ---------------------------------------------------------------------------
async function writeHeroPhotos(env, settings, revision, photos, publish = false) {
  const published = publish ? photos : null;
  const draft = publish || photos === null ? null : photos;
  const updated = await sbUpdate(env, 'hero_photos', `id=eq.1&revision=eq.${revision}`, {
    published, draft, revision: revision + 1,
  });
  let row;
  if (updated.length) {
    row = updated[0];
  } else if (revision === 0) {
    const inserted = await sbInsert(env, 'hero_photos', { id: 1, published, draft, revision: 1 });
    row = inserted[0];
    if (!row) throw new HttpError(409, 'Outro editor atualizou as fotos do Hero. Reabra a seção para consultar a versão mais recente.');
  } else {
    throw new HttpError(409, 'Outro editor atualizou as fotos do Hero. Reabra a seção para consultar a versão mais recente.');
  }
  return heroState(row, settings);
}

function heroImageStyle(image) {
  const fit = image.fit && image.fit !== 'auto' ? 'object-fit:' + image.fit + ';' : '';
  return escapeHtml(fit + 'object-position:' + (image.x ?? 50) + '% ' + (image.y ?? 50) + '%');
}

function renderHeroPhotos(settings) {
  const images = [settings.hero, ...settings.heroGallery].filter(Boolean);
  if (images.length < 2) {
    const image = images[0];
    return image
      ? `<img class="hero-image" src="/midia/${escapeHtml(image.id)}?size=hero" alt="${escapeHtml(image.alt)}" style="${heroImageStyle(image)}" fetchpriority="high">`
      : '';
  }
  const slides = images.map((image, index) => `<div class="hero-stack-card" data-stack-card data-depth="${Math.min(index, 2)}"
    role="group" aria-roledescription="slide" aria-label="Foto ${index + 1} de ${images.length}"
    ${index ? 'aria-hidden="true"' : 'aria-current="true"'} ${index > 2 ? 'hidden' : ''}>
    <img ${index > 2 ? 'data-src' : 'src'}="/midia/${escapeHtml(image.id)}?size=hero" alt="${escapeHtml(image.alt)}" style="${heroImageStyle(image)}"
      ${index ? 'decoding="async" fetchpriority="low"' : 'fetchpriority="high"'}>
  </div>`).join('');
  return `<hero-photo-stack role="region" aria-roledescription="carrossel" aria-label="Fotos da abertura">
    <div class="hero-stack-stage" data-stack-stage><div class="hero-stack-deck">${slides}</div>
    <img class="hero-stack-seal" src="/logo-flat3d.png" alt="FLAT3D"></div>
    <div class="hero-stack-controls" data-stack-controls hidden>
      <button type="button" class="button secondary small" data-stack-next>Próxima foto</button>
      <button type="button" class="button secondary small" data-stack-play>Pausar</button>
    </div>
    <span class="sr-only" role="status" data-stack-status></span>
  </hero-photo-stack>`;
}

function renderHero(settings, preview = false) {
  return `<section class="flat-hero" id="natal" aria-labelledby="hero-title">
  <div class="wrap hero-inner">
    <div class="hero-copy">
      <p class="eyebrow">Coleção de Natal</p>
      <h1 class="flat-hero-title" id="hero-title">${escapeHtml(settings.headline)} <em>${escapeHtml(settings.headlineAccent)}</em><br>${escapeHtml(settings.headlineEnding)}</h1>
      <p class="intro">${escapeHtml(settings.intro)}</p>
      <div class="actions hero-actions" ${preview ? 'inert' : ''}>
        <a class="button primary" href="#catalogo">Explorar peças</a>
        <a class="button secondary" href="#como-pedir">Como encomendar</a>
      </div>
    </div>
  </div>
  ${renderHeroPhotos(settings)}
</section>`;
}

async function heroAdministration(request, env, action, admin) {
  const method = request.method;
  if (method === 'POST' && action === 'upload') return uploadHeroPhoto(request, env);
  if (method === 'POST' && action === 'fragmento') {
    throw new HttpError(404, 'Operação do Hero não encontrada.');
  }
  const settings = await readSettings(env);
  if (method === 'GET' && action === undefined) {
    const photos = await readHeroPhotos(env, settings);
    return json({ ...photos, chunkSize: 0 });
  }
  if (method === 'POST' && action === 'previa') {
    const data = await payload(request);
    const edited = withHeroPhotos(settings, normalizeHeroPhotos(data.photos));
    const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <title>Prévia do Hero</title><script src="/theme-init.js"></script><link rel="stylesheet" href="/theme.css?v=8">
      <script type="module" src="/photo-stack.js?v=5"></script></head>
      <body data-font="${escapeHtml(edited.font)}" style="${escapeHtml(siteStyle(edited))}">
      ${renderHero(edited, true)}</body></html>`;
    return json({ html });
  }
  const publish = method === 'PUT' && action === 'publicacao';
  const draft = method === 'PUT' && action === 'rascunho';
  const discard = method === 'DELETE' && action === 'rascunho';
  if (!publish && !draft && !discard) throw new HttpError(404, 'Operação do Hero não encontrada.');
  const data = await payload(request);
  if (!Number.isSafeInteger(data.revision) || data.revision < 0) invalid('Reabra a seção para atualizar a versão das fotos.');
  const photos = discard ? null : normalizeHeroPhotos(data.photos, publish);
  if (photos) await assertPhotos(env, photos);
  return json(await writeHeroPhotos(env, settings, data.revision, photos, publish));
}

function siteStyle(settings) {
  return `--brand-primary:${settings.primary};--brand-accent:${settings.accent};--brand-ink:${settings.ink}`;
}

async function announcementAdministration(request, env, action) {
  const method = request.method;
  const settings = await readSettings(env);
  if (method === 'GET' && !action) return json(await readAnnouncement(env, settings));
  if (method === 'POST' && action === 'previa') {
    const { bar } = await payload(request);
    const display = await announcementDisplay(env, normalizeAnnouncement(bar, true), { preview: true });
    const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
      <title>Prévia da faixa de avisos</title><link rel="stylesheet" href="/theme.css?v=9"><script type="module" src="/announcement-bar.js"></script></head>
      <body>${renderAnnouncement(display, true)}</body></html>`;
    return json({ html });
  }
  const operations = { rascunho: 'draft', publicacao: 'publish', desativar: 'disable' };
  if (method !== 'PUT' || !Object.hasOwn(operations, action)) throw new HttpError(404, 'Operação da faixa de avisos não encontrada.');
  return json(await saveAnnouncement(env, settings, await payload(request), operations[action]));
}

// ---------------------------------------------------------------------------
// Boas-vindas (campanha de primeira compra)
// ---------------------------------------------------------------------------
const welcomeConsent = '2026-11-v1';
const welcomeCookieDays = 400;
const welcomeAlphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const welcomeDDD = new Set('11 12 13 14 15 16 17 18 19 21 22 24 27 28 31 32 33 34 35 37 38 41 42 43 44 45 46 47 48 49 51 53 54 55 61 62 63 64 65 66 67 68 69 71 73 74 75 77 79 81 82 83 84 85 86 87 88 89 91 92 93 94 95 96 97 98 99'.split(' '));
const welcomeSources = ['faixa', 'botao', 'automatico'];
const welcomeCommitted = ['confirmed', 'production', 'ready', 'completed'];

function welcomePhone(value, required = false) {
  if ((value == null || value === '') && !required) return null;
  const text = typeof value === 'string' ? value.trim() : '';
  let digits = text.replace(/\D/g, '');
  if (digits.length >= 12 && digits.startsWith('55')) digits = digits.slice(2);
  else if (text.startsWith('+')) digits = '';
  if (text.length > 32 || !/^\+?[0-9() .-]+$/.test(text) || !welcomeDDD.has(digits.slice(0, 2)) ||
      !/^(9\d{8}|[2-5]\d{7})$/.test(digits.slice(2))) {
    invalid('Informe um WhatsApp brasileiro válido, com DDD.');
  }
  return '55' + digits;
}

function welcomeInteger(value, min, max, label) {
  if (!Number.isSafeInteger(value) || value < min || value > max) invalid('Confira “' + label + '”.');
  return value;
}

const welcomeDefaults = {
  name: 'Primeira compra', enabled: false, greeting: 'Boas-vindas à FLAT3D',
  title: 'Seu primeiro pedido tem um carinho especial', description: 'Cadastre seu WhatsApp e ganhe um desconto na primeira compra.',
  submit: 'Quero meu cupom', banner: 'Ganhe um desconto na primeira compra', button: 'Cupom de boas-vindas',
  terms: 'Benefício de primeira compra, sujeito à conferência no atendimento. Válido nas categorias participantes. Sem acúmulo com outros cupons.',
  type: 'percent', value: 1000, categoryIds: [], minCents: 0, capCents: null, validDays: 15,
  endsOn: '', frequency: 'session', delay: 8, motion: 'full',
};

function welcomeCampaignRow(row) {
  if (!row) return null;
  const data = row.data || {};
  return { ...data, id: row.id, revision: row.revision, enabled: !!row.enabled, ended: row.ends_at != null && ms(row.ends_at) <= Date.now() };
}

async function welcomeHasEligibleProducts(env, categoryIds) {
  if (!categoryIds?.length) return false;
  const cats = await loadCategories(env);
  const visible = new Set(cats.filter((c) => !c.hidden && categoryIds.includes(c.id)).map((c) => c.id));
  if (!visible.size) return false;
  const items = await loadItems(env, { publishedOnly: true });
  return items.some((item) => {
    if (!visible.has(item.category_id) || item.demo || item.data?.kind !== 'product') return false;
    if (!['fixed', 'from'].includes(item.data?.priceMode) || item.data?.availability === 'unavailable') return false;
    if ((item.data?.cents || 0) > 0) return true;
    return (item.data?.fields || []).some((f) => (f.options || []).some((o) => (o.extra || 0) > 0));
  });
}

async function welcomeCampaigns(env) {
  const rows = await sbSelect(env, 'welcome_campaigns', 'select=*&order=enabled.desc,updated_at.desc&limit=100');
  const campaigns = [];
  for (const row of rows) {
    campaigns.push({ ...welcomeCampaignRow(row), hasEligibleProducts: await welcomeHasEligibleProducts(env, row.data?.categoryIds || []) });
  }
  return { campaigns, defaults: welcomeDefaults };
}

async function saveWelcomeCampaign(env, admin, input, campaignId) {
  const draft = Object.fromEntries(Object.entries({
    name: 80, greeting: 70, title: 100, description: 280, submit: 45, banner: 100, button: 48, terms: 600,
  }).map(([key, max]) => [key, clean(input[key], max, key, !['banner', 'button'].includes(key))]));
  if (!['percent', 'fixed'].includes(input.type)) invalid('Selecione o tipo de desconto.');
  if (!['never', 'session', 'day'].includes(input.frequency) || !['full', 'subtle', 'off'].includes(input.motion)) {
    invalid('Confira a frequência e o movimento.');
  }
  if (!Array.isArray(input.categoryIds) || !input.categoryIds.length || input.categoryIds.length > 80) {
    invalid('Selecione de 1 a 80 categorias participantes.');
  }
  const categoryIds = [...new Set(input.categoryIds.map(id))].sort();
  const categories = await sbSelect(env, 'categories', `select=id,name&id=in.(${categoryIds.map(enc).join(',')})&order=name.asc`);
  if (categories.length !== categoryIds.length) invalid('Selecione somente categorias cadastradas.');
  const { type, frequency, motion } = input;
  if (campaignId && (!Number.isSafeInteger(input.revision) || input.revision < 1)) invalid('Reabra esta campanha antes de salvar.');
  const config = {
    ...draft, type, frequency, motion, categoryIds,
    value: welcomeInteger(input.value, 1, type === 'percent' ? 10000 : 100000000, 'Desconto'),
    minCents: welcomeInteger(input.minCents, 0, 100000000, 'Subtotal mínimo'),
    capCents: input.capCents == null ? null : welcomeInteger(input.capCents, 1, 100000000, 'Teto de desconto'),
    validDays: welcomeInteger(input.validDays, 1, 365, 'Dias de validade'),
    delay: welcomeInteger(input.delay, 0, 120, 'Atraso'),
    endsOn: input.endsOn || '',
  };
  const endsAt = recifeInstant(config.endsOn);
  const enabled = input.enabled === true;
  const now = Date.now();
  const eventId = crypto.randomUUID();
  const key = campaignId || crypto.randomUUID();
  if (campaignId) {
    const current = await sbSelectOne(env, 'welcome_campaigns', `select=revision&id=eq.${key}`);
    if (!current) throw new HttpError(404, 'Campanha não encontrada.');
    if (current.revision !== input.revision) throw new HttpError(409, 'A campanha mudou. Atualize a página antes de salvar.');
  }
  if (enabled) {
    const others = await sbSelect(env, 'welcome_campaigns', `select=id,ends_at&enabled=eq.true&id=neq.${key}`);
    const activeOther = others.find((o) => o.ends_at === null || ms(o.ends_at) > now);
    if (activeOther) throw new HttpError(409, 'Desative a campanha atual antes de ativar outra.');
    // Desliga campanhas encerradas.
    for (const other of others) {
      if (other.ends_at !== null && ms(other.ends_at) <= now) {
        await sbUpdate(env, 'welcome_campaigns', `id=eq.${other.id}`, { enabled: false, updated_at: iso(now) });
      }
    }
  }
  const row = { id: key, data: config, enabled, ends_at: endsAt === null ? null : iso(endsAt), change_id: eventId, updated_at: iso(now) };
  if (campaignId) {
    row.revision = input.revision + 1;
    const updated = await sbUpdate(env, 'welcome_campaigns', `id=eq.${key}&revision=eq.${input.revision}`, row);
    if (!updated.length) throw new HttpError(409, 'A campanha mudou. Atualize a página antes de salvar.');
  } else {
    row.revision = 1;
    await sbInsert(env, 'welcome_campaigns', row, { returning: false });
  }
  await sbInsert(env, 'welcome_events', {
    id: eventId, campaign_id: key, admin_id: admin.id, admin_email: admin.email,
    action: campaignId ? 'campaign_saved' : 'campaign_created', created_at: iso(now),
    details: { ...config, enabled },
  }, { returning: false });
  return { id: key };
}

function welcomeStatus(row, now = Date.now()) {
  return row.revoked_at ? 'revoked' : row.redeemed ? 'used' : ms(row.expires_at) <= now ? 'expired' : row.purchased ? 'ineligible' : 'available';
}

function welcomePublicIssue(row, contact) {
  if (!row) return null;
  const snapshot = row.snapshot || {};
  const { type, value, categories, minCents, capCents, terms, motion } = snapshot;
  return {
    code: row.code, expiresAt: ms(row.expires_at), status: welcomeStatus(row), type, value, categories, minCents, capCents, terms, motion,
    campaignId: row.campaign_id,
    contact: contact ? 'https://wa.me/' + contact + '?text=' + encodeURIComponent(
      'Olá, FLAT3D! Fiz meu cadastro no site e gostaria de conferir meu benefício de primeira compra.\n\nCupom: ' +
        row.code + '\n\nQuero conferir os produtos participantes e as condições.') : '',
  };
}

// Flags computadas de uma issue: purchased (já comprou) e redeemed (resgate ativo).
async function welcomeIssueFlags(env, customerId, phone) {
  const customer = await sbSelectOne(env, 'welcome_customers', `select=first_purchase&id=eq.${customerId}`);
  const redemptions = await sbSelect(env, 'welcome_redemptions', `select=id&customer_id=eq.${customerId}&restored_at=is.null&limit=1`);
  const orders = await sbSelect(env, 'orders', `select=id&customer_phone=eq.${phone}&welcome_issue_id=is.null&status=in.(${welcomeCommitted.join(',')})&limit=1`);
  const purchased = customer?.first_purchase === 'previous' || redemptions.length > 0 || orders.length > 0;
  return { purchased, redeemed: redemptions.length > 0 };
}

async function recoverWelcome(env, credential) {
  if (!credential || !/^[a-f0-9]{64}$/.test(credential)) return null;
  const hash = await digest(credential);
  const session = await sbSelectOne(env, 'welcome_sessions', `select=issue_id,expires_at&hash=eq.${hash}`);
  if (!session || ms(session.expires_at) <= Date.now()) return null;
  const issue = await sbSelectOne(env, 'welcome_issues', `select=*&id=eq.${session.issue_id}`);
  if (!issue) return null;
  const customer = await sbSelectOne(env, 'welcome_customers', `select=phone,verified_at,first_purchase&id=eq.${issue.customer_id}`);
  if (!customer) return null;
  const flags = await welcomeIssueFlags(env, issue.customer_id, customer.phone);
  return { ...issue, phone: customer.phone, verified_at: ms(customer.verified_at), first_purchase: customer.first_purchase, ...flags };
}

async function welcomeActive(env) {
  const rows = await sbSelect(env, 'welcome_campaigns', 'select=*&enabled=eq.true&limit=10');
  const now = Date.now();
  const active = rows.find((r) => r.ends_at === null || ms(r.ends_at) > now);
  if (!active) return null;
  return { ...active, eligible: await welcomeHasEligibleProducts(env, active.data?.categoryIds || []) };
}

function welcomePublicCampaign(row) {
  if (!row) return null;
  const { greeting, title, description, submit, banner, button, terms, frequency, delay, motion, type, value } = row.data || {};
  return {
    id: row.id, greeting, title, description, submit, banner, button, terms, frequency, delay, motion, type, value,
    endsAt: ms(row.ends_at), hasEligibleProducts: !!row.eligible,
  };
}

async function welcomePublic(env, credential, contact) {
  const [active, issue] = await Promise.all([welcomeActive(env), recoverWelcome(env, credential)]);
  return {
    campaign: welcomePublicCampaign(active),
    issue: welcomePublicIssue(issue, contact),
    assistance: contact ? 'https://wa.me/' + contact : '',
  };
}

function welcomeNewCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return 'F3D-' + Array.from(bytes, (byte) => welcomeAlphabet[byte % welcomeAlphabet.length]).join('');
}

async function purgeWelcomeSessions(env) {
  const now = iso(Date.now());
  const sessions = await sbDelete(env, 'welcome_sessions', `expires_at=lte.${now}`);
  const keys = await sbDelete(env, 'welcome_recovery', `expires_at=lte.${now}`);
  return { sessions: sessions.length, keys: keys.length };
}

async function enrollWelcome(env, input, phone, credential, contact) {
  await purgeWelcomeSessions(env);
  const existing = await recoverWelcome(env, credential);
  if (existing && existing.phone !== phone) throw new HttpError(409, 'Já há um cadastro neste navegador. Fale com o atendimento para obter ajuda.');
  if (existing?.campaign_id === input.campaignId) return { issue: welcomePublicIssue(existing, contact) };

  const campaign = await welcomeActive(env);
  if (!campaign || campaign.id !== input.campaignId) throw new HttpError(409, 'A campanha mudou ou foi encerrada. Abra a chamada novamente.');
  const config = campaign.data || {};
  const categories = await sbSelect(env, 'categories', `select=id,name&id=in.(${(config.categoryIds || []).map(enc).join(',')})&order=name.asc`);
  if (!categories.length) throw new HttpError(409, 'O benefício está indisponível no momento. Fale com o atendimento.');
  const snapshot = { ...config, categoryIds: categories.map((row) => row.id), categories: categories.map((row) => row.name) };
  const source = welcomeSources.includes(input.source) ? input.source : 'botao';
  const now = Date.now();
  const secret = token();
  const hash = await digest(secret);

  // Cliente já comprou antes? (pedido confirmado sem cupom com o mesmo telefone)
  const priorOrders = await sbSelect(env, 'orders', `select=id&customer_phone=eq.${phone}&welcome_issue_id=is.null&status=in.(${welcomeCommitted.join(',')})&limit=1`);
  let customer = await sbSelectOne(env, 'welcome_customers', `select=*&phone=eq.${phone}`);
  if (customer?.first_purchase === 'previous' || priorOrders.length) {
    throw new HttpError(409, 'Não foi possível recuperar o benefício neste navegador. Se você já se cadastrou, fale com o atendimento.');
  }
  if (!customer) {
    const [created] = await sbInsert(env, 'welcome_customers', {
      phone, name: '', notes: '', marketing: input.marketing === true, preference_at: iso(now),
      preference_version: welcomeConsent, revision: 1, first_purchase: 'pending',
    });
    customer = created;
  }
  const existingIssue = await sbSelectOne(env, 'welcome_issues', `select=*&customer_id=eq.${customer.id}&campaign_id=eq.${campaign.id}`);
  if (existingIssue) {
    const flags = await welcomeIssueFlags(env, customer.id, phone);
    return { issue: welcomePublicIssue({ ...existingIssue, ...flags }, contact) };
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = welcomeNewCode();
    const clashCoupon = await sbSelectOne(env, 'coupons', `select=id&code=eq.${code}`);
    const clashIssue = await sbSelectOne(env, 'welcome_issues', `select=id&code=eq.${code}`);
    if (clashCoupon || clashIssue) continue;
    const issueId = crypto.randomUUID();
    await sbInsert(env, 'welcome_issues', {
      id: issueId, customer_id: customer.id, campaign_id: campaign.id, code, snapshot, source,
      issued_at: iso(now), expires_at: iso(now + config.validDays * DAY_MS),
    }, { returning: false });
    await sbInsert(env, 'welcome_sessions', { hash, issue_id: issueId, expires_at: iso(now + welcomeCookieDays * DAY_MS) }, { returning: false });
    await sbUpdate(env, 'welcome_customers', `id=eq.${customer.id}`, {
      marketing: input.marketing === true, preference_at: iso(now), preference_version: welcomeConsent, revision: (customer.revision || 1) + 1,
    });
    await sbInsert(env, 'welcome_events', {
      id: crypto.randomUUID(), customer_id: customer.id, campaign_id: campaign.id, admin_id: null, admin_email: null,
      action: 'enroll', created_at: iso(now), details: { marketing: input.marketing === true, preferenceVersion: welcomeConsent, source },
    }, { returning: false });
    const issued = await recoverWelcome(env, secret);
    return { issue: welcomePublicIssue(issued, contact), secret };
  }
  throw new HttpError(409, 'Não foi possível recuperar o benefício neste navegador. Se você já se cadastrou, fale com o atendimento.');
}

async function assessWelcomeCoupon(env, code, phone, review) {
  if (!code || !review.valid || !WELCOME_CODE_PATTERN.test(code)) return false;
  const row = await sbSelectOne(env, 'welcome_issues', `select=*&code=eq.${code}`);
  if (!row) return false;
  const customer = await sbSelectOne(env, 'welcome_customers', `select=phone,verified_at,first_purchase&id=eq.${row.customer_id}`);
  if (!customer) return false;
  const flags = await welcomeIssueFlags(env, row.customer_id, customer.phone);
  const full = { ...row, phone: customer.phone, verified_at: ms(customer.verified_at), first_purchase: customer.first_purchase, ...flags };
  const discountCents = phone && phone === customer.phone && welcomeStatus(full) === 'available'
    ? categoryDiscount(row.snapshot || {}, review.entries) : 0;
  if (discountCents > 0) {
    const quote = await digest(JSON.stringify(['welcome', row.id, phone, discountCents]));
    review.coupon = { kind: 'welcome', id: row.id, code: row.code, discountCents, quote, phone };
  } else {
    review.couponError = 'Confira o WhatsApp do cadastro e as condições do cupom individual.';
  }
  return true;
}

async function searchWelcome(env, input) {
  const query = clean(input.query, 40, 'Busca');
  const campaignId = input.campaignId ? id(input.campaignId) : null;
  const status = input.status || '';
  if (!['', 'available', 'used', 'expired', 'revoked', 'ineligible'].includes(status)) invalid('Confira a situação selecionada.');
  const from = orderDate(input.from, 'Data inicial');
  const to = orderDate(input.to, 'Data final');
  if (from && to && from > to) invalid('Confira o período informado.');
  const fromTime = from ? recifeInstant(from + 'T00:00') : null;
  const toTime = to ? recifeInstant(to + 'T23:59') + 60000 : null;
  const offset = Math.max(0, Math.min(1000000, Number.isSafeInteger(input.offset) ? input.offset : 0));
  const now = Date.now();
  const issues = await sbSelect(env, 'welcome_issues', 'select=*&order=issued_at.desc,id.desc&limit=1000');
  const [customers, campaigns, redemptions, committedOrders] = await Promise.all([
    sbSelect(env, 'welcome_customers', 'select=*&limit=5000'),
    sbSelect(env, 'welcome_campaigns', 'select=id,data&limit=100'),
    sbSelect(env, 'welcome_redemptions', 'select=customer_id&restored_at=is.null&limit=5000'),
    sbSelect(env, 'orders', `select=customer_phone&welcome_issue_id=is.null&status=in.(${welcomeCommitted.join(',')})&limit=5000`),
  ]);
  const customerById = new Map(customers.map((c) => [c.id, c]));
  const campaignById = new Map(campaigns.map((c) => [c.id, c]));
  const redeemedCustomers = new Set(redemptions.map((r) => r.customer_id));
  const purchasedPhones = new Set(committedOrders.map((o) => o.customer_phone));
  const rows = [];
  for (const issue of issues) {
    const customer = customerById.get(issue.customer_id);
    const campaign = campaignById.get(issue.campaign_id);
    if (!customer) continue;
    const purchased = customer.first_purchase === 'previous' || redeemedCustomers.has(customer.id) || purchasedPhones.has(customer.phone);
    const flags = { purchased, redeemed: redeemedCustomers.has(customer.id) };
    const row = {
      ...issue, phone: customer.phone, name: customer.name, notes: customer.notes, marketing: !!customer.marketing,
      preference_at: ms(customer.preference_at), preference_version: customer.preference_version, revision: customer.revision,
      verified_at: ms(customer.verified_at), first_purchase: customer.first_purchase,
      campaign_name: campaign?.data?.name || '', issued_at: ms(issue.issued_at), expires_at: ms(issue.expires_at),
      revoked_at: ms(issue.revoked_at), purchased: flags.purchased, redeemed: flags.redeemed,
    };
    row.status = welcomeStatus(row, now);
    const digits = query.replace(/\D/g, '');
    const matchesQuery = query === '' || row.code.toLowerCase().includes(query.toLowerCase())
      || (digits !== '' && /^\+?[\d ()-]+$/.test(query) && customer.phone.includes(digits));
    if (!matchesQuery) continue;
    if (campaignId && issue.campaign_id !== campaignId) continue;
    if (fromTime !== null && ms(issue.issued_at) < fromTime) continue;
    if (toTime !== null && ms(issue.issued_at) >= toTime) continue;
    if (status && row.status !== status) continue;
    rows.push(row);
  }
  const page = rows.slice(offset, offset + 30);
  return { rows: page.map(({ snapshot, ...row }) => row), more: rows.length > offset + 30 };
}

async function welcomeDetails(env, issueId) {
  const issue = await sbSelectOne(env, 'welcome_issues', `select=*&id=eq.${issueId}`);
  if (!issue) throw new HttpError(404, 'Cadastro não encontrado.');
  const customer = await sbSelectOne(env, 'welcome_customers', `select=*&id=eq.${issue.customer_id}`);
  const campaign = await sbSelectOne(env, 'welcome_campaigns', `select=data&id=eq.${issue.campaign_id}`);
  const flags = await welcomeIssueFlags(env, customer.id, customer.phone);
  const orders = await sbSelect(env, 'orders', 'select=id,reference,status,created_at,welcome_issue_id,customer_phone&order=created_at.desc&limit=100');
  const relatedOrders = [];
  for (const order of orders) {
    if (order.welcome_issue_id !== issueId && order.customer_phone !== customer.phone) continue;
    const redemption = await sbSelectOne(env, 'welcome_redemptions', `select=id&order_id=eq.${order.id}&restored_at=is.null`);
    relatedOrders.push({ id: order.id, reference: order.reference, status: order.status, created_at: ms(order.created_at), redemption: redemption?.id || null });
  }
  const events = await sbSelect(env, 'welcome_events', `select=action,admin_email,created_at,details&customer_id=eq.${customer.id}&order=created_at.desc,id.desc&limit=100`);
  const row = {
    ...issue, phone: customer.phone, name: customer.name, notes: customer.notes, marketing: !!customer.marketing,
    preference_at: ms(customer.preference_at), preference_version: customer.preference_version, revision: customer.revision,
    verified_at: ms(customer.verified_at), first_purchase: customer.first_purchase,
    campaign_name: campaign?.data?.name || '', issued_at: ms(issue.issued_at), expires_at: ms(issue.expires_at),
    revoked_at: ms(issue.revoked_at), purchased: flags.purchased, redeemed: flags.redeemed,
  };
  row.status = welcomeStatus(row);
  return {
    ...row, snapshot: issue.snapshot || {},
    orders: relatedOrders,
    events: events.map((event) => ({ ...event, created_at: ms(event.created_at) })),
  };
}

async function changeWelcomeCustomer(env, admin, issueId, action, input) {
  const issue = await sbSelectOne(env, 'welcome_issues', `select=*&id=eq.${issueId}`);
  if (!issue) throw new HttpError(404, 'Cadastro não encontrado.');
  const customer = await sbSelectOne(env, 'welcome_customers', `select=*&id=eq.${issue.customer_id}`);
  const row = {
    id: issue.id, customer_id: customer.id, campaign_id: issue.campaign_id, revoked_at: issue.revoked_at,
    phone: customer.phone, name: customer.name, notes: customer.notes, marketing: !!customer.marketing,
    verified_at: customer.verified_at, revision: customer.revision, first_purchase: customer.first_purchase,
  };
  const now = Date.now();
  const eventId = crypto.randomUUID();
  let details = {};
  let eventAction = action;

  if (action === 'first-purchase') {
    if (input.revision !== row.revision || !row.verified_at) throw new HttpError(409, 'Reabra o cadastro e confira o WhatsApp antes de consultar o histórico.');
    if (!['eligible', 'previous'].includes(input.decision)) invalid('Selecione o resultado da consulta.');
    const reason = clean(input.reason, 600, 'Como o histórico foi conferido', true);
    const reference = clean(input.previousReference, 20, 'Referência do pedido').toUpperCase();
    let previousOrder = null;
    if (reference) {
      if (!/^F3D-\d{8}-[A-Z0-9]{6}$/.test(reference)) invalid('Confira a referência do pedido anterior.');
      const oldOrder = await sbSelectOne(env, 'orders', `select=id,status,welcome_issue_id,customer_phone&reference=eq.${reference}`);
      if (!oldOrder) throw new HttpError(404, 'Pedido anterior não encontrado.');
      previousOrder = oldOrder.id;
    }
    if (previousOrder && input.decision !== 'previous') invalid('Vincule pedidos anteriores somente ao registrar uma compra anterior.');
    if (previousOrder) {
      const oldOrder = await sbSelectOne(env, 'orders', `select=status,welcome_issue_id,customer_phone&id=eq.${previousOrder}`);
      if (!oldOrder || oldOrder.welcome_issue_id || !welcomeCommitted.includes(oldOrder.status)
          || (oldOrder.customer_phone && oldOrder.customer_phone !== row.phone)) {
        throw new HttpError(409, 'A alteração não está disponível. Confira o cadastro, o número e a situação do pedido.');
      }
      await sbUpdate(env, 'orders', `id=eq.${previousOrder}`, { customer_phone: row.phone });
    }
    const updated = await sbUpdate(env, 'welcome_customers', `id=eq.${row.customer_id}&revision=eq.${row.revision}&verified_at=not.is.null`, {
      first_purchase: input.decision, revision: row.revision + 1, change_id: eventId,
    });
    if (!updated.length) throw new HttpError(409, 'A alteração não está disponível. Confira o cadastro, o número e a situação do pedido.');
    details = { decision: input.decision, reason, ...(previousOrder ? { previousOrder } : {}) };
    eventAction = 'first-purchase';
  } else if (action === 'edit' || action === 'verify' || action === 'withdraw') {
    if (input.revision !== row.revision) throw new HttpError(409, 'O cadastro mudou. Abra os detalhes novamente.');
    const phone = action === 'edit' ? welcomePhone(input.phone, true) : row.phone;
    const name = action === 'edit' ? clean(input.name, 100, 'Nome') : row.name;
    const notes = action === 'edit' ? clean(input.notes, 1500, 'Observações internas') : row.notes;
    const newPhone = phone !== row.phone;
    const verifiedAt = action === 'verify' ? (row.verified_at || iso(now)) : (newPhone ? null : row.verified_at);
    const marketing = action === 'withdraw' || newPhone ? false : row.marketing;
    const preferenceChanged = newPhone || action === 'withdraw';
    if (newPhone) {
      const clash = await sbSelectOne(env, 'welcome_customers', `select=id&phone=eq.${phone}`);
      if (clash && clash.id !== row.customer_id) throw new HttpError(409, 'A alteração não está disponível. Confira o cadastro, o número e a situação do pedido.');
      const redemption = await sbSelectOne(env, 'welcome_redemptions', `select=id&customer_id=eq.${row.customer_id}&restored_at=is.null`);
      if (redemption) throw new HttpError(409, 'A alteração não está disponível. Confira o cadastro, o número e a situação do pedido.');
      const otherOrders = await sbSelect(env, 'orders', `select=id&customer_phone=in.(${row.phone},${phone})&welcome_issue_id=is.null&limit=1`);
      if (otherOrders.length) throw new HttpError(409, 'A alteração não está disponível. Confira o cadastro, o número e a situação do pedido.');
    }
    const patch = {
      phone, name, notes, verified_at: verifiedAt, marketing,
      first_purchase: newPhone ? 'pending' : row.first_purchase,
      revision: row.revision + 1, change_id: eventId,
    };
    if (preferenceChanged) {
      patch.preference_at = iso(now);
      patch.preference_version = welcomeConsent;
    }
    const updated = await sbUpdate(env, 'welcome_customers', `id=eq.${row.customer_id}&revision=eq.${row.revision}`, patch);
    if (!updated.length) throw new HttpError(409, 'A alteração não está disponível. Confira o cadastro, o número e a situação do pedido.');
    if (action === 'edit') {
      details = { phoneCorrected: newPhone, nameChanged: name !== row.name, notesChanged: notes !== row.notes };
      if (newPhone) {
        const issues = await sbSelect(env, 'welcome_issues', `select=id&customer_id=eq.${row.customer_id}`);
        for (const iss of issues) {
          await sbDelete(env, 'welcome_sessions', `issue_id=eq.${iss.id}`);
          await sbDelete(env, 'welcome_recovery', `issue_id=eq.${iss.id}`);
        }
        const openOrders = await sbSelect(env, 'orders', `select=id&welcome_issue_id=in.(${issues.map((i) => i.id).join(',')})&status=in.(registered,handling,awaiting_approval)`);
        for (const ord of openOrders) {
          await sbUpdate(env, 'orders', `id=eq.${ord.id}`, { status: 'cancelled', status_changed_at: iso(now) });
        }
      }
    }
    if (action === 'withdraw') details = { preferenceVersion: welcomeConsent };
    eventAction = action;
  } else if (action === 'revoke') {
    const reason = clean(input.reason, 280, 'Motivo', true);
    if (row.revoked_at) throw new HttpError(409, 'A alteração não está disponível. Confira o cadastro, o número e a situação do pedido.');
    const redemption = await sbSelectOne(env, 'welcome_redemptions', `select=id&issue_id=eq.${issueId}&restored_at=is.null`);
    if (redemption) throw new HttpError(409, 'A alteração não está disponível. Confira o cadastro, o número e a situação do pedido.');
    const updated = await sbUpdate(env, 'welcome_issues', `id=eq.${issueId}&revoked_at=is.null`, { revoked_at: iso(now), change_id: eventId });
    if (!updated.length) throw new HttpError(409, 'A alteração não está disponível. Confira o cadastro, o número e a situação do pedido.');
    details = { reason };
  } else if (action === 'restore') {
    const reason = clean(input.reason, 280, 'Motivo', true);
    const redemptionId = id(input.redemptionId);
    const redemption = await sbSelectOne(env, 'welcome_redemptions', `select=*&id=eq.${redemptionId}&issue_id=eq.${issueId}&restored_at=is.null`);
    if (!redemption) throw new HttpError(409, 'A alteração não está disponível. Confira o cadastro, o número e a situação do pedido.');
    const order = await sbSelectOne(env, 'orders', `select=status&id=eq.${redemption.order_id}`);
    if (!order || order.status !== 'cancelled' || row.revoked_at || ms(issue.expires_at) <= now) {
      throw new HttpError(409, 'A alteração não está disponível. Confira o cadastro, o número e a situação do pedido.');
    }
    await sbUpdate(env, 'welcome_redemptions', `id=eq.${redemptionId}`, { restored_at: iso(now), restoration_id: eventId });
    details = { reason, redemptionId };
  } else {
    throw new HttpError(404, 'Operação não encontrada.');
  }
  await sbInsert(env, 'welcome_events', {
    id: eventId, customer_id: row.customer_id, campaign_id: row.campaign_id, admin_id: admin.id, admin_email: admin.email,
    action: eventAction, created_at: iso(now), details,
  }, { returning: false });
  return welcomeDetails(env, issueId);
}

async function updateWelcomeOrder(env, admin, orderId, edit) {
  if (edit.revoke || !['confirmed', 'production', 'ready', 'completed'].includes(edit.status)) return false;
  const order = await sbSelectOne(env, 'orders', `select=*&id=eq.${orderId}`);
  if (!order?.welcome_issue_id) return false;
  const now = Date.now();
  const { status, expectedStatus, productionDue, trackingNote } = edit;
  if (status === 'confirmed') {
    const issue = await sbSelectOne(env, 'welcome_issues', `select=*&id=eq.${order.welcome_issue_id}`);
    const customer = await sbSelectOne(env, 'welcome_customers', `select=*&id=eq.${issue?.customer_id}`);
    const flags = customer ? await welcomeIssueFlags(env, customer.id, customer.phone) : { purchased: true, redeemed: false };
    const existingRedemption = await sbSelectOne(env, 'welcome_redemptions', `select=id&order_id=eq.${orderId}&restored_at=is.null`);
    const ok = issue && customer && order.status !== 'cancelled'
      && (expectedStatus == null || order.status === expectedStatus)
      && customer.phone === order.customer_phone && customer.verified_at
      && customer.first_purchase === 'eligible' && !issue.revoked_at && ms(issue.expires_at) > now
      && !flags.purchased && !existingRedemption;
    if (!ok) {
      throw new HttpError(409, 'Confira o número e registre a decisão de primeira compra em Cadastros. O cupom precisa estar válido e sem uso. Se a etapa mudou, atualize o pedido.');
    }
    const redemptionId = crypto.randomUUID();
    await sbInsert(env, 'welcome_redemptions', {
      id: redemptionId, issue_id: issue.id, customer_id: customer.id, order_id: orderId, redeemed_at: iso(now),
    }, { returning: false });
    await sbInsert(env, 'welcome_events', {
      id: crypto.randomUUID(), customer_id: customer.id, campaign_id: issue.campaign_id, admin_id: admin.id, admin_email: admin.email,
      action: 'redeem', created_at: iso(now), details: { orderId },
    }, { returning: false });
  }
  const redemption = await sbSelectOne(env, 'welcome_redemptions', `select=id&order_id=eq.${orderId}&restored_at=is.null`);
  if (!redemption) {
    throw new HttpError(409, status === 'confirmed'
      ? 'Confira o número e registre a decisão de primeira compra em Cadastros. O cupom precisa estar válido e sem uso. Se a etapa mudou, atualize o pedido.'
      : 'Confirme o pedido com cupom individual antes de avançar para esta etapa.');
  }
  const patch = { status };
  if (order.status !== status) patch.status_changed_at = iso(now);
  if (productionDue !== undefined) patch.production_due = productionDue || null;
  if (trackingNote !== undefined && trackingNote !== null) patch.tracking_note = trackingNote;
  await sbUpdate(env, 'orders', `id=eq.${orderId}`, patch);
  return true;
}

async function createWelcomeRecovery(env, admin, issueId) {
  const secret = token(12);
  const now = Date.now();
  const hash = await digest(secret);
  const issue = await sbSelectOne(env, 'welcome_issues', `select=*&id=eq.${issueId}`);
  if (!issue) throw new HttpError(404, 'Cadastro não encontrado.');
  const customer = await sbSelectOne(env, 'welcome_customers', `select=verified_at&id=eq.${issue.customer_id}`);
  if (!customer?.verified_at || issue.revoked_at) throw new HttpError(409, 'Confira o número com o atendimento antes de gerar a chave.');
  await sbInsert(env, 'welcome_recovery', { hash, issue_id: issueId, expires_at: iso(now + 10 * 60000) }, { onConflict: 'issue_id', returning: false });
  await sbInsert(env, 'welcome_events', {
    id: crypto.randomUUID(), customer_id: issue.customer_id, campaign_id: issue.campaign_id, admin_id: admin.id, admin_email: admin.email,
    action: 'recovery', created_at: iso(now), details: {},
  }, { returning: false });
  return { secret };
}

async function redeemWelcomeRecovery(env, key, contact) {
  const error = () => new HttpError(409, 'A chave de recuperação está inválida ou vencida. Solicite outra ao atendimento.');
  if (typeof key !== 'string' || !/^[a-f0-9]{24}$/.test(key.toLowerCase().trim())) throw error();
  const lookup = await digest(key.toLowerCase().trim());
  const secret = token();
  const hash = await digest(secret);
  const now = Date.now();
  const recovery = await sbSelectOne(env, 'welcome_recovery', `select=issue_id,expires_at&hash=eq.${lookup}`);
  if (!recovery || ms(recovery.expires_at) <= now) throw error();
  await sbInsert(env, 'welcome_sessions', { hash, issue_id: recovery.issue_id, expires_at: iso(now + welcomeCookieDays * DAY_MS) }, { returning: false });
  await sbDelete(env, 'welcome_recovery', `hash=eq.${lookup}`);
  return { secret, issue: welcomePublicIssue(await recoverWelcome(env, secret), contact) };
}

async function welcomeAdministration(request, env, admin, path) {
  const [, area, key, action] = path;
  const method = request.method;
  if (area === 'manutencao' && path.length === 2 && method === 'POST') {
    return json(await purgeWelcomeSessions(env));
  }
  if (area === 'campanhas' && path.length === 2) {
    if (method === 'GET') return json(await welcomeCampaigns(env));
    if (method === 'POST') return json(await saveWelcomeCampaign(env, admin, await payload(request), null), 201);
  }
  if (area === 'campanhas' && path.length === 3 && method === 'PUT') {
    return json(await saveWelcomeCampaign(env, admin, await payload(request), id(key)));
  }
  if (area === 'buscar' && path.length === 2 && method === 'POST') return json(await searchWelcome(env, await payload(request)));
  if (area === 'cliente' && path.length === 3 && method === 'GET') return json(await welcomeDetails(env, id(key)));
  if (area === 'cliente' && path.length === 4 && method === 'POST') {
    if (action === 'recovery') {
      await limitAttempt(env, 'welcome-admin-recovery:' + admin.id, 20);
      return json(await createWelcomeRecovery(env, admin, id(key)));
    }
    return json(await changeWelcomeCustomer(env, admin, id(key), action, await payload(request)));
  }
  throw new HttpError(404, 'Operação não encontrada.');
}

async function welcomeRoute(request, env) {
  const credential = parseCookies(request)[WELCOME_COOKIE];
  const { whatsapp } = await readPublicSettings(env);
  if (request.method === 'GET') {
    return json(await welcomePublic(env, credential, whatsapp));
  }
  const input = await payload(request);
  await limitAttempt(env, 'welcome-ip:' + remoteIp(request), 25);
  let result;
  if (new URL(request.url).pathname.endsWith('/recuperar')) {
    result = await redeemWelcomeRecovery(env, input.key, whatsapp);
  } else {
    const phone = welcomePhone(input.phone, true);
    await limitAttempt(env, 'welcome-phone:' + await digest('welcome:' + phone), 8);
    result = await enrollWelcome(env, input, phone, credential, whatsapp);
  }
  const { issue, secret } = result;
  const secure = appOrigin(request, env).startsWith('https:') ? '; Secure' : '';
  const headers = secret ? { 'Set-Cookie': WELCOME_COOKIE + '=' + secret + '; Path=/api/boas-vindas; HttpOnly; SameSite=Strict; Max-Age=34560000' + secure } : {};
  return json({ issue }, secret ? 201 : 200, headers);
}

// ---------------------------------------------------------------------------
// Registro de pedidos — POST /api/orders (vitrine atual)
// Mantém o comportamento já em produção; acrescenta a validação de cupom
// (regular ou de boas-vindas) quando a sacola informa um código.
// ---------------------------------------------------------------------------
function orderReference() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `F3D-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${Math.random()
    .toString(36)
    .slice(2, 8)
    .toUpperCase()}`;
}

async function assessBagCoupon(env, items, couponCode, phone) {
  // Monta as linhas de revisão a partir do catálogo (para o cálculo do desconto).
  const codes = [...new Set(items.map((i) => i.code))];
  const dbItems = await sbSelect(env, 'items', `select=code,category_id,state,demo,data&code=in.(${codes.map(enc).join(',')})`);
  const byCode = new Map(dbItems.map((row) => [row.code, row]));
  const entries = items.map((line) => {
    const row = byCode.get(line.code);
    const data = row?.data || {};
    return {
      item: {
        kind: data.kind || 'product', categoryId: row?.category_id || null,
        priceMode: data.priceMode || 'fixed', demo: !!row?.demo,
      },
      subtotal: line.quantity * line.unitCents,
    };
  });
  const review = { valid: true, entries };
  if (WELCOME_CODE_PATTERN.test(couponCode)) {
    await assessWelcomeCoupon(env, couponCode, phone, review);
  } else {
    await assessCoupon(env, couponCode, review);
  }
  if (review.couponError) throw new HttpError(409, review.couponError);
  return review.coupon || null;
}

async function handleOrder(request, env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    return json(
      {
        error: 'orders_unavailable',
        message: 'O registro de pedidos ainda não está configurado (falta SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY na Cloudflare). O pedido pode seguir direto pelo WhatsApp.',
      },
      503
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'invalid_json', message: 'Corpo do pedido inválido.' }, 400);
  }

  const items = Array.isArray(body?.items) ? body.items : [];
  const phone = typeof body?.phone === 'string' ? body.phone.trim().slice(0, 30) : '';
  const name = typeof body?.name === 'string' ? body.name.trim().slice(0, 120) : '';
  const notes = typeof body?.notes === 'string' ? body.notes.trim().slice(0, 500) : '';
  const couponCode = typeof body?.couponCode === 'string' ? body.couponCode.trim().toUpperCase() : '';

  if (items.length === 0 || items.length > 50) {
    return json({ error: 'empty_order', message: 'A sacola está vazia.' }, 400);
  }
  for (const item of items) {
    if (
      typeof item?.code !== 'string' ||
      !/^F3D-\d{2}$/.test(item.code) ||
      !Number.isInteger(item.quantity) ||
      item.quantity < 1 ||
      item.quantity > 99 ||
      !Number.isInteger(item.unitCents) ||
      item.unitCents < 0
    ) {
      return json({ error: 'invalid_item', message: 'Há um item inválido na sacola.' }, 400);
    }
  }

  // Cupom informado: valida contra o catálogo; erro de cupom devolve 409.
  let coupon = null;
  let normPhone = null;
  if (couponCode) {
    try { normPhone = welcomePhone(phone); } catch { normPhone = null; }
    try {
      coupon = await assessBagCoupon(env, items, couponCode, normPhone);
    } catch (error) {
      if (error instanceof HttpError && error.status === 409) {
        return json({ message: error.message, couponChanged: true }, 409);
      }
      console.error('Validação de cupom falhou (pedido segue sem desconto)', error);
    }
  }

  const totalCents = items.reduce((sum, i) => sum + i.quantity * i.unitCents, 0);
  const ref = orderReference();
  const tokenValue = token(24);
  const idempotencyKey = crypto.randomUUID();
  const data = {
    items, customer: { name, phone }, notes, totalCents, source: 'vitrine-cloudflare',
    ...(coupon ? { coupon: { code: coupon.code, discountCents: coupon.discountCents } } : {}),
  };
  const order = {
    reference: ref,
    token: tokenValue,
    idempotency_key: idempotencyKey,
    request_hash: await digest(JSON.stringify(data)),
    data,
    public_data: { items: items.map(({ code, quantity }) => ({ code, quantity })), totalCents },
    status: 'registered',
    expires_at: new Date(Date.now() + 30 * DAY_MS).toISOString(),
    customer_phone: phone || null,
    customer_name: name,
    notes,
    total_cents: totalCents,
  };

  const base = env.SUPABASE_URL.replace(/\/$/, '');
  const headers = {
    apikey: env.SUPABASE_SERVICE_ROLE_KEY,
    authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    'content-type': 'application/json',
    prefer: 'return=representation',
  };

  const res = await fetch(`${base}/rest/v1/orders`, {
    method: 'POST',
    headers,
    body: JSON.stringify(order),
  });
  if (!res.ok) {
    const detail = await res.text();
    console.error('Supabase orders insert falhou', res.status, detail.slice(0, 500));
    return json({ error: 'supabase_error', message: 'Não foi possível registrar o pedido agora. Tente pelo WhatsApp.' }, 502);
  }
  const [saved] = await res.json();

  const orderItems = items.map((i) => ({
    order_id: saved.id,
    item_code: i.code,
    item_name: i.name || i.code,
    quantity: i.quantity,
    unit_cents: i.unitCents,
    total_cents: i.quantity * i.unitCents,
  }));
  await fetch(`${base}/rest/v1/order_items`, {
    method: 'POST',
    headers,
    body: JSON.stringify(orderItems),
  });

  if (coupon) {
    // Registra o uso do cupom regular (o de boas-vindas é confirmado pelo admin).
    if (coupon.kind !== 'welcome') {
      await sbInsert(env, 'coupon_uses', {
        order_id: saved.id, coupon_id: coupon.id, code: coupon.code, discount_cents: coupon.discountCents,
      }, { returning: false }).catch((e) => console.error('coupon_uses falhou', e));
    } else {
      await sbUpdate(env, 'orders', `id=eq.${saved.id}`, { welcome_issue_id: coupon.id, customer_phone: normPhone })
        .catch((e) => console.error('welcome_issue_id falhou', e));
    }
  }

  return json({ id: saved.id, reference: ref, token: tokenValue, totalCents, ...(coupon ? { coupon: { code: coupon.code, discountCents: coupon.discountCents } } : {}) }, 201);
}

// ---------------------------------------------------------------------------
// Administração: /api/admin/*
// ---------------------------------------------------------------------------
async function administration(request, env, url, path) {
  const method = request.method;
  const admin = await requireAdmin(env, request);
  if (!path.length && method === 'GET') {
    return json({ ...await adminData(env), settings: await readSettings(env), email: admin.email });
  }
  if (path[0] === 'cadastros') return welcomeAdministration(request, env, admin, path);
  if (path[0] === 'fotos' && method === 'POST' && path.length === 1) return uploadItemPhoto(request, env);
  if (path[0] === 'fotos-hero' && path.length <= 2) return heroAdministration(request, env, path[1], admin);
  if (path[0] === 'faixa-avisos' && path.length <= 2) return announcementAdministration(request, env, path[1]);
  if (path[0] === 'configuracoes' && path.length === 1 && method === 'PUT') {
    const input = await payload(request);
    const legacy = await readSettings(env);
    const settings = normalizeSettings({ ...input, announcement: legacy.announcement, hero: legacy.hero, heroGallery: legacy.heroGallery });
    await assertPhotos(env, [settings.logo, settings.favicon]);
    await saveSettings(env, settings);
    return json({ ok: true });
  }
  if (path[0] === 'categorias' && path.length <= 2) {
    if (method === 'DELETE' && path[1]) await deleteCategory(env, id(path[1]));
    else if (method === 'POST' && !path[1] || method === 'PUT' && path[1]) {
      await saveCategory(env, normalizeCategory(await payload(request)), path[1] && id(path[1]));
    } else throw new HttpError(405, 'Operação indisponível.');
    return json({ ok: true });
  }
  if (path[0] === 'itens') {
    if (method === 'PATCH' && path.length === 2) {
      const data = await payload(request);
      if (!['draft', 'published', 'archived'].includes(data.state)) invalid('Selecione o estado do cadastro.');
      await changeItemState(env, id(path[1]), data.state);
      return json({ ok: true });
    }
    if (method === 'POST' && path.length === 1 || method === 'PUT' && path.length === 2) {
      const item = normalizeItem(await payload(request));
      await assertPhotos(env, item.photos);
      const itemId = await saveItem(env, item, path[1] && id(path[1]));
      return json({ id: itemId }, path[1] ? 200 : 201);
    }
  }
  if (path[0] === 'popups') {
    const offset = Math.max(0, Math.min(3000000, parseInt(url.searchParams.get('offset'), 10) || 0));
    const photos = (images) => assertPhotos(env, images);
    if (path.length === 1 && method === 'GET') return json(await adminPromotions(env, offset));
    if (path.length === 1 && method === 'POST') return json(await savePromotion(env, await payload(request), 'draft', null, photos), 201);
    if (path.length === 3) {
      const actions = method === 'PUT' ? { rascunho: 'draft', publicacao: 'publish' }
        : method === 'POST' ? { ativar: 'activate', desativar: 'deactivate', arquivar: 'archive', duplicar: 'duplicate', reapresentar: 'repeat' } : {};
      if (Object.hasOwn(actions, path[2])) {
        return json(await savePromotion(env, await payload(request), actions[path[2]], id(path[1]), photos), path[2] === 'duplicar' ? 201 : 200);
      }
    }
    throw new HttpError(404, 'Operação de campanha não encontrada.');
  }
  if (path[0] === 'cupons') {
    const offset = Math.max(0, Math.min(3000000, parseInt(url.searchParams.get('offset'), 10) || 0));
    if (path.length === 1 && method === 'GET') return json(await listCoupons(env, offset));
    if (path.length === 1 && method === 'POST') return json(await changeCoupon(env, admin, 'created', await payload(request)), 201);
    if (path.length === 2 && method === 'PUT') return json(await changeCoupon(env, admin, 'edited', await payload(request), id(path[1])));
    if (path.length === 3) {
      const action = path[2];
      if (method === 'GET' && ['historico', 'utilizacoes'].includes(action)) {
        return json(await couponHistory(env, id(path[1]), action, offset));
      }
      const operations = { ativar: 'activated', desativar: 'deactivated', arquivar: 'archived', duplicar: 'duplicated' };
      if (method === 'POST' && Object.hasOwn(operations, action)) {
        return json(await changeCoupon(env, admin, operations[action], await payload(request), id(path[1])), action === 'duplicar' ? 201 : 200);
      }
    }
    throw new HttpError(404, 'Operação de cupom não encontrada.');
  }
  if (path[0] === 'colecoes') {
    if (method === 'GET' && path.length === 1) return json({ collections: await listCollections(env, { admin: true }) });
    if (method === 'POST' && path.length === 1) return json(await saveCollection(env, await payload(request)), 201);
    if (method === 'PUT' && path.length === 2) return json(await saveCollection(env, await payload(request), id(path[1])));
  }
  if (path[0] === 'agenda' && method === 'GET' && path.length === 1) {
    const today = couponDay();
    const month = url.searchParams.get('mes') || today.slice(0, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) invalid('Informe um mês válido para a agenda.');
    return json(await productionAgenda(env, month, today));
  }
  if (path[0] === 'pre-ordens') {
    if (method === 'GET' && path.length === 1) {
      const offset = Math.max(0, Math.min(3000000, parseInt(url.searchParams.get('offset'), 10) || 0));
      return json(await orderList(env, offset));
    }
    if (method === 'GET' && path.length === 2) return json(await adminOrder(env, id(path[1])));
    if (method === 'PATCH' && path.length === 2) {
      const edit = await payload(request);
      if (edit.revoke !== true && !Object.hasOwn(STAGES, edit.status)) invalid('Selecione o status do atendimento.');
      if (edit.expectedStatus != null && !Object.hasOwn(STAGES, edit.expectedStatus)) invalid('Confira o status atual do atendimento.');
      const orderId = id(path[1]);
      const update = edit.revoke === true ? { revoke: true } : {
        status: edit.status,
        expectedStatus: edit.expectedStatus ?? null,
        productionDue: Object.hasOwn(edit, 'productionDue') ? orderDate(edit.productionDue, 'prazo combinado') : undefined,
        trackingNote: Object.hasOwn(edit, 'trackingNote') ? clean(edit.trackingNote, 280, 'próxima etapa') : undefined,
      };
      if (!await updateWelcomeOrder(env, admin, orderId, update)) await updateOrder(env, orderId, update);
      return json({ ok: true });
    }
  }
  if (path[0] === 'demonstracao' && path.length === 1 && ['POST', 'DELETE'].includes(method)) {
    await demoData(env, method === 'POST');
    return json({ ok: true });
  }
  throw new HttpError(404, 'Operação não encontrada.');
}

// ---------------------------------------------------------------------------
// Vitrine pública
// ---------------------------------------------------------------------------
async function storefrontAnnouncement(env, settings) {
  const { published } = await readAnnouncement(env, settings);
  const [bar, welcome] = await Promise.all([
    announcementDisplay(env, published),
    welcomePublic(env, null, ''),
  ]);
  if (welcome.campaign?.banner) {
    const { banner, endsAt } = welcome.campaign;
    bar.messages.push({ text: banner, href: '/#boas-vindas', endsAt });
    if (endsAt && (!bar.nextChangeAt || endsAt < bar.nextChangeAt)) bar.nextChangeAt = endsAt;
  }
  return renderAnnouncement(bar);
}

async function sharedOrder(env, summaryToken) {
  const row = await sbSelectOne(env, 'orders', `select=*&token=eq.${summaryToken}`);
  if (!row || row.revoked_at || ms(row.expires_at) <= Date.now()) return null;
  const data = row.public_data || {};
  return {
    ...data,
    tracking: {
      status: STAGES[row.status] ?? STAGES.registered, dueDate: row.production_due, nextStep: row.tracking_note || '',
    },
  };
}

async function serveMidiaOrigin(request, env, photoId) {
  const url = new URL(request.url);
  const size = url.searchParams.get('size');
  const variant = size === 'card' ? photoId + '-card' : size === 'hero' ? photoId + '-hero' : photoId;
  let file = await storageGet(env, variant);
  if (!file && variant !== photoId) file = await storageGet(env, photoId);
  if (file) {
    return answer(file.body, 200, {
      'Content-Type': file.contentType || 'image/webp',
      'Cache-Control': 'public, max-age=31536000, immutable',
    });
  }
  // Fallback: fotos do seed do catálogo (ids das fotos em items.data.photos).
  const items = await sbSelect(env, 'items', 'select=data,origin_slug&limit=1000');
  for (const item of items) {
    const photos = item.data?.photos || [];
    if (photos.some((p) => p.id === photoId) && item.origin_slug) {
      const asset = await env.ASSETS.fetch(new Request(new URL(`/images/${item.origin_slug}.card.webp`, request.url)));
      if (asset.ok) {
        return answer(await asset.arrayBuffer(), 200, {
          'Content-Type': 'image/webp', 'Cache-Control': 'public, max-age=86400, immutable',
        });
      }
    }
  }
  throw new HttpError(404, 'Foto indisponível.');
}

// Fotos do /midia/ com cache na borda (Cache API): a primeira visita
// ainda busca no Storage/banco, mas as seguintes são servidas do cache do
// Cloudflare sem tocar no Supabase — é o que deixava o hero lento.
// O conteúdo é imutável por id (a resposta já carrega max-age de 1 ano),
// então não há risco de servir foto desatualizada.
async function serveMidia(request, env, photoId) {
  const useCache = request.method === 'GET' && typeof caches !== 'undefined';
  const cache = useCache ? caches.default : null;
  if (cache) {
    const hit = await cache.match(request);
    if (hit) return hit;
  }
  const res = await serveMidiaOrigin(request, env, photoId);
  if (cache && res.status === 200) {
    await cache.put(request, res.clone());
  }
  return res;
}

async function renderAdminPage(request, env) {
  // O shell do painel deve abrir mesmo se o Supabase estiver fora do ar:
  // nesse caso, usa os padrões FLAT3D e mostra a tela de login.
  let settings = { ...FLAT3D_DEFAULTS };
  try { settings = await readSettings(env); } catch (e) { console.error('renderAdminPage: configurações indisponíveis, usando padrões', e); }
  let admin = null;
  try { admin = await getSession(env, request); } catch (e) { console.error('renderAdminPage: sessão indisponível', e); }
  let setup = false;
  try { setup = !admin && typeof env.ADMIN_SETUP_KEY === 'string' && env.ADMIN_SETUP_KEY.length >= 32 && await firstAdmin(env); } catch (e) { console.error('renderAdminPage: verificação de primeiro acesso falhou', e); }
  const template = await env.ASSETS.fetch(new Request(new URL('/admin.html', request.url)));
  let html = await template.text();
  const logo = settings.logo;
  const wordmark = logo
    ? `<img class="brand-static" width="250" height="50" src="/midia/${escapeHtml(logo.id)}" alt="${escapeHtml(logo.alt)}" decoding="async">`
    : `<img class="brand-static" width="220" height="42" src="/logo-flat3d.png" alt="FLAT3D" decoding="async">`;
  const meta = [
    '<title>Painel | ' + escapeHtml(settings.brand) + '</title>',
    '<meta name="description" content="Painel administrativo da ' + escapeHtml(settings.brand) + '.">',
    '<meta name="theme-color" content="' + escapeHtml(settings.primary) + '">',
    '<meta name="robots" content="noindex,nofollow,noarchive">',
  ].join('\n  ');
  html = html
    .replace('{{META}}', meta)
    .replace('{{ADMIN}}', admin ? 'yes' : 'no')
    .replace('{{SETUP}}', setup ? 'yes' : 'no')
    .replace('{{FONT}}', escapeHtml(settings.font))
    .replace('{{STYLE}}', escapeHtml(siteStyle(settings)))
    .replace('{{BRAND}}', escapeHtml(settings.brand))
    .replace('{{WORDMARK}}', wordmark);
  return answer(html, 200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': secureHeaders['Content-Security-Policy'] + "; frame-src 'self'",
    'X-Robots-Tag': 'noindex, nofollow, noarchive',
  });
}

function privacyPage(settings) {
  return answer(`<!doctype html><html lang="pt-BR"><meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1"><title>Privacidade | ${escapeHtml(settings.brand)}</title>
      <script src="/theme-init.js"></script><link rel="stylesheet" href="/theme.css">
      <main class="wrap section"><h1>Privacidade</h1><h2>Campanha de primeira compra</h2>
      <p>Usamos o número informado para registrar, vincular e conferir o benefício e atender o pedido. O formato do número é validado no cadastro. A confirmação é feita pelo atendimento após conferir a conversa.</p>
      <p>Um cookie deste site pode recuperar o cupom neste navegador. Os registros da campanha, do cupom e do atendimento ficam disponíveis à administração da loja.</p>
      <p>Receber novidades pelo WhatsApp é opcional. Registramos a escolha, sua data e a versão do texto. Para retirar a preferência ou pedir ajuda com seu cadastro, fale com o atendimento da loja.</p>
      ${settings.whatsapp ? `<p><a href="https://wa.me/${escapeHtml(settings.whatsapp)}">Falar com o atendimento</a></p>` : ''}
      <p><a href="/#recuperar-cupom">Recuperar cupom com uma chave do atendimento</a></p>
      <p><a href="/">Voltar ao catálogo</a></p></main></html>`, 200, { 'Content-Type': 'text/html; charset=utf-8' });
}

// ---------------------------------------------------------------------------
// Roteador
// ---------------------------------------------------------------------------
async function router(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  const read = method === 'GET' || method === 'HEAD';

  if (read && path === '/robots.txt') {
    return answer('User-agent: *\nDisallow: /admin\nDisallow: /api/\nDisallow: /resumo/\n', 200, { 'Content-Type': 'text/plain; charset=utf-8' });
  }
  if (read && /^\/midia\/[a-f0-9]{40}$/.test(path)) {
    return serveMidia(request, env, path.split('/').at(-1));
  }
  if (path.startsWith('/api/')) {
    applyCsrf(request, env);
    if ((path === '/api/boas-vindas' && ['GET', 'POST'].includes(method)) || (path === '/api/boas-vindas/recuperar' && method === 'POST')) return welcomeRoute(request, env);
    if (method === 'GET' && path === '/api/faixa-avisos') {
      return json({ html: await storefrontAnnouncement(env, await readSettings(env)) });
    }
    if (method === 'GET' && path === '/api/popups') {
      const page = url.searchParams.get('page') || 'home';
      const item = page === 'item' ? id(url.searchParams.get('item')) : null;
      if (item && !await publicItem(env, item)) return json({ campaigns: [] });
      return json({ campaigns: await publicPromotions(env, page, item) });
    }
    if (method === 'GET' && path === '/api/site') return json({ settings: await readPublicSettings(env) });
    if (method === 'GET' && path === '/api/catalogo') {
      const [settings, catalog, collections] = await Promise.all([readPublicSettings(env), publicCatalog(env), listCollections(env)]);
      return json({ settings, ...catalog, collections });
    }
    if (method === 'GET' && path.startsWith('/api/itens/')) {
      const item = await publicItem(env, id(path.split('/').at(-1)));
      if (!item) throw new HttpError(404, 'Este item não está no catálogo.');
      return json(item);
    }
    if (method === 'GET' && /^\/api\/resumo\/[a-f0-9]{48}$/.test(path)) {
      const summary = await sharedOrder(env, path.split('/').at(-1));
      if (!summary) throw new HttpError(404, 'Este resumo expirou ou está indisponível.');
      return json(summary, 200, { 'X-Robots-Tag': 'noindex, nofollow, noarchive' });
    }
    if (method === 'POST' && path === '/api/orders') return handleOrder(request, env);
    const authMatch = path.match(/^\/api\/auth\/(login|configurar|sair|senha)$/);
    if (method === 'POST' && authMatch) return authRoute(request, env, authMatch[1]);
    if (path === '/api/admin' || path.startsWith('/api/admin/')) {
      return administration(request, env, url, path.split('/').filter(Boolean).slice(2));
    }
    throw new HttpError(404, 'Operação não encontrada.');
  }
  if (read && /^\/admin\/?$/.test(path)) return renderAdminPage(request, env);
  if (read && path === '/privacidade') return privacyPage(await readPublicSettings(env));
  if (read && (path === '/' || path.startsWith('/colecoes/') || /^\/itens\/[a-z0-9-]{8,64}$/i.test(path) || /^\/resumo\/[a-f0-9]{48}$/.test(path))) {
    // Vitrine (o app.js resolve coleção/item/resumo pelo caminho).
    return env.ASSETS.fetch(request);
  }
  if (!env.ASSETS) return new Response('ASSETS indisponível.', { status: 500 });
  return env.ASSETS.fetch(request);
}

export default {
  async fetch(request, env) {
    try {
      return await router(request, env);
    } catch (error) {
      if (error instanceof HttpError) return errJson(error.message, error.status);
      console.error('Erro de operação', error.name, error.message);
      return errJson('Não foi possível concluir. Tente novamente em instantes.', 500);
    }
  },
};
