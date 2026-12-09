import React, { useEffect, useState } from 'react';
import { APP_LOCALE, APP_TIME_ZONE } from '../../config/locale';

const TIME_FORMAT = new Intl.DateTimeFormat(APP_LOCALE, {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  timeZone: APP_TIME_ZONE,
});

/**
 * A ticking clock in the app timezone. Owns its own 1-second timer so only
 * this element re-renders each second, not the page around it.
 */
export const LiveClock: React.FC<{ className?: string }> = ({ className }) => {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <time className={className} dateTime={now.toISOString()}>
      {TIME_FORMAT.format(now)}
    </time>
  );
};
