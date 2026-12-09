import { z } from 'zod';

/**
 * The PATCH form of an object schema: every field optional and NO defaults.
 *
 * `.partial()` is not enough under zod 4: it applies a field's `.default()`
 * when the key is absent, so updating one field (a phone number) would also
 * write every defaulted field (status back to 'Active', address to '').
 * Refinements on the source schema are not carried over; add them after.
 */
export function patchOf(schema) {
  const shape = schema.shape ?? schema;
  const fields = {};
  for (const [key, field] of Object.entries(shape)) fields[key] = withoutDefault(field).optional();
  return z.object(fields);
}

function withoutDefault(field) {
  let current = field;
  // Peel optional/default wrappers in any order; keep everything inside them.
  for (;;) {
    const type = current?.def?.type;
    if (type === 'default' || type === 'prefault' || type === 'optional') current = current.unwrap();
    else return current;
  }
}

export default patchOf;
