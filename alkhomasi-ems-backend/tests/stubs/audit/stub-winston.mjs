const noop = () => {};
const fmt = new Proxy(() => fmt, { get: () => (() => fmt) });
export default {
  createLogger: () => ({ info: noop, warn: noop, error: noop, debug: noop, add: noop, stream: noop }),
  format: new Proxy({}, { get: () => (() => fmt) }),
  transports: { Console: class {}, File: class {}, Stream: class {} },
  addColors: noop,
};
export const createLogger = () => ({ info: noop, warn: noop, error: noop, debug: noop, add: noop });
export const format = new Proxy({}, { get: () => (() => fmt) });
export const transports = { Console: class {}, File: class {}, Stream: class {} };
export const addColors = noop;
