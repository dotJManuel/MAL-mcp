// Bundles the server. Without arguments, into what Vercel deploys
// (https://vercel.com/docs/build-output-api); with --dev, runs it locally.
import { spawn } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';

import { build, context } from 'esbuild';

const { version } = JSON.parse(await readFile('package.json', 'utf8'));

const options = {
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  sourcemap: 'linked',
  alias: { 'cloudflare:workers': './src/platform/cloudflare-workers.ts' },
  define: { SERVER_VERSION: JSON.stringify(version) },
  // Some dependencies are CommonJS and call require().
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
  logLevel: 'warning',
};

if (process.argv.includes('--dev')) {
  const outfile = 'dist/dev.mjs';
  const watcher = await context({ ...options, entryPoints: ['src/dev.ts'], outfile });
  await watcher.rebuild();
  await watcher.watch();
  const server = spawn(
    process.execPath,
    ['--env-file-if-exists=.env', '--enable-source-maps', '--watch', outfile],
    { stdio: 'inherit' },
  );
  server.on('exit', (code) => process.exit(code ?? 0));
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.kill());
} else {
  const output = '.vercel/output';
  const fn = `${output}/functions/index.func`;
  await rm(output, { recursive: true, force: true });
  await mkdir(fn, { recursive: true });
  await build({ ...options, entryPoints: ['src/vercel.ts'], outfile: `${fn}/index.mjs` });
  await writeFile(
    `${fn}/.vc-config.json`,
    JSON.stringify({
      runtime: 'nodejs24.x',
      handler: 'index.mjs',
      launcherType: 'Nodejs',
      supportsResponseStreaming: true,
      maxDuration: 60,
      // Next to the database: every request talks to it.
      regions: ['iad1'],
    }),
  );
  await writeFile(
    `${output}/config.json`,
    JSON.stringify({
      version: 3,
      routes: [{ src: '/.*', dest: '/index' }],
      crons: [{ path: '/internal/cleanup', schedule: '17 4 * * *' }],
    }),
  );
}
