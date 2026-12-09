// Download coin/stock logos from Hyperliquid into public/coins and work out each logo's main colour,
// darkened if needed so it stays readable as text on white. Writes lib/coin-colors.json.
// Run: node scripts/fetch-logos.mjs   (re-run when new coins are listed; existing files are skipped)
import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const OUT = "public/coins";
const db = new DatabaseSync(process.env.HL_DB_PATH ?? "data/hl.db", { readOnly: true });
const coins = db.prepare("SELECT coin FROM prices WHERE coin NOT LIKE '@%' ORDER BY coin").all().map((r) => r.coin)
  .filter((c) => !c.includes(":") || c.startsWith("xyz:"));
mkdirSync(OUT, { recursive: true });

export const fileOf = (coin) => coin.replace(":", "_") + ".svg";

// ---------------------------------------------------------------- colour maths (sRGB <-> OKLCH)
const hexToRgb = (h) => {
  h = h.replace("#", "");
  if (h.length === 3) h = [...h].map((c) => c + c).join("");
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
};
const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const unlin = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
function toOklch([r, g, b]) {
  [r, g, b] = [r, g, b].map(lin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L, Math.hypot(A, B), Math.atan2(B, A)];
}
function fromOklch([L, C, H]) {
  const A = C * Math.cos(H), B = C * Math.sin(H);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  const rgb = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return rgb.map((c) => Math.min(1, Math.max(0, unlin(c))));
}
const luminance = (rgb) => { const [r, g, b] = rgb.map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrastOnWhite = (rgb) => 1.05 / (luminance(rgb) + 0.05);
const toHex = (rgb) => "#" + rgb.map((c) => Math.round(c * 255).toString(16).padStart(2, "0")).join("");

/** Same hue, lowered lightness until it reads as text on white (WCAG 4.5:1). */
function readable(hex) {
  let [L, C, H] = toOklch(hexToRgb(hex));
  let rgb = fromOklch([L, C, H]);
  while (contrastOnWhite(rgb) < 4.5 && L > 0.05) { L -= 0.01; C = Math.min(C, 0.2); rgb = fromOklch([L, C, H]); }
  return toHex(rgb);
}

// ---------------------------------------------------------------- main colour of an SVG
const NAMED = { white: "#ffffff", black: "#000000", red: "#ff0000", blue: "#0000ff", green: "#008000", orange: "#ffa500", yellow: "#ffff00", purple: "#800080" };
function mainColor(svg) {
  const counts = new Map();
  const re = /(?:fill|stop-color|stroke|color)\s*[:=]\s*["']?\s*(#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b|rgb\([^)]*\)|[a-z]+)/g;
  for (const m of svg.matchAll(re)) {
    let v = m[1].toLowerCase();
    if (v.startsWith("rgb")) {
      const n = v.match(/[\d.]+/g)?.slice(0, 3).map(Number);
      if (!n || n.length < 3) continue;
      v = toHex(n.map((x) => x / 255));
    } else if (!v.startsWith("#")) {
      v = NAMED[v];
      if (!v) continue;
    }
    counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  // Prefer colourful colours; white/grey/black backgrounds only if nothing else.
  let best = null, bestScore = -1;
  for (const [hex, n] of counts) {
    const [L, C] = toOklch(hexToRgb(hex));
    const colourful = C > 0.04 && L > 0.12 && L < 0.97;
    const score = (colourful ? 1000 : 0) + n * (0.5 + C * 4);
    if (score > bestScore) { best = hex; bestScore = score; }
  }
  if (!best) return null;
  const [, C] = toOklch(hexToRgb(best));
  return C > 0.04 ? best : null; // grey/black logo: no brand colour, use the default ink
}

// Logos drawn in grey on Hyperliquid whose brand colour is well known.
const OVERRIDES = { ETH: "#627eea" };

// ---------------------------------------------------------------- run
const colors = {};
let fetched = 0, missing = 0;
for (const coin of coins) {
  const file = `${OUT}/${fileOf(coin)}`;
  let svg = existsSync(file) ? readFileSync(file, "utf8") : null;
  if (!svg) {
    // kPEPE, kSHIB… are 1000× contracts: same logo as the base token.
    const name = /^k[A-Z]/.test(coin) ? coin.slice(1) : coin;
    const res = await fetch(`https://app.hyperliquid.xyz/coins/${encodeURIComponent(name)}.svg`, { signal: AbortSignal.timeout(15_000) }).catch(() => null);
    const type = res?.headers.get("content-type") ?? "";
    if (!res?.ok || !type.includes("svg")) { missing++; continue; }
    svg = await res.text();
    // Strip anything active; these are only ever shown through <img>, but keep the files inert anyway.
    svg = svg.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/\son\w+\s*=\s*("[^"]*"|'[^']*')/gi, "");
    writeFileSync(file, svg);
    fetched++;
    await new Promise((r) => setTimeout(r, 60));
  }
  const c = OVERRIDES[coin] ?? mainColor(svg);
  colors[coin] = { logo: true, color: c ? readable(c) : null, raw: c };
}
writeFileSync("lib/coin-colors.json", JSON.stringify(colors, null, 1) + "\n");
const withColor = Object.values(colors).filter((v) => v.color).length;
console.log(`${coins.length} coins: ${fetched} downloaded, ${Object.keys(colors).length} with logo, ${withColor} with a brand colour, ${missing} without logo`);
