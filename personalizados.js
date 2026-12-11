// FLAT3D — Seção "Personalizados": formulário de ideia + provador de cores.
// O pedido de orçamento vai para o WhatsApp (5579999990966), como o resto da loja.
// As cores abaixo são as cores de filamento disponíveis — para trocar a lista,
// edite COLORS (nome + hex) e nada mais.

const WHATSAPP = "5579999990966";

const COLORS = [
  { name: "Laranja Silk", hex: "#f58220" },
  { name: "Azul Silk", hex: "#2f54eb" },
  { name: "Preto Silk", hex: "#1a1a1a" },
  { name: "Preto Velvet", hex: "#4a4a4a" },
  { name: "Amarelo Silk", hex: "#facc15" },
  { name: "Dourado", hex: "#d4af37" },
  { name: "Vermelho Silk", hex: "#dc2626" },
  { name: "Marrom", hex: "#78350f" },
  { name: "Bege", hex: "#f0dcb8" },
  { name: "Roxo Silk", hex: "#7c3aed" },
  { name: "Verde Silk", hex: "#16a34a" },
  { name: "Prata Silk", hex: "#c0c0c0" },
  { name: "Branco Dental", hex: "#ffffff" },
  { name: "Rosa Bebe", hex: "#fbcfe8" },
];

// Sombreamento 3D: clareia (amt > 0) ou escurece (amt < 0) a cor do filamento.
function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const t = amt < 0 ? 0 : 255, p = Math.abs(amt);
  const mix = (v) => Math.round(v + (t - v) * p);
  return `rgb(${mix((n >> 16) & 255)},${mix((n >> 8) & 255)},${mix(n & 255)})`;
}

// Gradiente esférico (luz no canto superior esquerdo) para volume 3D.
const ballGrad = (id, c, light = .48, dark = -.26) => `<radialGradient id="${id}" cx="35%" cy="27%" r="88%">
        <stop offset="0%" stop-color="${shade(c, light)}"/>
        <stop offset="52%" stop-color="${c}"/>
        <stop offset="100%" stop-color="${shade(c, dark)}"/>
      </radialGradient>`;
const glossGrad = `<radialGradient id="gloss" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="#ffffff" stop-opacity=".95"/>
        <stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>
      </radialGradient>`;
const groundGrad = `<radialGradient id="ground" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="#000000" stop-opacity=".50"/>
        <stop offset="68%" stop-color="#000000" stop-opacity=".26"/>
        <stop offset="100%" stop-color="#000000" stop-opacity="0"/>
      </radialGradient>`;
const face = (cx, cy, s = 1) => `
      <ellipse cx="${cx - 16 * s}" cy="${cy}" rx="${6.5 * s}" ry="${8.5 * s}" fill="#2a1a12"/>
      <ellipse cx="${cx + 16 * s}" cy="${cy}" rx="${6.5 * s}" ry="${8.5 * s}" fill="#2a1a12"/>
      <circle cx="${cx - 18.5 * s}" cy="${cy - 3.5 * s}" r="${2.4 * s}" fill="#ffffff"/>
      <circle cx="${cx + 13.5 * s}" cy="${cy - 3.5 * s}" r="${2.4 * s}" fill="#ffffff"/>
      <ellipse cx="${cx - 30 * s}" cy="${cy + 13 * s}" rx="${8.5 * s}" ry="${5 * s}" fill="#ff8fab" opacity=".55"/>
      <ellipse cx="${cx + 30 * s}" cy="${cy + 13 * s}" rx="${8.5 * s}" ry="${5 * s}" fill="#ff8fab" opacity=".55"/>
      <path d="M${cx - 10 * s} ${cy + 13 * s} Q${cx} ${cy + 22 * s} ${cx + 10 * s} ${cy + 13 * s}" stroke="#2a1a12" stroke-width="${3.5 * s}" fill="none" stroke-linecap="round"/>`;

const MODELS = {
  boneco: {
    label: "Boneco",
    // bonequinho fofo em 3D: cabeça grande, barriguinha, antena e brilho
    svg: (c) => `<svg viewBox="0 0 160 192" width="150" height="180" role="img" aria-label="Boneco">
      <defs>${ballGrad("g-head", c)}${ballGrad("g-body", c, .42, -.30)}${ballGrad("g-ball", c, .55, -.18)}${glossGrad}${groundGrad}</defs>
      <ellipse cx="80" cy="180" rx="48" ry="9" fill="url(#ground)"/>
      <rect x="49" y="148" width="17" height="20" rx="8" fill="${shade(c, -.10)}"/>
      <rect x="94" y="148" width="17" height="20" rx="8" fill="${shade(c, -.10)}"/>
      <ellipse cx="57" cy="170" rx="18" ry="9.5" fill="url(#g-body)"/>
      <ellipse cx="103" cy="170" rx="18" ry="9.5" fill="url(#g-body)"/>
      <g transform="rotate(16 30 112)"><rect x="19" y="100" width="21" height="48" rx="10.5" fill="url(#g-body)"/></g>
      <g transform="rotate(-16 130 112)"><rect x="120" y="100" width="21" height="48" rx="10.5" fill="url(#g-body)"/></g>
      <ellipse cx="80" cy="128" rx="43" ry="41" fill="url(#g-body)" stroke="${shade(c, -.22)}" stroke-opacity=".45" stroke-width="1.5"/>
      <ellipse cx="80" cy="140" rx="25" ry="27" fill="url(#gloss)" opacity=".38"/>
      <ellipse cx="56" cy="106" rx="13" ry="8" transform="rotate(-24 56 106)" fill="url(#gloss)" opacity=".55"/>
      <circle cx="40" cy="66" r="10" fill="url(#g-head)"/>
      <circle cx="120" cy="66" r="10" fill="url(#g-head)"/>
      <path d="M80 26 Q83 13 93 10" stroke="${shade(c, -.28)}" stroke-width="5" fill="none" stroke-linecap="round"/>
      <circle cx="96" cy="10" r="9.5" fill="url(#g-ball)"/>
      <ellipse cx="92.5" cy="6.5" rx="3.6" ry="2.4" transform="rotate(-24 92.5 6.5)" fill="url(#gloss)"/>
      <circle cx="80" cy="64" r="41" fill="url(#g-head)" stroke="${shade(c, -.22)}" stroke-opacity=".45" stroke-width="1.5"/>
      <ellipse cx="57" cy="39" rx="17" ry="10.5" transform="rotate(-24 57 39)" fill="url(#gloss)" opacity=".85"/>
      ${face(80, 62)}
      <ellipse cx="80" cy="70" rx="3" ry="2.2" fill="${shade(c, -.32)}" opacity=".55"/>
    </svg>`,
  },
  coracao: {
    label: "Coração",
    svg: (c) => `<svg viewBox="0 0 160 152" width="150" height="143" role="img" aria-label="Coração">
      <defs>${ballGrad("g-heart", c, .50, -.28)}${glossGrad}${groundGrad}</defs>
      <ellipse cx="80" cy="142" rx="46" ry="8" fill="url(#ground)"/>
      <path d="M80 134 C28 96 18 52 46 34 C64 23 80 36 80 48 C80 36 96 23 114 34 C142 52 132 96 80 134 Z" fill="url(#g-heart)" stroke="${shade(c, -.22)}" stroke-opacity=".45" stroke-width="1.5"/>
      <ellipse cx="53" cy="49" rx="19" ry="11" transform="rotate(-28 53 49)" fill="url(#gloss)" opacity=".85"/>
      ${face(80, 72, .82)}
    </svg>`,
  },
  vaso: {
    label: "Vaso",
    svg: (c) => `<svg viewBox="0 0 160 192" width="150" height="180" role="img" aria-label="Vaso">
      <defs>
        <linearGradient id="g-vase" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="${shade(c, -.30)}"/>
          <stop offset="30%" stop-color="${shade(c, .40)}"/>
          <stop offset="56%" stop-color="${c}"/>
          <stop offset="100%" stop-color="${shade(c, -.32)}"/>
        </linearGradient>
        ${glossGrad}${groundGrad}
      </defs>
      <ellipse cx="80" cy="180" rx="46" ry="9" fill="url(#ground)"/>
      <path d="M58 30 h44 v16 c0 10 14 15 16 34 c2.4 22 -7 37 -10 54 c-2 14 -6 38 -28 38 c-22 0 -26 -24 -28 -38 c-3 -17 -12.4 -32 -10 -54 c2 -19 16 -24 16 -34 Z" fill="url(#g-vase)" stroke="${shade(c, -.22)}" stroke-opacity=".45" stroke-width="1.5"/>
      <ellipse cx="61" cy="104" rx="9" ry="42" fill="url(#gloss)" opacity=".45"/>
      <ellipse cx="80" cy="28" rx="31" ry="9.5" fill="${shade(c, .20)}"/>
      <ellipse cx="80" cy="28" rx="23" ry="6.5" fill="${shade(c, -.48)}"/>
      <ellipse cx="68" cy="25" rx="9" ry="2.6" transform="rotate(-8 68 25)" fill="url(#gloss)" opacity=".7"/>
    </svg>`,
  },
};

const stage = document.getElementById("model-stage");
const colorName = document.getElementById("model-color-name");
const swatches = document.getElementById("swatches");
const modelButtons = [...document.querySelectorAll(".model-picker [data-model]")];

let selectedColor = COLORS[0];
let selectedModel = "boneco";

function render() {
  stage.innerHTML = MODELS[selectedModel].svg(selectedColor.hex);
  colorName.textContent = selectedColor.name;
  swatches.querySelectorAll(".swatch").forEach((button) => {
    button.classList.toggle("active", button.dataset.name === selectedColor.name);
    button.setAttribute("aria-pressed", button.dataset.name === selectedColor.name ? "true" : "false");
  });
  modelButtons.forEach((button) => button.classList.toggle("active", button.dataset.model === selectedModel));
}

COLORS.forEach((color) => {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "swatch";
  button.dataset.name = color.name;
  button.title = color.name;
  button.setAttribute("aria-label", color.name);
  button.innerHTML = `<span class="swatch-dot" style="background:${color.hex}"></span><span class="swatch-name">${color.name}</span>`;
  button.addEventListener("click", () => {
    selectedColor = color;
    render();
  });
  swatches.appendChild(button);
});

modelButtons.forEach((button) => {
  button.addEventListener("click", () => {
    selectedModel = button.dataset.model;
    render();
  });
});

function waLink(message) {
  return `https://wa.me/${WHATSAPP}?text=${encodeURIComponent(message)}`;
}

document.getElementById("want-color").addEventListener("click", () => {
  const message = `Olá! Quero um personalizado na cor ${selectedColor.name}, modelo ${MODELS[selectedModel].label}. Pode me passar um orçamento?`;
  window.open(waLink(message), "_blank", "noopener");
});

document.getElementById("idea-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const name = document.getElementById("idea-name").value.trim();
  const idea = document.getElementById("idea-text").value.trim();
  if (!idea) {
    document.getElementById("idea-text").focus();
    return;
  }
  const greeting = name ? `Olá! Meu nome é ${name}. ` : "Olá! ";
  const message = `${greeting}Quero um orçamento de impressão 3D personalizada: ${idea}`;
  window.open(waLink(message), "_blank", "noopener");
});

render();
