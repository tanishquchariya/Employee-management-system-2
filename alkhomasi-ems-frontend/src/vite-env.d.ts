/// <reference types="vite/client" />

/*
 * Compile-time substitutions applied by `define` in vite.config.ts. Declared
 * here so a reference to one is a type error when the define is removed, rather
 * than an `any` that fails at runtime in the browser.
 */
declare const __BUILD_ID__: string;
declare const __BUILD_SOURCE__: 'env' | 'git' | 'timestamp';
declare const __BUILD_DIRTY__: boolean;
declare const __BUILT_AT__: string;
/** Every API endpoint this build calls (scripts/api-endpoints.mjs), for the API compatibility check. */
declare const __API_ENDPOINTS__: ReadonlyArray<{ method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; path: string }>;
