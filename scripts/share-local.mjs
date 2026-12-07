// Tries sharing against a sharing server running on this machine: the
// extension's own sharing code sending real requests to the real Worker.
//
//   In worker/api, once:   copy .dev.vars.example to .dev.vars
//                          npx wrangler d1 migrations apply blob-test --local --env test
//   In worker/api:         npx wrangler dev --env test --port 8787
//   In the repository:     npm run test:share -- --url http://127.0.0.1:8787
//
// The tests are in tests/local/share-local.test.ts. They sign in through the
// server's test-only sign-in, which exists only on a developer's machine and
// on the test copy, and delete the accounts they made when they finish. This
// refuses any address that is not on this machine.
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
const base = args[args.indexOf('--url') + 1]?.replace(/\/+$/, '');
if (!args.includes('--url') || !base || !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(base)) {
  console.error('Give a server on this machine: --url http://127.0.0.1:8787');
  process.exit(2);
}

const result = spawnSync('npx', ['vitest', 'run', '--config', 'vitest.local.config.ts'], {
  stdio: 'inherit',
  shell: true,
  env: { ...process.env, BLOB_LOCAL_API: base },
});
process.exit(result.status ?? 1);
