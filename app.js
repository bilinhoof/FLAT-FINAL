// FLAT3D — vitrine (Supabase + Cloudflare, exemplo adaptado)
// Fonte de dados, nesta ordem (para abrir rápido):
//   1. Catálogo embutido em catalog.json — renderiza na hora, sem esperar
//      a rede; é o mesmo arquivo que já era o fallback offline.
//   2. Supabase REST (se SUPABASE_URL e SUPABASE_ANON_KEY estiverem
//      preenchidos em config.js) — atualiza em segundo plano; se houver
//      alguma diferença (preço, produto novo, edição do painel), a tela
//      é redesenhada com os dados frescos.
// O pedido é registrado em POST /api/orders quando a Pages Function está
// configurada; sem ela, o pedido vai direto para o WhatsApp (como no original).
// Conteúdo gerenciado pelo painel (/admin) — faixa de avisos, fotos do hero,
// pop-ups promocionais e boas-vindas — vem de /api/faixa-avisos, /api/site,
// /api/popups e /api/boas-vindas (lógica dos shop-*.js do projeto original).

import { mountPromotions } from './shop-promotions.js';
import { mountWelcome } from './shop-welcome.js?v=20261211';
import { loadBag, saveBag } from './bag-store.js?v=20261211';

const config = window.FLAT3D_CONFIG || {};
const WHATSAPP = config.WHATSAPP_NUMBER || "5579999990966";
const FALLBACK_CATALOG = "catalog.json";
const COUPON_KEY = "flat3d:cupom";

const state = {
  catalog: null,
  source: "local",
  category: "todas",
  collection: null,
  search: "",
  bag: new Map(), // code -> quantity
  coupon: null, // { code, phone } aplicado na sacola
};

const BRL = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const $ = (sel) => document.querySelector(sel);
const money = (cents, priceMode) =>
  priceMode === "from" ? `a partir de ${BRL.format(cents / 100)}` : BRL.format(cents / 100);

function toast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.hidden = false;
  setTimeout(() => (el.hidden = true), 3000);
}

async function loadLocalCatalog() {
  const res = await fetch(FALLBACK_CATALOG);
  if (!res.ok) throw new Error(`Catálogo local HTTP ${res.status}`);
  state.catalog = await res.json();
  state.source = "local";
}

async function loadCatalogFromSupabase() {
  const { SUPABASE_URL, SUPABASE_ANON_KEY } = config;
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || SUPABASE_URL.includes("SEU-PROJETO")) return false;
  const [itemsRes, catsRes, collsRes, collItemsRes] = await Promise.all([
    fetch(
      `${SUPABASE_URL.replace(/\/$/, "")}/rest/v1/items?select=id,code,data,sort,origin_slug,category_id&state=eq.published&order=sort`,
      { headers: { apikey: SUPABASE_ANON_KEY, authorization: `Bearer ${SUPABASE_ANON_KEY}` } }
    ),
    fetch(`${SUPABASE_URL.replace(/\/$/, "")}/rest/v1/categories?select=id,slug,name,sort&hidden=eq.false&order=sort`, {
      headers: { apikey: SUPABASE_ANON_KEY, authorization: `Bearer ${SUPABASE_ANON_KEY}` },
    }),
    fetch(`${SUPABASE_URL.replace(/\/$/, "")}/rest/v1/collections?select=id,slug,name,intro,sort,image&published=eq.true&order=sort`, {
      headers: { apikey: SUPABASE_ANON_KEY, authorization: `Bearer ${SUPABASE_ANON_KEY}` },
    }),
    fetch(`${SUPABASE_URL.replace(/\/$/, "")}/rest/v1/collection_items?select=collection_id,item_id`, {
      headers: { apikey: SUPABASE_ANON_KEY, authorization: `Bearer ${SUPABASE_ANON_KEY}` },
    }),
  ]);
  if (!itemsRes.ok || !catsRes.ok || !collsRes.ok || !collItemsRes.ok) throw new Error(`Supabase HTTP ${itemsRes.status}`);
  const [items, categories, collections, collItems] = await Promise.all([itemsRes.json(), catsRes.json(), collsRes.json(), collItemsRes.json()]);
  const catById = new Map(categories.map((c) => [c.id, c.slug]));
  const collById = new Map(collections.map((c) => [c.id, c.slug]));
  const itemCollection = new Map(collItems.map((ci) => [ci.item_id, collById.get(ci.collection_id) || null]));
  state.catalog = {
    categories: categories.map((c) => ({ id: c.slug, name: c.name, sort: c.sort })),
    collections,
    items: items.map((i) => ({
      code: i.code,
      name: i.data.name,
      slug: i.origin_slug,
      sort: i.sort,
      priceMode: i.data.priceMode,
      cents: i.data.cents,
      categoryId: catById.get(i.category_id) || null,
      collection: itemCollection.get(i.id) || null,
      imagePath: i.data.imagePath || `/images/${i.origin_slug}.card.webp`,
      short: i.data.short || "",
    })),
  };
  state.source = "supabase";
  return true;
}

// Atualiza o catálogo em segundo plano com os dados do Supabase.
// Devolve true quando os dados mudaram e a tela precisa ser redesenhada.
async function refreshCatalogFromSupabase() {
  const before = JSON.stringify(state.catalog);
  try {
    const ok = await loadCatalogFromSupabase();
    if (!ok) return false;
    return JSON.stringify(state.catalog) !== before;
  } catch (err) {
    console.warn("Supabase indisponível, mantendo o catálogo local.", err);
    return false;
  }
}

function showLocalCatalogNotice() {
  const el = $("#catalog-status");
  if (!el) return;
  el.hidden = false;
  el.textContent =
    "Catálogo carregado localmente. Configure o Supabase em public/config.js para ler os produtos do banco.";
}

function heroImageStyle(image) {
  const fit = image.fit && image.fit !== "auto" ? `object-fit:${image.fit};` : "";
  return `${fit}object-position:${image.x ?? 50}% ${image.y ?? 50}%`;
}

function heroStackMarkup(slides) {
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

function renderHeroPhotos(settings) {
  const images = [settings.hero, ...(settings.heroGallery || [])].filter(Boolean);
  const host = $("#hero-photos");
  if (!host) return;
  if (images.length === 0) return;
  if (images.length < 2) {
    const image = images[0];
    host.innerHTML = `<img class="hero-image" src="/midia/${escapeHtml(image.id)}?size=hero" alt="${escapeHtml(image.alt || "")}" style="${heroImageStyle(image)}" fetchpriority="high">`;
    return;
  }
  const slides = images
    .map(
      (image, index) => `<div class="hero-stack-card" data-stack-card data-depth="${Math.min(index, 2)}"
    role="group" aria-roledescription="slide" aria-label="Foto ${index + 1} de ${images.length}"
    ${index ? 'aria-hidden="true"' : 'aria-current="true"'} ${index > 2 ? "hidden" : ""}>
    <img ${index > 2 ? "data-src" : "src"}="/midia/${escapeHtml(image.id)}?size=hero" alt="${escapeHtml(image.alt || "")}" style="${heroImageStyle(image)}"
      ${index ? 'decoding="async" fetchpriority="low"' : 'fetchpriority="high"'}>
  </div>`
    )
    .join("");
  host.innerHTML = heroStackMarkup(slides);
}

// Sem fotos do hero configuradas no painel, o destaque usa as fotos dos
// produtos do catálogo, no mesmo carrossel da referência.
function renderProductHero() {
  const host = $("#hero-photos");
  if (!host || host.innerHTML.trim()) return;
  const items = (state.catalog?.items || []).filter((item) => item.imagePath);
  if (items.length < 2) return;
  const slides = items
    .map(
      (item, index) => `<div class="hero-stack-card" data-stack-card data-depth="${Math.min(index, 2)}"
    role="group" aria-roledescription="slide" aria-label="Foto ${index + 1} de ${items.length}"
    ${index ? 'aria-hidden="true"' : 'aria-current="true"'} ${index > 2 ? "hidden" : ""}>
    <img ${index > 2 ? "data-src" : "src"}="${escapeHtml(item.imagePath)}" alt="${escapeHtml(item.name || "")}"
      ${index ? 'decoding="async" fetchpriority="low"' : 'fetchpriority="high"'}>
  </div>`
    )
    .join("");
  host.innerHTML = heroStackMarkup(slides);
}

// Conteúdo gerenciado pelo painel: faixa de avisos + configurações da loja
// (texto do hero e fotos do destaque). Falhas aqui não quebram o catálogo.
async function loadSiteContent() {
  try {
    const res = await fetch("/api/faixa-avisos");
    if (res.ok) {
      const data = await res.json();
      if (data.html) $("#announcement-slot").innerHTML = data.html;
    }
  } catch (err) {
    console.warn("Faixa de avisos indisponível.", err);
  }
  try {
    const res = await fetch("/api/site");
    if (res.ok) {
      const site = await res.json();
      if (site.settings) {
        const title = [site.settings.headline, site.settings.headlineAccent, site.settings.headlineEnding].filter(Boolean).join(" ");
        const h1 = document.querySelector(".hero-intro h1");
        if (title && h1) h1.textContent = title;
        renderHeroPhotos(site.settings);
      }
    }
  } catch (err) {
    console.warn("Configurações da loja indisponíveis.", err);
  }
}

function loadCoupon() {
  try {
    const saved = JSON.parse(localStorage.getItem(COUPON_KEY) || "null");
    if (saved && typeof saved.code === "string") state.coupon = saved;
  } catch { /* sem cupom salvo */ }
}

function saveCoupon() {
  try {
    if (state.coupon) localStorage.setItem(COUPON_KEY, JSON.stringify(state.coupon));
    else localStorage.removeItem(COUPON_KEY);
  } catch { /* armazenamento indisponível */ }
}

function applyCoupon(code, phone) {
  state.coupon = code ? { code, phone: phone || null } : null;
  saveCoupon();
  renderBag();
  if (code) toast(`Cupom ${code} aplicado. O desconto é calculado ao confirmar o pedido.`);
}

async function renderSummary(token) {
  const page = $("#resumo-page");
  const res = await fetch(`/api/resumo/${encodeURIComponent(token)}`);
  if (!res.ok) {
    page.innerHTML = `<h1>Resumo não encontrado</h1><p>Este link pode ter expirado. <a href="/">Voltar para a loja</a>.</p>`;
    page.hidden = false;
    return;
  }
  const summary = await res.json();
  const lines = (summary.items || [])
    .map((l) => `<div class="bag-line"><div><strong>${escapeHtml(l.name)}</strong><p>${BRL.format(l.unitCents / 100)} · ${l.quantity} un.</p></div><strong>${BRL.format((l.unitCents * l.quantity) / 100)}</strong></div>`)
    .join("");
  page.innerHTML = `
    <h1>Pedido ${escapeHtml(summary.reference || "")}</h1>
    <p><strong>Status:</strong> ${escapeHtml(summary.status || "")}</p>
    ${lines}
    ${summary.coupon ? `<p><strong>Cupom:</strong> ${escapeHtml(summary.coupon.code)} — desconto ${BRL.format(summary.coupon.discountCents / 100)}</p>` : ""}
    <p class="bag-total"><span>Total</span><strong>${BRL.format(summary.totalCents / 100)}</strong></p>
    ${summary.name ? `<p><strong>Nome:</strong> ${escapeHtml(summary.name)}</p>` : ""}
    ${summary.phone ? `<p><strong>WhatsApp:</strong> ${escapeHtml(summary.phone)}</p>` : ""}
    <p><a class="button primary" href="https://wa.me/${WHATSAPP}?text=${encodeURIComponent("Olá, FLAT3D! Quero falar sobre o pedido " + (summary.reference || ""))}" target="_blank" rel="noopener">Falar no WhatsApp</a></p>
    <p><a href="/">Voltar para a loja</a></p>`;
  page.hidden = false;
  document.querySelector("#catalogo")?.setAttribute("hidden", "");
  document.querySelector("#colecoes")?.setAttribute("hidden", "");
  document.querySelector("#como-funciona")?.setAttribute("hidden", "");
}

function filteredItems() {
  const q = state.search.trim().toLowerCase();
  return state.catalog.items.filter((item) => {
    if (state.category !== "todas" && item.categoryId !== state.category) return false;
    if (state.collection && item.collection !== state.collection) return false;
    if (q && !`${item.name} ${item.code}`.toLowerCase().includes(q)) return false;
    return true;
  });
}

function renderCollections() {
  $("#collection-cards").innerHTML = state.catalog.collections
    .map(
      (c) => `<button type="button" class="collection-card" data-collection="${c.slug}" aria-pressed="${state.collection === c.slug}">
        <img src="${c.image}" alt="" loading="lazy">
        <strong>${escapeHtml(c.name)}</strong><span>${escapeHtml(c.intro)}</span>
      </button>`
    )
    .join("");
  document.querySelectorAll(".collection-card").forEach((btn) =>
    btn.addEventListener("click", () => {
      state.collection = state.collection === btn.dataset.collection ? null : btn.dataset.collection;
      state.category = "todas";
      renderAll();
      document.querySelector("#catalogo").scrollIntoView({ behavior: "smooth" });
    })
  );
}

function renderCategories() {
  const cats = [{ id: "todas", name: "Todas" }, ...state.catalog.categories];
  $("#categories").innerHTML = cats
    .map(
      (c) => `<button type="button" data-category="${c.id}" aria-pressed="${state.category === c.id}">${escapeHtml(c.name)}</button>`
    )
    .join("");
  document.querySelectorAll("#categories button").forEach((btn) =>
    btn.addEventListener("click", () => {
      state.category = btn.dataset.category;
      state.collection = null;
      renderAll();
    })
  );
}

function renderGrid() {
  const items = filteredItems();
  $("#result-count").textContent = `${items.length} ${items.length === 1 ? "produto" : "produtos"}`;
  $("#catalog-status").hidden = true;
  $("#product-grid").innerHTML = items
    .map(
      (item) => `<article class="card">
        <img src="${item.imagePath}" alt="${escapeHtml(item.name)}" loading="lazy">
        <div class="card-body">
          <p class="card-code">${item.code}</p>
          <h3>${escapeHtml(item.name)}</h3>
          <p class="card-price">${money(item.cents, item.priceMode)}</p>
          <p class="card-short">${escapeHtml(item.short)}</p>
          <button type="button" class="button primary small" data-add="${item.code}">Adicionar à sacola</button>
        </div>
      </article>`
    )
    .join("");
  document.querySelectorAll("[data-add]").forEach((btn) =>
    btn.addEventListener("click", () => {
      const code = btn.dataset.add;
      state.bag.set(code, (state.bag.get(code) || 0) + 1);
      saveBag(state.bag);
      renderBag();
      toast("Adicionado à sacola.");
    })
  );
}

function renderAll() {
  renderCollections();
  renderCategories();
  renderGrid();
}

function bagLines() {
  if (!state.catalog) return [];
  // Itens restaurados são validados contra o catálogo atual: produto que
  // saiu do catálogo não aparece nem entra no total (preço sempre atual).
  return [...state.bag.entries()].flatMap(([code, qty]) => {
    const item = state.catalog.items.find((i) => i.code === code);
    return item ? [{ ...item, qty, lineTotal: item.cents * qty }] : [];
  });
}

function bagTotal() {
  return bagLines().reduce((sum, l) => sum + l.lineTotal, 0);
}

// Remove da sacola salva códigos que não existem mais no catálogo.
// Só roda com o catálogo do Supabase confirmado (ou sem Supabase
// configurado): com o catálogo local provisório, um produto criado no
// painel poderia ser apagado antes da atualização chegar.
function pruneBag() {
  const supabaseConfigured =
    config.SUPABASE_URL && config.SUPABASE_ANON_KEY && !config.SUPABASE_URL.includes("SEU-PROJETO");
  if (!state.catalog || (supabaseConfigured && state.source !== "supabase")) return;
  let changed = false;
  for (const code of [...state.bag.keys()]) {
    if (!state.catalog.items.some((i) => i.code === code)) {
      state.bag.delete(code);
      changed = true;
    }
  }
  if (changed) saveBag(state.bag);
}

function renderBag() {
  const lines = bagLines();
  $("#bag-count").textContent = lines.reduce((a, l) => a + l.qty, 0);
  $("#bag-body").innerHTML = lines.length
    ? lines
        .map(
          (l) => `<div class="bag-line">
            <img src="${l.imagePath}" alt="" loading="lazy">
            <div><strong>${escapeHtml(l.name)}</strong><p>${money(l.cents, l.priceMode)} · ${l.qty} un.</p></div>
            <div class="bag-qty">
              <button type="button" data-dec="${l.code}" aria-label="Diminuir">−</button>
              <span>${l.qty}</span>
              <button type="button" data-inc="${l.code}" aria-label="Aumentar">+</button>
            </div>
            <strong>${BRL.format(l.lineTotal / 100)}</strong>
          </div>`
        )
        .join("")
    : `<p class="subtle">Sua sacola está vazia. Explore o catálogo e adicione peças.</p>`;

  $("#bag-foot").innerHTML = lines.length
    ? `<div class="bag-total"><span>Total estimado</span><strong>${BRL.format(bagTotal() / 100)}</strong></div>
       ${state.coupon ? `<p class="subtle">Cupom aplicado: <strong>${escapeHtml(state.coupon.code)}</strong> <button type="button" class="button secondary small" id="coupon-remove">Remover cupom</button></p>` : ""}
       <p class="subtle">Valores a confirmar no WhatsApp, com disponibilidade, prazo e frete.</p>
       <button type="button" class="button primary" id="confirm-whatsapp">Confirmar no WhatsApp</button>`
    : "";
  const confirm = $("#confirm-whatsapp");
  if (confirm) confirm.addEventListener("click", confirmOrder);
  const removeCoupon = $("#coupon-remove");
  if (removeCoupon) removeCoupon.addEventListener("click", () => applyCoupon(null));

  document.querySelectorAll("[data-inc]").forEach((b) =>
    b.addEventListener("click", () => {
      state.bag.set(b.dataset.inc, state.bag.get(b.dataset.inc) + 1);
      saveBag(state.bag);
      renderBag();
    })
  );
  document.querySelectorAll("[data-dec]").forEach((b) => {
    b.addEventListener("click", () => {
      const qty = state.bag.get(b.dataset.dec) - 1;
      if (qty <= 0) state.bag.delete(b.dataset.dec);
      else state.bag.set(b.dataset.dec, qty);
      saveBag(state.bag);
      renderBag();
    });
  });
}

function orderMessage(reference, discount) {
  const lines = bagLines().map((l) => `• ${l.qty}x ${l.name} (${l.code}) — ${BRL.format(l.lineTotal / 100)}`);
  const name = $("#customer-name").value.trim();
  const phone = $("#customer-phone").value.trim();
  return [
    "Olá, FLAT3D! Quero confirmar meu pedido:",
    "",
    ...lines,
    "",
    `Total estimado: ${BRL.format(bagTotal() / 100)}`,
    discount ? `Cupom ${state.coupon?.code || ""}: desconto ${BRL.format(discount / 100)}` : null,
    reference ? `Referência: ${reference}` : null,
    name ? `Nome: ${name}` : null,
    phone ? `Meu WhatsApp: ${phone}` : null,
    "",
    "Pode confirmar valores, disponibilidade, prazo e frete?",
  ]
    .filter(Boolean)
    .join("\n");
}

async function confirmOrder() {
  const status = $("#bag-status");
  const items = bagLines().map((l) => ({
    code: l.code,
    name: l.name,
    quantity: l.qty,
    unitCents: l.cents,
  }));
  let reference = null;
  let discount = 0;
  try {
    status.textContent = "Registrando pedido…";
    const res = await fetch("/api/orders", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        items,
        name: $("#customer-name").value.trim(),
        phone: $("#customer-phone").value.trim(),
        couponCode: state.coupon?.code || null,
        couponPhone: state.coupon?.phone || null,
      }),
    });
    if (res.ok) {
      const saved = await res.json();
      reference = saved.reference;
      discount = saved.coupon?.discountCents || 0;
      status.textContent = `Pedido ${reference} registrado. Abrindo o WhatsApp…`;
    } else if (res.status === 409) {
      const error = await res.json().catch(() => ({}));
      status.textContent = error.message || "O cupom não pôde ser aplicado. Revise a sacola e tente novamente.";
      return;
    } else {
      // Sem a Function configurada (503) o fluxo segue pelo WhatsApp, como no original.
      status.textContent = "";
    }
  } catch {
    status.textContent = "";
  }
  window.open(`https://wa.me/${WHATSAPP}?text=${encodeURIComponent(orderMessage(reference, discount))}`, "_blank", "noopener");
  state.bag.clear();
  saveBag(state.bag);
  state.coupon = null;
  saveCoupon();
  renderBag();
}

function escapeHtml(s) {
  return String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

document.addEventListener("DOMContentLoaded", async () => {
  $("#hero-whatsapp").href = `https://wa.me/${WHATSAPP}`;
  $("#footer-whatsapp").href = `https://wa.me/${WHATSAPP}`;
  $("#shop-search").addEventListener("input", (e) => {
    state.search = e.target.value;
    renderGrid();
  });
  $("#bag-button").addEventListener("click", () => $("#bag").showModal());
  $("#bag-close").addEventListener("click", () => $("#bag").close());

  // Rotas do painel original: /resumo/:token (link do pedido) e
  // /colecoes/:slug (coleção pré-selecionada).
  const path = location.pathname;
  const summaryMatch = path.match(/^\/resumo\/([^/]+)\/?$/);
  const collectionMatch = path.match(/^\/colecoes\/([^/]+)\/?$/);
  if (collectionMatch) state.collection = decodeURIComponent(collectionMatch[1]);

  loadCoupon();
  state.bag = loadBag(); // restaura a sacola salva antes de qualquer renderização
  void loadSiteContent();
  // Pop-ups promocionais (home) e campanha de boas-vindas.
  try {
    mountPromotions("home");
  } catch (err) {
    console.warn("Pop-ups promocionais indisponíveis.", err);
  }
  try {
    mountWelcome({
      hasBag: () => state.bag.size > 0,
      apply: applyCoupon,
      canAuto: true,
    });
  } catch (err) {
    console.warn("Boas-vindas indisponível.", err);
  }

  // Catálogo primeiro do arquivo local (abre na hora) e, em segundo plano,
  // atualização com os dados do Supabase — preços e edições do painel.
  let catalogReady = false;
  try {
    await loadLocalCatalog();
    renderAll();
    renderBag();
    renderProductHero();
    catalogReady = true;
  } catch (err) {
    console.warn("Catálogo local indisponível, tentando o Supabase.", err);
  }
  if (!catalogReady) {
    try {
      const ok = await loadCatalogFromSupabase();
      if (!ok) throw new Error("Supabase sem configuração");
      renderAll();
      renderBag();
      renderProductHero();
      catalogReady = true;
    } catch (err) {
      console.error(err);
      $("#catalog-status").textContent = "Não foi possível carregar o catálogo. Recarregue a página.";
    }
  }
  if (catalogReady) {
    refreshCatalogFromSupabase().then((changed) => {
      pruneBag();
      if (changed) renderAll();
      renderBag();
      // Se o Supabase não respondeu, o catálogo local fica valendo.
      if (state.source !== "supabase") showLocalCatalogNotice();
    });
  }

  if (summaryMatch) {
    try {
      await renderSummary(decodeURIComponent(summaryMatch[1]));
    } catch (err) {
      console.error(err);
      $("#resumo-page").hidden = false;
      $("#resumo-page").innerHTML = `<h1>Resumo indisponível</h1><p>Não foi possível carregar o resumo do pedido. <a href="/">Voltar para a loja</a>.</p>`;
    }
  }
});
