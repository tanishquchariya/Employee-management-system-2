import React, { useEffect, useState } from 'react';
import { cn, getInitials } from '../../lib/utils';
import { getPhotoUrl } from '../../services/photoUrl';

export interface AvatarProps {
  /**
   * A URL to render directly. Used for the one case where the caller already
   * holds one — the preview in the upload dialog, which shows a local object
   * URL for the file about to be sent.
   *
   * This is NOT how directory photographs arrive. They come from `employeeId` +
   * `hasPhoto`, because the image lives behind a permission check.
   */
  src?: string;
  name: string;
  /** Whose photograph. Required, with `hasPhoto`, to resolve a stored one. */
  employeeId?: string | null;
  /** The flag the list endpoints send. No resolve is attempted when false. */
  hasPhoto?: boolean;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

export const Avatar: React.FC<AvatarProps> = React.memo(
  ({ src, name, employeeId, hasPhoto, size = 'md', className }) => {
    const [imageError, setImageError] = useState(false);
    const [resolved, setResolved] = useState<string | null>(null);

    /*
     * Only asks when there is something to ask about. `hasPhoto === false` is
     * the common case by a wide margin — most people never upload one — and
     * resolving unconditionally would put every row of every table into the
     * batch to be told "no", every page load.
     */
    useEffect(() => {
      if (src || !employeeId || !hasPhoto) {
        setResolved(null);
        return undefined;
      }
      let live = true;
      setImageError(false);
      getPhotoUrl(employeeId).then((url) => {
        if (live) setResolved(url);
      });
      return () => {
        live = false;
      };
    }, [src, employeeId, hasPhoto]);

    const imageSrc = src ?? resolved;

    const sizeClasses = {
      xs: 'h-6 w-6 text-[10px]',
      sm: 'h-8 w-8 text-xs',
      md: 'h-10 w-10 text-sm',
      lg: 'h-12 w-12 text-base',
      xl: 'h-16 w-16 text-lg',
    }[size];

    return (
      <div
        className={cn(
          'relative inline-flex items-center justify-center rounded-full overflow-hidden bg-primary/10 text-primary font-bold border border-border shadow-2xs shrink-0 select-none',
          sizeClasses,
          className
        )}
      >
        {imageSrc && !imageError ? (
          <img
            src={imageSrc}
            alt={name}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover"
            onError={() => setImageError(true)}
          />
        ) : (
          <span>{getInitials(name)}</span>
        )}
      </div>
    );
  }
);

Avatar.displayName = 'Avatar';
