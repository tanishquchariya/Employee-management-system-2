/**
 * Where the frontend lives, for the suites that check it from here.
 *
 * Defaults to the sibling package in this monorepo; `FRONTEND_DIR` overrides
 * it. Paths are relative to the backend directory, which is where every suite
 * is run from.
 */
import path from 'path';
import { fileURLToPath } from 'url';

const BACKEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export const FRONTEND_DIR = path.relative(
  process.cwd(),
  path.resolve(BACKEND_DIR, process.env.FRONTEND_DIR || '../alkhomasi-ems-frontend')
) || '.';

export const FRONTEND_SRC = path.join(FRONTEND_DIR, 'src');
