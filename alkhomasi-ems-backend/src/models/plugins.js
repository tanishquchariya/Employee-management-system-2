/**
 * Applied to every schema so documents serialise as the frontend expects:
 * a string `id` field, with `_id`, `__v` and any secrets removed.
 */
export function toJSONPlugin(schema) {
  const transform = (_doc, ret) => {
    ret.id = String(ret._id);
    delete ret._id;
    delete ret.__v;
    delete ret.password;
    delete ret.passwordResetToken;
    return ret;
  };
  schema.set('toJSON', { virtuals: true, versionKey: false, transform });
  schema.set('toObject', { virtuals: true, versionKey: false, transform });
}

export default toJSONPlugin;
