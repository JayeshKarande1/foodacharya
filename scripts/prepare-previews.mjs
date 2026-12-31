import sharp from 'sharp';
import { readdirSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
// Only reduced previews belong in the public build.
const signsDir = join(root, 'public', 'wall-signs');
const originals = join(root, 'private', 'wall-signs');
mkdirSync(signsDir, { recursive: true });
for (const file of readdirSync(originals).filter(name => /^\d+\.png$/.test(name))) {
  await sharp(join(originals, file))
    .resize({ width: 420, withoutEnlargement: true })
    .webp({ quality: 82 })
    .toFile(join(signsDir, file.replace('.png', '.webp')));
}
