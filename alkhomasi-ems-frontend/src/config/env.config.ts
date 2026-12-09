import { logger } from '../lib/logger';

export interface EnvConfig {
  appEnv: 'development' | 'production' | 'test';
  appTitle: string;
  apiBaseUrl: string;
  enableDebugLogs: boolean;
  /**
   * Development tools (component gallery, failure simulation). Off unless
   * explicitly enabled, and always off in production builds.
   */
  showDemoCredentials: boolean;
}

function parseEnv(): EnvConfig {
  const appEnv = (import.meta.env.MODE as EnvConfig['appEnv']) || 'development';
  // Product name is 'Al Khomasi EMS'; the organisation's name comes from settings.
  const appTitle = import.meta.env.VITE_APP_TITLE || 'Al Khomasi EMS';
  const apiBaseUrl = import.meta.env.VITE_API_BASE_URL || '/api/v1';
  const enableDebugLogs = import.meta.env.VITE_DEBUG_LOGS === 'true' || import.meta.env.DEV;

  /*
   * Development tools are hidden unless VITE_SHOW_DEMO_CREDENTIALS is
   * explicitly 'true' and the build is not a production build. (The demo
   * quick-login that this flag used to show was removed.)
   */
  const showDemoCredentials =
    appEnv !== 'production' && import.meta.env.VITE_SHOW_DEMO_CREDENTIALS === 'true';

  return {
    appEnv,
    appTitle,
    apiBaseUrl,
    enableDebugLogs,
    showDemoCredentials,
  };
}

export const envConfig = parseEnv();

export function validateEnvironment(): boolean {
  try {
    logger.info(`Environment initialized in ${envConfig.appEnv} mode for "${envConfig.appTitle}"`);
    return true;
  } catch (err) {
    logger.error('Failed to validate environment configuration', err);
    return false;
  }
}
