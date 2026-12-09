/** Whether `pathname` is `path` or one of its sub-pages (`/projects/:id` under `/projects`). */
export const isWithin = (pathname: string, path: string) =>
  path === '/' ? pathname === '/' || pathname === '/dashboard' : pathname === path || pathname.startsWith(`${path}/`);

/** The child whose path best matches: the longest one, so /projects/clients beats /projects. */
export function activeChildPath(children: { path: string }[] | undefined, pathname: string): string | null {
  let best: string | null = null;
  for (const child of children ?? []) {
    if (isWithin(pathname, child.path) && (!best || child.path.length > best.length)) best = child.path;
  }
  return best;
}
