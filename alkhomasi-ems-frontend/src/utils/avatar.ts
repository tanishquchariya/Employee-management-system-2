/**
 * Generates a deterministic initials avatar as an inline SVG data URI.
 *
 * Replaces the third-party stock photos previously used as fallbacks: showing a
 * stranger's photograph in place of a colleague who has not uploaded one is
 * misleading, and it made production profiles depend on an external CDN.
 */
const PALETTE = ['#6366f1', '#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#14b8a6'];

export function initialsOf(name?: string): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/** Same name always yields the same colour, so avatars stay stable across renders. */
function colourFor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  return PALETTE[hash % PALETTE.length];
}

export function generatedAvatar(name?: string, size = 128): string {
  const label = initialsOf(name);
  const background = colourFor(name ?? '');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">`
    + `<rect width="${size}" height="${size}" rx="${size / 2}" fill="${background}"/>`
    + `<text x="50%" y="50%" dy=".35em" text-anchor="middle" fill="#ffffff" `
    + `font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-size="${size * 0.4}" `
    + `font-weight="600">${label}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/** Returns the stored avatar, or a generated one when none exists. */
export function avatarFor(avatar?: string, name?: string, size = 128): string {
  return avatar && avatar.trim() ? avatar : generatedAvatar(name, size);
}
