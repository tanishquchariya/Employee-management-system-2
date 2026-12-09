import React, { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { checkApiCompatibility, type ApiCompatibility } from '../../config/apiCompatibility';
import { BUILD } from '../../config/buildInfo';
import { logger } from '../../lib/logger';

/**
 * Says once, at the top of the app, that the API server is older than this web
 * app and which features will not work, instead of each page failing on its
 * own with a 404. Nothing is shown while compatible or when the check could not
 * be made (that is logged, not presented as a problem).
 */
export const ApiCompatibilityBanner: React.FC = () => {
  const [result, setResult] = useState<ApiCompatibility | null>(null);

  useEffect(() => {
    let live = true;
    void checkApiCompatibility().then((r) => {
      if (!live) return;
      setResult(r);
      if (r.state === 'incompatible') logger.warn(`API ${r.apiBuild} lacks ${r.missing.length} endpoint(s) this web app (${BUILD.buildId}) calls`, { missing: r.missing });
      else if (r.state === 'api-outdated') logger.warn('The API server has no /meta endpoint: it predates this web app.');
      else if (r.state === 'unknown') logger.info(`API compatibility could not be checked: ${r.reason}`);
    });
    return () => { live = false; };
  }, []);

  if (!result || (result.state !== 'incompatible' && result.state !== 'api-outdated')) return null;

  return (
    <div
      role="alert"
      className="bg-destructive/10 border-b border-destructive/30 text-destructive px-4 py-2 text-xs font-semibold flex items-start justify-center gap-2 text-center shrink-0"
    >
      <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
      <div>
        <strong>The API server is older than this web app.</strong>{' '}
        {result.state === 'incompatible'
          ? <>These will not work until it is updated: {result.features.join(', ')}.</>
          : <>Features added since it was deployed will not work until it is updated.</>}
        {' '}Deploy the backend from the same version as the web app (web app {BUILD.buildId}
        {result.state === 'incompatible' ? `, API ${result.apiBuild}` : ''}).
        {result.state === 'incompatible' && (
          <details className="mt-1 font-normal">
            <summary className="cursor-pointer">{result.missing.length} missing endpoint(s)</summary>
            <ul className="mt-1 text-left inline-block font-mono">
              {result.missing.map((e) => <li key={`${e.method} ${e.path}`}>{e.method} {e.path}</li>)}
            </ul>
          </details>
        )}
      </div>
    </div>
  );
};

export default ApiCompatibilityBanner;
