import { ApiError } from '../utils/ApiError.js';

/**
 * Runs Zod schemas against the request and REPLACES req.body/query/params with
 * the parsed output. That matters: parsing strips unknown keys and coerces
 * types, so downstream code only ever sees validated, well-typed data and mass
 * assignment through extra body fields is impossible.
 */
/** Every schema a route validates with, for the schema suite (tests/verify-zod-schemas.mjs). */
export const registeredSchemas = new Set();

/*
 * zod 4 reports a missing required field as "Invalid input: expected string,
 * received undefined", which reaches users verbatim (forms, bulk import).
 * Schemas that set their own message keep it; only that generic text is
 * rewritten to "<Field> is required."
 */
const MISSING_FIELD = /^Invalid input: expected [\w ]+, received undefined$/;

function fieldLabel(path) {
  const name = [...path].reverse().find((segment) => typeof segment === 'string');
  if (!name) return 'This field';
  const words = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function issueMessage(issue) {
  return MISSING_FIELD.test(issue.message) ? `${fieldLabel(issue.path)} is required.` : issue.message;
}

export function validate(schemas = {}) {
  registeredSchemas.add(schemas);
  const middleware = (req, _res, next) => {
    try {
      const issues = [];

      for (const source of ['body', 'query', 'params']) {
        const schema = schemas[source];
        if (!schema) continue;

        const result = schema.safeParse(req[source]);
        if (!result.success) {
          for (const issue of result.error.issues) {
            issues.push({
              field: [source, ...issue.path].join('.'),
              message: issueMessage(issue),
            });
          }
          continue;
        }

        // req.query is a getter on newer Express versions; assign defensively.
        try {
          req[source] = result.data;
        } catch {
          Object.defineProperty(req, source, { value: result.data, writable: true, configurable: true });
        }
      }

      if (issues.length) {
        return next(ApiError.unprocessable('Request validation failed.', issues));
      }
      return next();
    } catch (err) {
      return next(err);
    }
  };
  // Readable by the API-contract suite (which route accepts which parameter values).
  middleware.schemas = schemas;
  return middleware;
}

export default validate;
