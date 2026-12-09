import React, { useState, useEffect } from 'react';
import { envConfig } from '../../config/env.config';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Mail, LogIn } from 'lucide-react';

import { loginSchema, LoginFormData } from './schemas';
import { authService } from '../../services/auth.service';
import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../context/AuthContext';

import { AuthLayout } from '../../components/layout/AuthLayout';
import {
  Form,
  FormInput,
  FormPasswordInput,
  FormCheckbox,
  FormSubmitButton,
  FormFeedbackAlert,
} from '../../components/ui/form';

export const LoginPage: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { toast } = useToast();
  const { currentUser, isAuthenticated, login } = useAuth();

  const [isLoading, setIsLoading] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);

  const rememberedEmail = authService.getRememberedEmail();
  // The deep link that sent the user here, with its query and hash.
  const fromLocation = (location.state as { from?: { pathname?: string; search?: string; hash?: string } } | null)?.from;
  const from = fromLocation?.pathname
    ? `${fromLocation.pathname}${fromLocation.search ?? ''}${fromLocation.hash ?? ''}`
    : '/';

  useEffect(() => {
    if (isAuthenticated && currentUser) {
      navigate(from, { replace: true });
    }
  }, [isAuthenticated, currentUser, navigate, from]);

  const form = useForm<LoginFormData>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      email: rememberedEmail || '',
      password: '',
      rememberMe: !!rememberedEmail,
    },
  });

  const onSubmit = async (data: LoginFormData) => {
    setIsLoading(true);
    setApiError(null);

    try {
      const res = await login(data);

      if (res.success) {
        // The effect above navigates once the session is set. A second, delayed
        // navigation here remounted the page the first one landed on and wiped
        // what the user had started typing into the forced password change.
        toast.success('Signed in', `Welcome to ${envConfig.appTitle}.`);
      } else {
        setApiError(res.message);
        toast.error('Login Failed', res.message);
      }
    } catch {
      setApiError('An unexpected network error occurred while verifying token.');
      toast.error('Network Error', 'Could not establish security handshake.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <AuthLayout
      title="Welcome Back"
      subtitle={`Sign in to your ${envConfig.appTitle} account to manage workspace records, team operations, and security parameters.`}
      badge="Secure sign-in"
    >
      <Form form={form} onSubmit={onSubmit} className="space-y-4">
        {/* Global API Error Banner */}
        {apiError && (
          <FormFeedbackAlert
            variant="error"
            title="Authentication Failure"
            description={apiError}
            onClose={() => setApiError(null)}
          />
        )}

        {/* Email Field */}
        <FormInput
          name="email"
          label="Work Email Address"
          type="email"
          placeholder="name@company.com"
          icon={<Mail className="w-4 h-4" />}
          required
        />

        {/* Password Field with Show Password Toggle */}
        <FormPasswordInput
          name="password"
          label="Account Password"
          placeholder="••••••••••••"
          required
        />

        {/* Remember Me & Forgot Password Row */}
        <div className="flex items-center justify-between text-xs pt-1">
          <FormCheckbox
            name="rememberMe"
            label="Remember me on this browser"
          />

          <Link
            to="/forgot-password"
            className="text-primary font-bold hover:underline transition-colors focus:outline-none shrink-0"
          >
            Forgot Password?
          </Link>
        </div>

        {/* Submit Button with Loading State */}
        <FormSubmitButton
          className="w-full py-2.5 mt-2 gap-2 text-xs font-bold shadow-lg cursor-pointer"
          isLoading={isLoading}
          leftIcon={<LogIn className="h-4 w-4" />}
        >
          Sign In to {envConfig.appTitle}
        </FormSubmitButton>
      </Form>


    </AuthLayout>
  );
};
