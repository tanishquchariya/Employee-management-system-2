/**
 * Every route the API mounts, read from the Express router stacks, with the
 * permission gates in front of its handler. verify-route-matrix.mjs builds its
 * matrix from this, so a new route is covered the day it is added.
 *
 *   node route-table.mjs        prints the table
 */
import routes from '../../src/routes/index.js';
import { walkRoutes } from '../../src/utils/routeTable.js';

export function routeTable() {
  return walkRoutes(routes);
}

if (process.argv[1]?.endsWith('tests/helpers/route-table.mjs')) {
  for (const r of routeTable()) {
    const gate = r.gates.map((g) => `${g.rule}(${g.permissions.join('|')})`).join(' & ') || '-';
    console.log(`${r.method.padEnd(6)} ${r.path.padEnd(58)} ${r.authenticated ? 'auth  ' : 'PUBLIC'} ${gate}`);
  }
  process.exit(0);
}
