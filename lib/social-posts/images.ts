import fontkit from "@pdf-lib/fontkit";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";

/**
 * The images posted to the Telegram channel and as Instagram and Facebook stories. Everything that never changes (wave, title, logo,
 * address) is a ready-made picture in ./assets; only the day's numbers and labels are drawn here,
 * as outlines from the site's own font files, so no browser or installed font is needed.
 * All positions are in the design's own space: 1080 x 1080, or 1080 x 1920 for a story.
 */
export type ChannelRoute = { rate: number; previous: number | null; open: boolean };
/** ir_au: Iran to Australia (customer buys AUD, lower is better). au_ir: Australia to Iran (higher is better). */
export type ChannelRates = { ir_au: ChannelRoute; au_ir: ChannelRoute };
export type ChannelDirection = keyof ChannelRates;
export type SpecialRate = { direction: ChannelDirection; rate: number; daily: number };

export const DIRECTION_LABEL: Record<ChannelDirection, string> = { ir_au: "ایران به استرالیا", au_ir: "استرالیا به ایران" };
export const toFa = (value: number) => value.toLocaleString("fa-IR", { maximumFractionDigits: 0 });

const INK = "#1B1464", MUTED = "#5B5687", OFF = "#9AA3BF", GOOD = "#0B7F4B";
const WARM = "#ff3f8e", MID = "#b04df2", COOL = "#4c55f5";

/** The parts of the font library used here; its own types leave out the direction and path moves. */
type Glyph = { path: { translate(x: number, y: number): { toSVG(): string } } };
type Font = {
  unitsPerEm: number;
  layout(text: string, features?: undefined, script?: undefined, language?: undefined, direction?: "ltr" | "rtl"):
    { glyphs: Glyph[]; positions: { xAdvance: number; xOffset: number; yOffset: number }[] };
};
let fonts: Promise<{ bold: Font; medium: Font }> | undefined;
const loadFonts = () => fonts ??= Promise.all(["IRANSansX-Bold.ttf", "IRANSansX-Medium.woff2"].map(async (file) =>
  fontkit.create(await readFile(join(process.cwd(), "public/fonts", file))) as unknown as Font))
  .then(([bold, medium]) => ({ bold, medium }))
  .catch((error) => { fonts = undefined; throw error; });

type Text = { font: Font; size: number; y: number; fill: string; left?: number; right?: number; maxWidth?: number };
type Drawn = { svg: string; left: number; width: number; size: number };

/**
 * The glyphs of one line from left to right. The font library lays a whole Persian line out
 * right to left, digits included, which would print 195,000 as 000,591. So numbers are laid
 * out on their own, left to right, and the pieces are then placed from right to left.
 */
export function visualGlyphs(font: Font, text: string) {
  const pieces = text.match(/[۰-۹0-9]+(?:[٬٫,.:/][۰-۹0-9]+)*|[^۰-۹0-9]+/g) ?? [];
  return pieces.reverse().flatMap((piece) => {
    const isNumber = /[۰-۹0-9]/.test(piece);
    const run = font.layout(piece, undefined, undefined, undefined, isNumber ? "ltr" : "rtl");
    return run.glyphs.map((glyph, index) => ({ glyph, at: run.positions[index] }));
  });
}

/** One line of text as outlines, its baseline at y and its left or right edge given. */
function draw(text: string, { font, size, y, fill, left, right, maxWidth }: Text): Drawn {
  const glyphs = visualGlyphs(font, text);
  const units = glyphs.reduce((sum, { at }) => sum + at.xAdvance, 0);
  const natural = (units * size) / font.unitsPerEm;
  const fitted = maxWidth && natural > maxWidth ? (size * maxWidth) / natural : size;
  const scale = fitted / font.unitsPerEm, width = units * scale;
  const start = left ?? (right ?? 0) - width;
  let x = 0;
  // One path for the whole line, so a gradient runs across all of it.
  const outline = glyphs.map(({ glyph, at }) => {
    const d = glyph.path.translate(x + at.xOffset, at.yOffset).toSVG();
    x += at.xAdvance;
    return d;
  }).join("");
  return { svg: `<path fill="${fill}" transform="translate(${start.toFixed(2)} ${y.toFixed(2)}) scale(${scale.toFixed(6)} ${(-scale).toFixed(6)})" d="${outline}"/>`, left: start, width, size: fitted };
}

/** The only format Instagram takes, and a third of the size of a PNG. */
const JPEG = { quality: 93, chromaSubsampling: "4:4:4" };
const asset = (name: string) => readFile(join(process.cwd(), "lib/social-posts/assets", `${name}.png`));

async function compose(background: "rates" | "special", body: string) {
  const overlay = `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="1280" viewBox="0 0 1080 1080">${body}</svg>`;
  return sharp(await asset(background)).composite([{ input: Buffer.from(overlay) }]).jpeg(JPEG).toBuffer();
}

async function composeStory(background: "story-rates" | "story-special", body: string) {
  const overlay = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920">${body}</svg>`;
  return sharp(await asset(background)).composite([{ input: Buffer.from(overlay) }]).jpeg(JPEG).toBuffer();
}

/** Open directions first. */
export const inOrder = (rates: ChannelRates) =>
  (["ir_au", "au_ir"] as const).slice().sort((a, b) => Number(rates[b].open) - Number(rates[a].open));

/** A number's colours run from the sending side's to the receiving side's; Iran is warm, Australia cool. */
function numberGradient(id: string, direction: ChannelDirection, number: Drawn, font: Font) {
  const [from, to] = direction === "ir_au" ? [COOL, WARM] : [WARM, COOL];
  // The gradient is in the outline's own units, so it always spans exactly the number.
  const span = (number.width * font.unitsPerEm) / number.size;
  return `<defs><linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${span.toFixed(0)}" y2="0"><stop offset=".02" stop-color="${from}"/><stop offset=".5" stop-color="${MID}"/><stop offset=".98" stop-color="${to}"/></linearGradient></defs>`;
}

const arrow = (up: boolean, x: number, y: number, size: number, colour: string) =>
  `<path transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${size / 24})" d="${up ? "M12 20V4M5 11l7-7 7 7" : "M12 4v16M5 13l7 7 7-7"}" fill="none" stroke="${colour}" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>`;

/** "1,000 Toman cheaper than yesterday", with whether it is good news for the customer. */
export function changeNote(direction: ChannelDirection, route: ChannelRoute) {
  if (!route.previous) return null;
  const diff = route.rate - route.previous;
  if (!diff) return { text: "بدون تغییر نسبت به دیروز", up: null, good: false };
  const up = diff > 0;
  const word = direction === "ir_au" ? (up ? "گران‌تر از دیروز" : "ارزان‌تر از دیروز") : (up ? "بیشتر از دیروز" : "کمتر از دیروز");
  return { text: `${toFa(Math.abs(diff))} تومان ${word}`, up, good: direction === "ir_au" ? !up : up };
}

/** The day's rates: the open route first, a closed one greyed with an orange label. */
export async function renderRateImage(rates: ChannelRates): Promise<Buffer> {
  const { bold, medium } = await loadFonts();
  const body = inOrder(rates).map((direction, index) => {
    const route = rates[direction], top = 372 + index * 279;
    const note = route.open ? changeNote(direction, route) : null;
    const parts: string[] = [];
    const unit = draw("تومان", { font: medium, size: 38, left: 64, y: top + 171.5, fill: route.open ? MUTED : OFF });
    const number = draw(toFa(route.rate), { font: bold, size: 128, left: 175.7, y: top + 171.5, fill: route.open ? `url(#n${index})` : OFF, maxWidth: 425 });
    parts.push(numberGradient(`n${index}`, direction, number, bold));
    parts.push(unit.svg, number.svg);
    const wayY = top + (route.open ? (note ? 126.2 : 158) : 116.7);
    parts.push(draw(DIRECTION_LABEL[direction], { font: bold, size: 58, right: 1016, y: wayY, fill: route.open ? INK : OFF }).svg);
    if (!route.open) {
      const label = draw("موقتاً غیرفعال", { font: bold, size: 31, right: 966, y: top + 193.7, fill: "#fff" });
      const left = label.left - 24;
      parts.push(`<rect x="${left.toFixed(1)}" y="${top + 154.8}" width="${(1016 - left).toFixed(1)}" height="62.5" rx="31.25" fill="#EA580C"/><circle cx="985" cy="${top + 186.1}" r="7" fill="#fff"/>`, label.svg);
    } else if (note) {
      const fill = note.good ? GOOD : MUTED, moved = note.up !== null;
      parts.push(draw(note.text, { font: medium, size: 33, right: moved ? 978 : 1016, y: top + 190.3, fill, maxWidth: moved ? 354 : 392 }).svg);
      if (note.up !== null) parts.push(arrow(note.up, 990, top + 170.1, 26, fill));
    }
    return parts.join("");
  }).join("");
  return compose("rates", body);
}

/** A special rate: the whole page is the wave and the offer stands on a white card, the day's rate struck through beside the saving. */
export async function renderSpecialImage({ direction, rate, daily }: SpecialRate): Promise<Buffer> {
  const { bold, medium } = await loadFonts();
  const number = draw(toFa(rate), { font: bold, size: 190, right: 931, y: 594, fill: INK, maxWidth: 672 });
  const word = draw("قیمت روز ", { font: medium, size: 40, right: 936, y: 718, fill: MUTED });
  const was = draw(toFa(daily), { font: medium, size: 40, right: word.left, y: 718, fill: MUTED });
  const saving = `${toFa(Math.abs(daily - rate))} تومان ${direction === "ir_au" ? "ارزان‌تر" : "بیشتر"}`;
  return compose("special", [
    draw(DIRECTION_LABEL[direction], { font: bold, size: 60, right: 936, y: 376, fill: INK }).svg,
    number.svg,
    draw("تومان", { font: medium, size: 42, right: number.left - 20, y: 594, fill: MUTED }).svg,
    word.svg, was.svg,
    `<rect x="${(was.left - 2).toFixed(1)}" y="703" width="${(was.width + 4).toFixed(1)}" height="4" fill="${WARM}"/>`,
    draw(saving, { font: bold, size: 46, right: was.left - 28, y: 719, fill: GOOD, maxWidth: was.left - 28 - 144 }).svg,
  ].join(""));
}

/** The day a story is about, in the Persian calendar: "Friday 11 Dey 1405". */
export function persianDate(date: string) {
  const parts = new Intl.DateTimeFormat("fa-IR-u-ca-persian", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" })
    .formatToParts(new Date(`${date}T00:00:00Z`));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("weekday")} ${part("day")} ${part("month")} ${part("year")}`;
}

/** The day's rates as a story. It carries the date, since a story has no date sticker beside it. */
export async function renderRateStory(rates: ChannelRates, date: string): Promise<Buffer> {
  const { bold, medium } = await loadFonts();
  const rows = inOrder(rates).map((direction, index) => {
    const route = rates[direction], down = index * 372;
    const note = route.open ? changeNote(direction, route) : null;
    const number = draw(toFa(route.rate), { font: bold, size: 190, right: 996.4, y: 1112.4 + down, fill: route.open ? `url(#s${index})` : OFF, maxWidth: 780 });
    const parts = [
      numberGradient(`s${index}`, direction, number, bold), number.svg,
      draw("تومان", { font: medium, size: 50, right: number.left - 31.6, y: 1112.4 + down, fill: route.open ? MUTED : OFF }).svg,
      draw(DIRECTION_LABEL[direction], { font: bold, size: 66, right: 1004, y: 894 + down, fill: route.open ? INK : OFF }).svg,
    ];
    if (!route.open) {
      const label = draw("موقتاً غیرفعال", { font: bold, size: 35, left: 102, y: 886.7 + down, fill: "#fff" });
      parts.push(`<rect x="76" y="${843.9 + down}" width="${(label.width + 80).toFixed(1)}" height="68.5" rx="34.25" fill="#EA580C"/><circle cx="${(122.5 + label.width).toFixed(1)}" cy="${878.2 + down}" r="7.5" fill="#fff"/>`, label.svg);
    } else if (note) {
      const fill = note.good ? GOOD : MUTED;
      const text = draw(note.text, { font: medium, size: 37, left: 76, y: 886.3 + down, fill, maxWidth: 440 });
      parts.push(text.svg);
      if (note.up !== null) parts.push(arrow(note.up, 88 + text.width, 863.2 + down, 30, fill));
    }
    return parts.join("");
  });
  return composeStory("story-rates", [draw(persianDate(date), { font: medium, size: 46, right: 1000, y: 715, fill: MUTED }).svg, ...rows].join(""));
}

/** A special rate as a story. */
export async function renderSpecialStory({ direction, rate, daily }: SpecialRate): Promise<Buffer> {
  const { bold, medium } = await loadFonts();
  const number = draw(toFa(rate), { font: bold, size: 192, right: 930, y: 1047.4, fill: INK, maxWidth: 664 });
  const word = draw("قیمت روز ", { font: medium, size: 46, right: 934, y: 1207, fill: MUTED });
  const was = draw(toFa(daily), { font: medium, size: 46, right: word.left, y: 1207, fill: MUTED });
  const saving = `${toFa(Math.abs(daily - rate))} تومان ${direction === "ir_au" ? "ارزان‌تر" : "بیشتر"}`;
  return composeStory("story-special", [
    draw(DIRECTION_LABEL[direction], { font: bold, size: 76, right: 934, y: 827, fill: INK }).svg,
    number.svg,
    draw("تومان", { font: medium, size: 46, right: number.left - 24, y: 1047.4, fill: MUTED }).svg,
    word.svg, was.svg,
    `<rect x="${(was.left - 2).toFixed(1)}" y="1190" width="${(was.width + 4).toFixed(1)}" height="4" fill="${WARM}"/>`,
    draw(saving, { font: bold, size: 54, left: 146, y: 1207, fill: GOOD, maxWidth: was.left - 28 - 146 }).svg,
  ].join(""));
}
