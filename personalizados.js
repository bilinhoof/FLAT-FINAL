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

const MODELS = {
  boneco: {
    label: "Boneco",
    // bonequinho simples: cabeça, corpo, braços e pés
    svg: (c) => `<svg viewBox="0 0 120 150" width="120" height="150" role="img" aria-label="Boneco">
      <ellipse cx="60" cy="140" rx="34" ry="7" fill="#00000055"/>
      <circle cx="60" cy="42" r="26" fill="${c}"/>
      <circle cx="50" cy="40" r="4" fill="#241a12"/>
      <circle cx="70" cy="40" r="4" fill="#241a12"/>
      <path d="M50 52 Q60 60 70 52" stroke="#241a12" stroke-width="3" fill="none" stroke-linecap="round"/>
      <rect x="38" y="68" width="44" height="52" rx="16" fill="${c}"/>
      <rect x="22" y="74" width="12" height="30" rx="6" fill="${c}"/>
      <rect x="86" y="74" width="12" height="30" rx="6" fill="${c}"/>
      <rect x="44" y="118" width="12" height="16" rx="5" fill="${c}"/>
      <rect x="64" y="118" width="12" height="16" rx="5" fill="${c}"/>
    </svg>`,
  },
  coracao: {
    label: "Coração",
    svg: (c) => `<svg viewBox="0 0 120 120" width="120" height="120" role="img" aria-label="Coração">
      <ellipse cx="60" cy="110" rx="34" ry="6" fill="#00000055"/>
      <path d="M60 104 C20 74 14 40 36 26 C50 17 60 28 60 36 C60 28 70 17 84 26 C106 40 100 74 60 104 Z" fill="${c}"/>
    </svg>`,
  },
  vaso: {
    label: "Vaso",
    svg: (c) => `<svg viewBox="0 0 120 150" width="120" height="150" role="img" aria-label="Vaso">
      <ellipse cx="60" cy="140" rx="34" ry="7" fill="#00000055"/>
      <path d="M46 18 h28 v14 c0 8 10 12 12 26 c2 18 -6 30 -8 44 c-1 10 -4 28 -18 28 c-14 0 -17 -18 -18 -28 c-2 -14 -10 -26 -8 -44 c2 -14 12 -18 12 -26 Z" fill="${c}"/>
      <rect x="42" y="12" width="36" height="8" rx="4" fill="${c}"/>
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
