// Applies a client's branding colors on top of the standard theme by writing one <style>
// element. With no colors set, the element is removed and the standard look is untouched.

const STYLE_ID = "brand-theme";
const HEX = /^#[0-9a-f]{6}$/i;

// Dark or light text, whichever reads better on the given background.
export function contrastText(hex) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance > 0.45 ? "#16232f" : "#ffffff";
}

export function applyBrandTheme({ accent, header } = {}) {
  let el = document.getElementById(STYLE_ID);
  const rules = [];

  if (accent && HEX.test(accent)) {
    rules.push(`:root {
  --accent: ${accent};
  --accent-soft: color-mix(in srgb, ${accent} 12%, #ffffff);
  --accent-contrast: ${contrastText(accent)};
}
@media (prefers-color-scheme: dark) {
  :root {
    --accent: color-mix(in srgb, ${accent} 60%, #ffffff);
    --accent-soft: color-mix(in srgb, ${accent} 28%, #101720);
    --accent-contrast: #0d1b24;
  }
}`);
  }

  if (header && HEX.test(header)) {
    const fg = contrastText(header);
    rules.push(`.app-nav {
  background: ${header};
  border-bottom-color: ${header};
  color: ${fg};
}
.app-nav nav a, .app-nav-user { color: ${fg}; opacity: 0.85; }
.app-nav nav a.active { color: ${fg}; opacity: 1; border-bottom-color: ${fg}; }
.app-nav .nav-toggle { color: ${fg}; border-color: ${fg}; }`);
  }

  if (rules.length === 0) {
    el?.remove();
    return;
  }
  if (!el) {
    el = document.createElement("style");
    el.id = STYLE_ID;
    document.head.appendChild(el);
  }
  el.textContent = rules.join("\n");
}
