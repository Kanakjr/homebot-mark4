/** The player's background, made from the cover: the same recipe as CoverColours in the app. */
type RGB = [number, number, number];

function hsb([r, g, b]: RGB): RGB {
  const top = Math.max(r, g, b);
  const d = top - Math.min(r, g, b);
  const h = d === 0 ? 0 : top === r ? ((g - b) / d + 6) % 6 : top === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, top ? d / top : 0, top];
}
function rgb(h: number, s: number, b: number): RGB {
  const f = (n: number) => {
    const k = (n + h * 6) % 6;
    return b - b * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return [f(5), f(3), f(1)];
}
const linear = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
/** How well white text reads on it; 3.6 and up is fine for these large words. */
export const whiteContrast = ([r, g, b]: RGB) => 1.05 / (0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b) + 0.05);

export const plainColours = (dark: boolean) => (dark ? ["#3b2c66", "#2e1f52", "#191234"] : ["#7a5cff", "#8a3fc0", "#3b1d5e"]);

/** `pixels` is RGBA, 0 to 255. */
export function coverColours(pixels: ArrayLike<number>, dark: boolean): string[] {
  const weight = new Array<number>(24).fill(0);
  const rich = new Array<number>(24).fill(0);
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    const [h, s, b] = hsb([pixels[i] / 255, pixels[i + 1] / 255, pixels[i + 2] / 255]);
    const k = Math.min(23, Math.floor(h * 24));
    weight[k] += s * b;
    rich[k] += s * b * s;
  }
  const best = (ok: (k: number) => boolean) => weight.reduce((a, w, k) => (ok(k) && (a < 0 || w > weight[a]) ? k : a), -1);
  const top = best(() => true);
  if (weight[top] <= 4) return dark ? ["#3a4358", "#2a3145", "#171b2a"] : ["#6c7a96", "#46516c", "#23293c"]; // black and white
  const far = best((k) => Math.min(Math.abs(k - top), 24 - Math.abs(k - top)) > 2);
  const other = weight[far] > weight[top] * 0.3 ? far : (top + 23) % 24;
  const sat = Math.min(0.78, Math.max(0.45, rich[top] / weight[top]));
  const shade = (k: number, s: number, bright: number) => {
    let b = dark ? bright * 0.6 : bright;
    const hue = (k + 0.5) / 24;
    while (b > 0.2 && whiteContrast(rgb(hue, s, b)) < 3.6) b -= 0.03;
    return `#${rgb(hue, s, b).map((x) => Math.round(x * 255).toString(16).padStart(2, "0")).join("")}`;
  };
  return [shade(top, sat, 0.78), shade(other, Math.min(0.8, sat + 0.1), 0.6), shade(other, 0.6, 0.27)];
}
