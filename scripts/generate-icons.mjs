// Erzeugt die PNG-Symbole aus app/icons/icon.svg.
// Aufruf: npm run icons (nur nötig, wenn sich das SVG ändert)
import { readFile, writeFile } from 'node:fs/promises';
import { Resvg } from '@resvg/resvg-js';

const dir = new URL('../app/icons/', import.meta.url);
const svg = await readFile(new URL('icon.svg', dir), 'utf8');

const sizes = {
  'apple-touch-icon.png': 180,
  'icon-192.png': 192,
  'icon-512.png': 512,
};

for (const [name, size] of Object.entries(sizes)) {
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng();
  await writeFile(new URL(name, dir), png);
  console.log(`${name} (${size}px)`);
}
