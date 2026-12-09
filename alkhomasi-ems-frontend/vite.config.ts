import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
/// <reference types="vitest/config" />
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { endpointList } from './scripts/api-endpoints.mjs';

/**
 * A build identifier, with its PROVENANCE.
 *
 * Three sources, in order of how much they tell you, and the build says which
 * one it used rather than presenting all three as the same thing:
 *
 *   `env`       — CI supplied the commit sha. Identifies the code exactly.
 *   `git`       — read from the working tree. Identifies the code, unless the
 *                 tree was dirty, which is recorded separately.
 *   `timestamp` — neither was available. Identifies the BUILD and not the code,
 *                 which is still enough to tell two deploys apart and is not
 *                 enough to tell you what is in them.
 *
 * The last one is why this carries a source at all: a bare hex string that is
 * sometimes a commit and sometimes a clock reading is worse than no identifier,
 * because somebody will look it up in the repository.
 */
function resolveBuildId(): { id: string; source: 'env' | 'git' | 'timestamp'; dirty: boolean } {
  const fromEnv = process.env.VITE_BUILD_ID || process.env.GITHUB_SHA || process.env.COMMIT_SHA;
  if (fromEnv) return { id: fromEnv.slice(0, 12), source: 'env', dirty: false };
  try {
    const id = execSync('git rev-parse --short=12 HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
    const dirty = execSync('git status --porcelain', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim().length > 0;
    if (id) return { id, source: 'git', dirty };
  } catch {
    /* Not a git checkout, or git is not installed. Fall through. */
  }
  return { id: `t${Date.now().toString(36)}`, source: 'timestamp', dirty: false };
}

const BUILD = resolveBuildId();
const BUILT_AT = new Date().toISOString();

/**
 * Writes `build-info.json` into the output directory.
 *
 * A separate file rather than only a value inside the bundle, because the
 * question it answers — "which build is Hosting serving right now?" — has to be
 * answerable WITHOUT running the bundle. `curl https://<host>/build-info.json`
 * from anywhere, no sign-in, no console. It is served `no-cache` (see
 * firebase.json) so the answer is never the cached one.
 *
 * It is also what the running app compares itself against to notice it is
 * stale — see `src/config/buildInfo.ts`.
 */
function buildInfoPlugin(): Plugin {
  return {
    name: 'build-info',
    apply: 'build',
    closeBundle() {
      const outDir = path.resolve(__dirname, 'dist');
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(
        path.join(outDir, 'build-info.json'),
        `${JSON.stringify({ buildId: BUILD.id, source: BUILD.source, dirty: BUILD.dirty, builtAt: BUILT_AT }, null, 2)}\n`
      );
    },
  };
}

/** The npm package a module id belongs to (innermost node_modules), or null. */
function packageOf(id: string): string | null {
  const marker = '/node_modules/';
  const normalised = id.replace(/\\/g, '/');
  const at = normalised.lastIndexOf(marker);
  if (at === -1) return null;
  const parts = normalised.slice(at + marker.length).split('/');
  return parts[0].startsWith('@') ? `${parts[0]}/${parts[1]}` : parts[0];
}

const isAny = (...names: string[]) => (pkg: string) => names.includes(pkg);

/*
 * Vendor chunks by exact package name. Matching substrings ('react') swept most
 * of node_modules into one chunk and dragged the charting stack onto the login
 * page. Packages not listed are left to Rollup, next to their importers.
 */
const VENDOR_CHUNKS: Array<[string, (pkg: string) => boolean]> = [
  ['vendor-framework', isAny('react', 'react-dom', 'react-router', 'react-router-dom', 'scheduler', 'cookie', 'set-cookie-parser')],
  ['vendor-state', isAny('@reduxjs/toolkit', 'redux', 'react-redux', 'redux-thunk', 'immer', 'reselect', 'use-sync-external-store')],
  ['vendor-query', (pkg) => pkg.startsWith('@tanstack/')],
  [
    'vendor-charts',
    (pkg) => pkg === 'recharts' || pkg.startsWith('d3-') || isAny(
      'victory-vendor', 'internmap', 'decimal.js-light', 'es-toolkit', 'eventemitter3', 'tiny-invariant', 'react-is',
    )(pkg),
  ],
  ['vendor-motion', isAny('motion', 'framer-motion', 'motion-dom', 'motion-utils')],
  ['vendor-icons', isAny('lucide-react')],
  // Shared with recharts; kept apart so the app shell does not pull the chart chunk.
  ['vendor-ui', isAny('clsx', 'tailwind-merge', 'class-variance-authority')],
  ['vendor-forms', isAny('zod', 'react-hook-form', '@hookform/resolvers')],
];

/**
 * A production build must know where the API is.
 *
 * Without VITE_API_BASE_URL the app falls back to the relative `/api/v1`,
 * which on Firebase Hosting is answered by the SPA rewrite with index.html:
 * every call "succeeds" with a web page and sign-in cannot work. Hosting cannot
 * proxy to EC2, so the API must be named by its absolute https URL — unless the
 * deployment really serves the API on the same origin (VITE_API_SAME_ORIGIN).
 */
function assertProductionApiBase(mode: string): void {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const base = (process.env.VITE_API_BASE_URL ?? env.VITE_API_BASE_URL ?? '').trim();
  const sameOrigin = (process.env.VITE_API_SAME_ORIGIN ?? env.VITE_API_SAME_ORIGIN) === 'true';
  if (sameOrigin || /^https:\/\/[^/]+/i.test(base)) return;
  throw new Error([
    '',
    `  VITE_API_BASE_URL is ${base ? `"${base}"` : 'not set'} for a production build.`,
    '  Set it to the API\'s absolute https address, e.g. in .env.production:',
    '',
    '    VITE_API_BASE_URL=https://api.example.com/api/v1',
    '',
    '  (Only if this build is served from the same origin as the API, set',
    '  VITE_API_SAME_ORIGIN=true instead.)',
    '',
  ].join('\n'));
}

export default defineConfig(({ command, mode }) => {
  if (command === 'build' && mode === 'production') assertProductionApiBase(mode);
  // .env files are not in process.env inside this config; read them (shell variables still win).
  const fileEnv = loadEnv(mode, process.cwd(), '');
  const devPort = Number(fileEnv.VITE_DEV_PORT || 3000);
  if (!Number.isInteger(devPort) || devPort < 1 || devPort > 65535) {
    throw new Error(`VITE_DEV_PORT is not a valid port: ${fileEnv.VITE_DEV_PORT}`);
  }
  return {
    define: {
      __BUILD_ID__: JSON.stringify(BUILD.id),
      __BUILD_SOURCE__: JSON.stringify(BUILD.source),
      __BUILD_DIRTY__: JSON.stringify(BUILD.dirty),
      __BUILT_AT__: JSON.stringify(BUILT_AT),
      // What this build calls, so it can ask the API which of these it lacks.
      __API_ENDPOINTS__: JSON.stringify(endpointList(path.resolve(__dirname, 'src'))),
    },
    plugins: [react(), tailwindcss(), buildInfoPlugin()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    build: {
      chunkSizeWarningLimit: 1000,
      target: 'es2022',
      cssCodeSplit: true,
      rollupOptions: {
        output: {
          manualChunks(id) {
            const pkg = packageOf(id);
            return pkg ? VENDOR_CHUNKS.find(([, test]) => test(pkg))?.[0] : undefined;
          },
        },
      },
    },
    test: {
      environment: 'jsdom',
      include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
      restoreMocks: true,
      // West of UTC, so a date-key parsed as UTC would show the previous day.
      env: { TZ: 'America/Los_Angeles' },
    },
    server: {
      /*
       * Every address, IPv6 included where the machine has it. Bound to
       * 0.0.0.0 only, it could share port 3000 with a program on [::]:3000
       * (Docker Desktop and WSL publish there) without any "in use" error, and
       * browsers try ::1 first for "localhost", so the page came from that
       * program. Bound to both, that clash is refused like any other.
       */
      host: true,
      port: devPort,
      /*
       * Never drift to the next free port: if 3000 is taken (another project),
       * http://localhost:3000 would show THAT project while this one runs on
       * 3001 unnoticed. Refuse instead, and say how to choose another port.
       */
      strictPort: true,
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
      // Proxying /api keeps the browser on a single origin in development, so
      // the httpOnly refresh cookie is treated as first-party and no CORS
      // preflight is needed.
      proxy: {
        '/api': {
          target: fileEnv.VITE_API_PROXY_TARGET || 'http://localhost:5000',
          changeOrigin: true,
          secure: false,
        },
      },
    },
  };
});
