import { fileURLToPath } from 'node:url';
import { build, preview } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const share = process.argv.includes('--share');
const screen = share ? 'share' : 'auth';
const config = {
  root: fileURLToPath(new URL(`../tests/visual/${screen}/`, import.meta.url)),
  configFile: false,
  resolve: { alias: { '@': root } },
  build: { outDir: fileURLToPath(new URL(`../.output/${screen}-preview/`, import.meta.url)), emptyOutDir: true },
  preview: { host: '127.0.0.1', port: share ? 43119 : 43118, strictPort: true },
};
await build(config);
const server = await preview(config);
server.printUrls();
