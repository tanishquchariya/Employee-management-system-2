import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { validateEnvironment } from './config/env.config';
import { BUILD, buildLabel, checkForStaleBundle } from './config/buildInfo';
import { logger } from './lib/logger';
import { tokenStorage } from './services/storage/tokenStorage';

validateEnvironment();

// The refresh token lives only in an httpOnly cookie; drop any copy an older build left.
tokenStorage.purgeLegacyKeys();

/*
 * Which build this is, on the first line of the console, before anything else
 * has a chance to fail.
 *
 * The runbook's Step 0 tells an operator to discriminate "the patch is not
 * deployed" from "the patch is deployed and something else is wrong". It does
 * that against the API's `/health`, which nothing caches. With Firebase Hosting
 * in front of the frontend a stale bundle is now the likelier of the two, and
 * every symptom of one points at the API. This is the frontend's half of that
 * question, and it is printed unconditionally rather than behind a debug flag,
 * because the moment it is wanted is the moment nobody thought to turn it on.
 */
logger.info(`Al Khomasi EMS — ${buildLabel()} — built ${BUILD.builtAt || 'unknown'}`);

/*
 * And whether it is the CURRENT build. A tab left open across a deploy runs old
 * JavaScript against a new API; this says so plainly instead of leaving it to be
 * inferred from whatever breaks first. `unknown` is reported as unknown — a
 * check that could not be made is not a clean bill of health.
 */
void checkForStaleBundle().then((result) => {
  if (result.state === 'stale') {
    logger.warn(
      `This tab is running ${result.running.buildId}; the server is serving ${result.deployed.buildId}. `
      + 'Reload before reporting a problem — symptoms of a stale bundle look like API faults.'
    );
  } else if (result.state === 'unknown') {
    logger.info(`Build currency could not be determined: ${result.reason}`);
  }
});

window.addEventListener('error', (event) => {
  logger.error('Uncaught global error', event.error || event.message);
});

window.addEventListener('unhandledrejection', (event) => {
  logger.error('Unhandled Promise Rejection', event.reason);
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

