import { fileURLToPath } from 'node:url';
import { build, preview } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const config = {
  root: fileURLToPath(new URL('../tests/visual/auth/', import.meta.url)),
  configFile: false,
  resolve: { alias: { '@': root } },
  build: { outDir: fileURLToPath(new URL('../.output/auth-preview/', import.meta.url)), emptyOutDir: true },
  preview: { host: '127.0.0.1', port: 43118, strictPort: true },
};
await build(config);
const server = await preview(config);
server.printUrls();
