// Regenerates the installed-app icons, favicon, notification badge and PDF logo from the vector
// brand files in public/images/brand (the "Kamar" Z mark, chosen December 2026).
// Run: node scripts/generate-app-icons.mjs
//
// The logo is a white Z on a cobalt tile. Where a platform rounds or crops the icon itself
// (iPhone Home Screen, Android maskable icons) the cobalt runs to the edges; everywhere else the
// tile keeps its own rounded corners on a transparent background.
import sharp from "sharp";
import { readFileSync, writeFileSync } from "node:fs";

const path = (name) => new URL(`../public/images/${name}`, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const svg = (name) => readFileSync(path(`brand/${name}`));
const png = (name, size) => sharp(svg(name), { density: 600 }).resize(size, size).png({ compressionLevel: 9 });

// "any": Windows/macOS install, browser UI, notification icon, email logo.
await png("zarman-mark.svg", 192).toFile(path("icon-192.png"));
await png("zarman-mark.svg", 512).toFile(path("icon-512.png"));
// "maskable": Android crops it to its own shape; the Z stays well inside the 80% safe zone.
await png("zarman-mark-square.svg", 192).toFile(path("icon-maskable-192.png"));
await png("zarman-mark-square.svg", 512).toFile(path("icon-maskable-512.png"));
// iPhone rounds the corners itself and needs an opaque square.
await png("zarman-mark-square.svg", 180).flatten({ background: "#1E49E2" }).toFile(path("apple-touch-icon.png"));
// PDF receipt: the tile on the navy masthead, and a faint cobalt Z as the page watermark.
await png("zarman-mark.svg", 600).toFile(path("logo-email.png"));
await png("zarman-mark-on-white.svg", 600).toFile(path("brand/zarman-mark-on-white.png"));

// Android status-bar badge: only the alpha channel is used, so a white Z on transparency.
await png("zarman-badge.svg", 96).toFile(path("notification-badge.png"));

// favicon.ico: the sturdy small cut at 16, 32 and 48 px, stored as PNG images inside the ICO.
const sizes = [16, 32, 48];
const images = await Promise.all(sizes.map((size) => png("zarman-mark-favicon.svg", size).toBuffer()));
const header = Buffer.alloc(6 + 16 * sizes.length);
header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
sizes.forEach((size, index) => {
  const entry = 6 + 16 * index;
  header.writeUInt8(size, entry); header.writeUInt8(size, entry + 1);
  header.writeUInt8(0, entry + 2); header.writeUInt8(0, entry + 3);
  header.writeUInt16LE(1, entry + 4); header.writeUInt16LE(32, entry + 6);
  header.writeUInt32LE(images[index].length, entry + 8); header.writeUInt32LE(offset, entry + 12);
  offset += images[index].length;
});
writeFileSync(new URL("../app/favicon.ico", import.meta.url), Buffer.concat([header, ...images]));
console.log("App icons generated.");
