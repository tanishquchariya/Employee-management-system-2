import { SimulatorConfig } from '../types/api';
import { logger } from '../../lib/logger';
import { envConfig } from '../../config/env.config';

/**
 * Points at the real backend. VITE_API_BASE_URL should be the full origin plus
 * prefix (e.g. http://localhost:5000/api/v1); the /api/v1 default works when the
 * dev server proxies to the API on the same origin.
 */
export const API_CONFIG = {
  baseURL: envConfig.apiBaseUrl || '/api/v1',
  authTokenKey: 'ems_auth_token',
  defaultLatencyMs: 0,
  requestTimeoutMs: 30_000,
};

/*
 * Failure simulation, gated at the choke point.
 *
 * These five switches are read by the LIVE request and response interceptors —
 * not by a mock layer — so with any of them set, every API call in the
 * application fails or stalls. They defaulted to inert and were described in a
 * comment as "developer aids only", which is a statement of intent, not a
 * control: `updateSimulatorConfig` was exported and unguarded, so anything able
 * to reach this module could switch the whole application into a failing state
 * in production.
 *
 * The setters below are therefore no-ops unless the development flag is set.
 * Gating here rather than at the call sites is deliberate: the call sites will
 * grow, the choke point will not.
 *
 * The interceptor READS are left in place, reading permanently-inert values.
 * Removing them would mean whoever next needs latency simulation re-adds the
 * hooks, most likely without a guard.
 */
function simulationAllowed(): boolean {
  return envConfig.showDemoCredentials;
}

export const simulatorConfig: SimulatorConfig = {
  latencyMs: 0,
  forceErrorState: false,
  forceNetworkOffline: false,
  forceUnauthorized: false,
  forceValidationError: false,
};

export function updateSimulatorConfig(patch: Partial<SimulatorConfig>) {
  if (!simulationAllowed()) {
    logger.warn('Ignoring a request to change failure-simulation settings: simulation is not enabled in this build.');
    return { ...simulatorConfig };
  }
  Object.assign(simulatorConfig, patch);
  return { ...simulatorConfig };
}

export function getSimulatorConfig(): SimulatorConfig {
  return { ...simulatorConfig };
}

export function toggleGlobalErrorState(enable?: boolean) {
  if (!simulationAllowed()) {
    logger.warn('Ignoring a request to toggle simulated errors: simulation is not enabled in this build.');
    return false;
  }
  simulatorConfig.forceErrorState = enable !== undefined ? enable : !simulatorConfig.forceErrorState;
  return simulatorConfig.forceErrorState;
}

export function isGlobalErrorStateActive() {
  return simulatorConfig.forceErrorState;
}
