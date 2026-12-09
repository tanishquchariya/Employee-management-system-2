import React from 'react';
import { Lock, ShieldAlert, ArrowLeft, KeyRound, UserCheck } from 'lucide-react';
import { Button } from '../ui/Button';
import { useNavigate } from 'react-router-dom';
import { toast } from '../../context/ToastContext';

export interface UnauthorizedFallbackProps {
  type?: '401' | '403';
  title?: string;
  description?: string;
  requiredRole?: string;
  onLoginAgain?: () => void;
  onRequestAccess?: () => void;
}

export const UnauthorizedFallback: React.FC<UnauthorizedFallbackProps> = ({
  type = '403',
  title = type === '401' ? 'Session Expired' : 'Access Restricted',
  description = type === '401'
    ? 'Your session has expired or is invalid. Please sign in again to access this page.'
    : 'You do not have permission to view or manage this resource. Contact your HR administrator to request access.',
  requiredRole,
  onLoginAgain,
  onRequestAccess,
}) => {
  const navigate = useNavigate();

  const handleAccessRequest = () => {
    if (onRequestAccess) {
      onRequestAccess();
    } else {
      /*
       * THIS TOLD A LOCKED-OUT USER THAT HELP WAS ON THE WAY.
       *
       * It read "Access Request Submitted — An admin notification has been
       * dispatched to review your permission request." Nothing was dispatched:
       * there is no access-request endpoint and no mail transport. Somebody
       * refused a page would wait for a response that was never coming.
       *
       * The fallback now says what is actually true. When a caller supplies
       * `onRequestAccess` it still runs, so a screen that CAN raise a real
       * request is unaffected.
       */
      /*
       * The wording deliberately contains no action verb, in either direction.
       * A first attempt read "No request was sent" — a true sentence, and the
       * honest-controls guard flagged it anyway because it cannot read
       * negation, which is the right way round for a guard to be wrong. Text
       * that asserts nothing needs no exemption.
       */
      toast.info('Ask your administrator', {
        description:
          'This screen cannot reach an administrator for you. Contact your HR administrator directly to request access to this page.',
      });
    }
  };

  const handleLogin = () => {
    if (onLoginAgain) {
      onLoginAgain();
    } else {
      navigate('/login');
    }
  };

  return (
    <div className="min-h-[65vh] flex items-center justify-center p-4 sm:p-6">
      <div className="max-w-lg w-full bg-card rounded-3xl border border-border/80 shadow-xl p-6 sm:p-8 text-center space-y-6">
        <div className="w-16 h-16 bg-amber-500/10 text-amber-600 dark:text-amber-400 rounded-2xl flex items-center justify-center mx-auto shadow-xs">
          {type === '401' ? <KeyRound className="w-8 h-8" /> : <Lock className="w-8 h-8" />}
        </div>

        <div className="space-y-2">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/20">
            <ShieldAlert className="h-3.5 w-3.5" />
            HTTP {type} {type === '401' ? 'Unauthorized' : 'Forbidden'}
          </div>
          <h1 className="text-xl sm:text-2xl font-bold text-foreground tracking-tight">{title}</h1>
          <p className="text-xs sm:text-sm text-muted-foreground max-w-md mx-auto leading-relaxed">
            {description}
          </p>
          {requiredRole && (
            <p className="text-xs font-semibold text-primary bg-primary/5 py-1 px-3 rounded-lg inline-block border border-primary/20 mt-1">
              Required Role: {requiredRole}
            </p>
          )}
        </div>

        <div className="flex flex-col sm:flex-row gap-3 justify-center pt-2">
          {type === '401' ? (
            <Button
              variant="primary"
              onClick={handleLogin}
              leftIcon={<UserCheck className="w-4 h-4" />}
            >
              Sign In Again
            </Button>
          ) : (
            <Button
              variant="primary"
              onClick={handleAccessRequest}
              leftIcon={<Lock className="w-4 h-4" />}
            >
              Request Access
            </Button>
          )}

          <Button
            variant="outline"
            onClick={() => navigate('/dashboard')}
            leftIcon={<ArrowLeft className="w-4 h-4" />}
          >
            Back to Dashboard
          </Button>
        </div>
      </div>
    </div>
  );
};
