import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const distDir = join(root, 'dist');

rmSync(distDir, { recursive: true, force: true });
mkdirSync(distDir, { recursive: true });

if (existsSync(join(root, 'index.html'))) {
  cpSync(join(root, 'index.html'), join(distDir, 'index.html'));
}

if (existsSync(join(root, 'assets'))) {
  cpSync(join(root, 'assets'), join(distDir, 'assets'), { recursive: true });
}

if (existsSync(join(root, 'public'))) {
  cpSync(join(root, 'public'), distDir, { recursive: true });
}

const webMcpPolyfill = join(root, 'node_modules', '@mcp-b', 'global', 'dist', 'index.iife.js');
if (existsSync(webMcpPolyfill)) {
  mkdirSync(join(distDir, 'assets'), { recursive: true });
  cpSync(webMcpPolyfill, join(distDir, 'assets', 'mcp-b-global.iife.js'));
}

console.log('Built static assets into dist/');
