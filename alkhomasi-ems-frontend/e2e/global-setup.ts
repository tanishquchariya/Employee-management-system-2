/**
 * Boots a real stack for the browser journeys: builds a fresh `ems_e2e_*`
 * database with the backend's `db:reset` (drop, db:setup, demo data), starts the API on it and serves a production build of this app,
 * then returns the teardown (stop both, drop the database, clear Redis keys).
 *
 * With E2E_BASE_URL set, nothing is started: the suite runs against servers
 * you already have up (E2E_MONGODB_URI must then name their database).
 */
import { spawn, spawnSync, type ChildProcess } from 'child_process';
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = path.resolve(HERE, '..');
const BACKEND_DIR = path.resolve(process.env.BACKEND_DIR || path.join(FRONTEND_DIR, '../alkhomasi-ems-backend'));
const LOG_DIR = path.join(FRONTEND_DIR, 'test-results', 'e2e-servers');

const API_PORT = Number(process.env.E2E_API_PORT || 5180);
const WEB_PORT = Number(process.env.E2E_WEB_PORT || 4180);
const MONGO_BASE = process.env.E2E_MONGODB_BASE || 'mongodb://127.0.0.1:27017/?replicaSet=rs0';
const REDIS_URL = process.env.E2E_REDIS_URL || 'redis://127.0.0.1:6379/2';
const REDIS_PREFIX = 'ems_e2e:';

function mongoUriFor(dbName: string): string {
  const url = new URL(MONGO_BASE);
  url.pathname = `/${dbName}`;
  return url.toString();
}

function backendRequire(name: string) {
  return createRequire(path.join(BACKEND_DIR, 'package.json'))(name);
}

async function waitFor(url: string, label: string, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;
  let last = '';
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
      last = `HTTP ${res.status}`;
    } catch (error) {
      last = (error as Error).message;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`${label} did not come up at ${url} (${last}). Logs: ${LOG_DIR}`);
}

function start(label: string, command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv): ChildProcess {
  const out = fs.openSync(path.join(LOG_DIR, `${label}.log`), 'w');
  // Own process group, so teardown stops the whole tree.
  return spawn(command, args, { cwd, env, stdio: ['ignore', out, out], detached: true });
}

function stop(child: ChildProcess | undefined) {
  if (!child?.pid || child.exitCode !== null) return;
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    /* already gone */
  }
}

async function dropDatabase(uri: string) {
  const mongoose = backendRequire('mongoose');
  const conn = await mongoose.createConnection(uri, { serverSelectionTimeoutMS: 5000 }).asPromise();
  try {
    await conn.dropDatabase();
  } finally {
    await conn.close();
  }
}

async function clearRedis() {
  const Redis = backendRequire('ioredis');
  const redis = new Redis(REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1 });
  try {
    await redis.connect();
    let cursor = '0';
    do {
      const [next, keys] = await redis.scan(cursor, 'MATCH', `${REDIS_PREFIX}*`, 'COUNT', 500);
      cursor = next;
      if (keys.length) await redis.del(...keys);
    } while (cursor !== '0');
  } catch {
    /* Redis is best-effort cleanup */
  } finally {
    redis.disconnect();
  }
}

export default async function globalSetup() {
  if (process.env.E2E_BASE_URL) {
    process.env.E2E_MONGODB_URI ||= mongoUriFor('ems_e2e_app');
    return undefined;
  }

  fs.mkdirSync(LOG_DIR, { recursive: true });
  // E2E_DB_PREFIX keeps parallel runs on one server apart.
  const dbName = `${process.env.E2E_DB_PREFIX || 'ems_e2e'}_${Date.now().toString(36)}`;
  const mongoUri = mongoUriFor(dbName);
  const webOrigin = `http://127.0.0.1:${WEB_PORT}`;

  const apiEnv: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'development',
    PORT: String(API_PORT),
    MONGODB_URI: mongoUri,
    REDIS_URL,
    REDIS_KEY_PREFIX: REDIS_PREFIX,
    CORS_ORIGINS: `${webOrigin},http://localhost:${WEB_PORT}`,
    // One IP drives every persona; the limiters are covered by the API suites.
    RATE_LIMIT_MAX_REQUESTS: '100000',
    AUTH_RATE_LIMIT_MAX: '100000',
    LOG_DIR: path.join(LOG_DIR, 'api-logs'),
    // The unconfigured paths are what the journeys assert; never inherit real ones.
    MAIL_FROM: '',
    SMTP_HOST: '',
    AWS_REGION: '',
    APP_BASE_URL: '',
    S3_BUCKET: '',
    S3_REGION: '',
    EXPOSE_RESET_TOKEN: 'false',
    SEED_DEFAULT_PASSWORD: 'Password@123',
  };

  let api: ChildProcess | undefined;
  let web: ChildProcess | undefined;
  const teardown = async () => {
    stop(web);
    stop(api);
    if (!process.env.E2E_KEEP_DB) await dropDatabase(mongoUri).catch(() => {});
    await clearRedis();
  };

  try {
    // `npm run db:reset`, without npm in between.
    const seed = spawnSync(process.execPath, ['src/seed/seed.js', '--reset'], {
      cwd: BACKEND_DIR,
      env: apiEnv,
      encoding: 'utf8',
    });
    fs.writeFileSync(path.join(LOG_DIR, 'seed.log'), `${seed.stdout}\n${seed.stderr}`);
    if (seed.status !== 0) throw new Error(`db:reset failed (see ${LOG_DIR}/seed.log)`);

    api = start('api', process.execPath, ['src/server.js'], BACKEND_DIR, apiEnv);
    await waitFor(`http://127.0.0.1:${API_PORT}/health`, 'API');

    const webEnv = {
      ...process.env,
      VITE_API_BASE_URL: '/api/v1',
      // Served same-origin through the preview proxy.
      VITE_API_SAME_ORIGIN: 'true',
      VITE_API_PROXY_TARGET: `http://127.0.0.1:${API_PORT}`,
      VITE_SHOW_DEMO_CREDENTIALS: 'false',
    };
    const vite = path.join(FRONTEND_DIR, 'node_modules', 'vite', 'bin', 'vite.js');
    if (!process.env.E2E_SKIP_BUILD) {
      const build = spawnSync(process.execPath, [vite, 'build', '--logLevel', 'warn'], {
        cwd: FRONTEND_DIR,
        env: webEnv,
        encoding: 'utf8',
      });
      fs.writeFileSync(path.join(LOG_DIR, 'build.log'), `${build.stdout}\n${build.stderr}`);
      if (build.status !== 0) throw new Error(`vite build failed (see ${LOG_DIR}/build.log)`);
    }
    web = start('web', process.execPath, [vite, 'preview', '--port', String(WEB_PORT), '--strictPort', '--host', '127.0.0.1'], FRONTEND_DIR, webEnv);
    await waitFor(`${webOrigin}/api/v1/config`, 'Frontend preview (proxying the API)');
  } catch (error) {
    await teardown();
    throw error;
  }

  // Read by the specs (env set here reaches the workers).
  process.env.E2E_MONGODB_URI = mongoUri;
  return teardown;
}
