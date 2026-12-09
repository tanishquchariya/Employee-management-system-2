import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Mail, ArrowLeft, Send, CheckCircle2, RefreshCw } from 'lucide-react';

import { forgotPasswordSchema, ForgotPasswordFormData } from './schemas';
import { authService } from '../../services/auth.service';
import { useToast } from '../../context/ToastContext';

import { AuthLayout } from '../../components/layout/AuthLayout';
import { Button } from '../../components/ui/Button';
import {
  Form,
  FormInput,
  FormSubmitButton,
  FormFeedbackAlert,
} from '../../components/ui/form';

export const ForgotPasswordPage: React.FC = () => {
  const { toast } = useToast();
  const [isLoading, setIsLoading] = useState(false);
  const [isSent, setIsSent] = useState(false);
  const [sentEmail, setSentEmail] = useState('');
  // The server's own confirmation, shown verbatim; nothing is claimed client-side.
  const [serverMessage, setServerMessage] = useState('');
  const [apiError, setApiError] = useState<string | null>(null);

  const form = useForm<ForgotPasswordFormData>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: {
      email: '',
    },
  });

  const onSubmit = async (data: ForgotPasswordFormData) => {
    setIsLoading(true);
    setApiError(null);

    try {
      const res = await authService.forgotPassword(data.email);

      if (res.success) {
        setSentEmail(data.email);
        setServerMessage(res.message);
        setIsSent(true);
      } else {
        // e.g. 503 MAIL_NOT_CONFIGURED: the server's explanation, as sent.
        setApiError(res.message);
        toast.error('Request Failed', res.message);
      }
    } catch {
      setApiError('Unable to connect to password recovery service.');
      toast.error('Network Error', 'Please verify your internet connection.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <AuthLayout
      title={isSent ? 'Check Your Inbox' : 'Forgot Password'}
      subtitle={
        isSent
          ? serverMessage
          : 'Enter your registered work email address below. We will send you a secure link to reset your password.'
      }
      badge="Password Recovery"
    >
      {isSent ? (
        /* Success Screen */
        <div className="space-y-6 animate-in fade-in zoom-in-95">
          <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-800 dark:text-emerald-300 flex items-start gap-3">
            <CheckCircle2 className="h-6 w-6 text-emerald-500 shrink-0 mt-0.5" />
            <div className="space-y-1 text-xs">
              <p className="font-bold text-sm">Request received</p>
              <p className="leading-relaxed">{serverMessage}</p>
              <p className="leading-relaxed">
                If <strong className="font-mono text-foreground">{sentEmail}</strong> belongs to an active account, open the
                link in that email to choose a new password. Check your spam folder if it does not arrive within a few minutes.
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-center gap-3">
            <Button
              variant="outline"
              onClick={() => setIsSent(false)}
              className="w-full sm:w-auto gap-2 text-xs"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Resend to Different Email
            </Button>

            <Link to="/login" className="w-full sm:w-auto flex-1">
              <Button className="w-full gap-2 text-xs font-bold shadow-md">
                <ArrowLeft className="h-4 w-4" />
                Return to Login
              </Button>
            </Link>
          </div>
        </div>
      ) : (
        /* Form Request Screen */
        <Form form={form} onSubmit={onSubmit} className="space-y-4">
          {/* API Error Banner */}
          {apiError && (
            <FormFeedbackAlert
              variant="error"
              title="Recovery Request Failed"
              description={apiError}
              onClose={() => setApiError(null)}
            />
          )}

          {/* Email Input */}
          <FormInput
            name="email"
            label="Registered Work Email Address"
            type="email"
            placeholder="alex.smith@company.com"
            icon={<Mail className="w-4 h-4" />}
            helperText="We will send a one-time reset token link to this address."
            required
          />

          {/* Actions */}
          <div className="pt-2 flex flex-col sm:flex-row items-center gap-3">
            <FormSubmitButton
              className="w-full sm:flex-1 py-2.5 gap-2 text-xs font-bold shadow-lg cursor-pointer"
              isLoading={isLoading}
              leftIcon={<Send className="h-4 w-4" />}
            >
              Send Recovery Email
            </FormSubmitButton>

            <Link to="/login" className="w-full sm:w-auto">
              <Button variant="outline" type="button" className="w-full gap-1.5 text-xs">
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to Login
              </Button>
            </Link>
          </div>
        </Form>
      )}
    </AuthLayout>
  );
};

