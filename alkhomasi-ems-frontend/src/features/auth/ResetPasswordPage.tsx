import React, { useState } from 'react';
import { envConfig } from '../../config/env.config';
import { useSearchParams, Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { KeyRound, CheckCircle2, ArrowLeft, LogIn } from 'lucide-react';

import { resetPasswordSchema, ResetPasswordFormData } from './schemas';
import { authService } from '../../services/auth.service';
import { useToast } from '../../context/ToastContext';

import { AuthLayout } from '../../components/layout/AuthLayout';
import { Button } from '../../components/ui/Button';
import {
  Form,
  FormPasswordInput,
  FormSubmitButton,
  FormFeedbackAlert,
} from '../../components/ui/form';

export const ResetPasswordPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const { toast } = useToast();

  // No fallback token. Arriving without one means the link is invalid, and the
  // form should say so rather than submit a placeholder the server will reject.
  const token = searchParams.get('token') ?? '';

  const [isLoading, setIsLoading] = useState(false);
  const [isResetComplete, setIsResetComplete] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);

  const form = useForm<ResetPasswordFormData>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: {
      password: '',
      confirmPassword: '',
    },
  });

  const onSubmit = async (data: ResetPasswordFormData) => {
    setIsLoading(true);
    setApiError(null);

    try {
      const res = await authService.resetPassword(token, data.password);

      if (res.success) {
        setIsResetComplete(true);
        toast.success('Password Reset Successful', res.message);
      } else {
        setApiError(res.message);
        toast.error('Reset Failed', res.message);
      }
    } catch {
      setApiError('An error occurred while communicating with security servers.');
      toast.error('Network Error', 'Please check your connection and retry.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <AuthLayout
      title={isResetComplete ? 'Password Updated!' : 'Reset Your Password'}
      subtitle={
        isResetComplete
          ? 'Your new password is set. Sign in with it to continue.'
          : token
            ? `Create a new, strong password for your ${envConfig.appTitle} account.`
            : 'This page opens from the link in a password reset email.'
      }
      badge="Password Recovery"
    >
      {!token && !isResetComplete ? (
        /* Arrived without a token: nothing to submit, so say so and offer the way back. */
        <div className="space-y-4">
          <FormFeedbackAlert
            variant="error"
            title="Reset link missing or incomplete"
            description="Open the link from your reset email again, or request a new one. Links can be used once and expire after a short time."
          />
          <div className="flex flex-col sm:flex-row items-center gap-3">
            <Link
              to="/forgot-password"
              className="w-full sm:flex-1 inline-flex items-center justify-center gap-2 rounded-md bg-primary px-4 py-2.5 text-xs font-bold text-primary-foreground shadow-lg hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <KeyRound className="h-4 w-4" aria-hidden="true" />
              Request a new link
            </Link>
            <Link
              to="/login"
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-md border border-input bg-background px-4 py-2 text-xs font-medium hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Back to Login
            </Link>
          </div>
        </div>
      ) : isResetComplete ? (
        /* Success Screen */
        <div className="space-y-6 animate-in fade-in zoom-in-95">
          <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-800 dark:text-emerald-300 flex items-start gap-3">
            <CheckCircle2 className="h-6 w-6 text-emerald-500 shrink-0 mt-0.5" />
            <div className="space-y-1 text-xs">
              <p className="font-bold text-sm">Password changed</p>
              <p className="leading-relaxed">
                Your {envConfig.appTitle} password has been changed and every existing session has been signed out.
              </p>
            </div>
          </div>

          <Link to="/login" className="block w-full">
            <Button className="w-full py-2.5 gap-2 text-xs font-bold shadow-lg">
              <LogIn className="h-4 w-4" />
              Sign In With New Password
            </Button>
          </Link>
        </div>
      ) : (
        /* Form Screen */
        <Form form={form} onSubmit={onSubmit} className="space-y-4">
          {/* API Error Banner */}
          {apiError && (
            <FormFeedbackAlert
              variant="error"
              title="Reset Failed"
              description={apiError}
              onClose={() => setApiError(null)}
            />
          )}

          {/* New Password Input with Show/Hide Password Toggle & Strength Meter */}
          <FormPasswordInput
            name="password"
            label="New Account Password"
            placeholder="Create strong password..."
            showStrengthMeter
            required
          />

          {/* Confirm Password Input */}
          <FormPasswordInput
            name="confirmPassword"
            label="Confirm New Password"
            placeholder="Re-enter password..."
            required
          />

          {/* Submit Action */}
          <div className="pt-2 flex flex-col sm:flex-row items-center gap-3">
            <FormSubmitButton
              className="w-full sm:flex-1 py-2.5 gap-2 text-xs font-bold shadow-lg cursor-pointer"
              isLoading={isLoading}
              leftIcon={<KeyRound className="h-4 w-4" />}
            >
              Confirm Password Reset
            </FormSubmitButton>

            <Link to="/login" className="w-full sm:w-auto">
              <Button variant="outline" type="button" className="w-full gap-1.5 text-xs">
                <ArrowLeft className="h-3.5 w-3.5" />
                Cancel
              </Button>
            </Link>
          </div>
        </Form>
      )}
    </AuthLayout>
  );
};

