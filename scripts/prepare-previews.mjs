import sharp from 'sharp';
import { readdirSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
// Only reduced previews belong in the public build.
const signsDir = join(root, 'public', 'wall-signs');
const originals = join(root, 'private', 'wall-signs');
mkdirSync(signsDir, { recursive: true });
for (const file of readdirSync(originals).filter(name => /^\d+\.png$/.test(name))) {
  const locked = Number.parseInt(file, 10) > 2;
  const preview = sharp(join(originals, file)).resize({ width: 420, withoutEnlargement: true });
  if (locked) {
    const icon = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="108" height="108">
      <circle cx="54" cy="54" r="51" fill="#2e104d" fill-opacity=".91"/>
      <g stroke="#ffe197" stroke-width="5" fill="none">
        <rect x="33" y="48" width="42" height="34" rx="6"/>
        <path d="M40 48V37a14 14 0 0 1 28 0v11M54 60v10" stroke-linecap="round"/>
      </g></svg>`);
    preview.blur(16).composite([{input:icon,gravity:'centre'}]);
  }
  const name = (locked ? 'locked-' : '') + file.replace('.png', '.webp');
  await preview.webp({quality:82}).toFile(join(signsDir, name));
}
