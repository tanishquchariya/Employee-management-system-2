import React from 'react';

import { envConfig } from '../../config/env.config';

interface BrandMarkProps {
  /** Show the wordmark beside the icon. */
  showName?: boolean;
  className?: string;
  iconClassName?: string;
}

/**
 * The product brand.
 *
 * Defined once. The wordmark was previously hardcoded in the auth layout, the
 * sidebar, the notification dropdown and the quick-actions menu, each with its
 * own spelling and its own fallback — so a rebrand meant finding every one, and
 * any missed left the old name on screen.
 *
 * The organisation's own name comes from settings and is rendered separately;
 * this is the product mark.
 */
export const BrandMark: React.FC<BrandMarkProps> = ({
  showName = true,
  className = '',
  iconClassName = 'h-9 w-9',
}) => (
  <div className={`flex items-center gap-2.5 ${className}`}>
    <img
      src="/icon-192.png"
      alt=""
      aria-hidden="true"
      className={`${iconClassName} object-contain shrink-0`}
    />
    {showName && (
      <span className="font-extrabold text-base tracking-tight text-foreground">
        {envConfig.appTitle}
      </span>
    )}
  </div>
);

export default BrandMark;
