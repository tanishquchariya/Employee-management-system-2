import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { generatedAvatar } from '../../utils/avatar';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { KeyRound, RefreshCw } from 'lucide-react';

import { changePasswordSchema, ChangePasswordFormData } from './schemas';
import { authService } from '../../services/auth.service';
import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../context/AuthContext';

import { AuthLayout } from '../../components/layout/AuthLayout';
import { Button } from '../../components/ui/Button';
import {
  Form,
  FormPasswordInput,
  FormSubmitButton,
  FormFeedbackAlert,
} from '../../components/ui/form';

export const ChangePasswordPage: React.FC = () => {
  const { toast } = useToast();
  const { currentUser, mustChangePassword } = useAuth();
  const navigate = useNavigate();
  // Forced at sign-in: once changed, continue into the app instead of stopping here.
  const [forced] = useState(mustChangePassword);

  const [isLoading, setIsLoading] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const form = useForm<ChangePasswordFormData>({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: {
      currentPassword: '',
      newPassword: '',
      confirmNewPassword: '',
    },
  });

  const { reset } = form;

  const onSubmit = async (data: ChangePasswordFormData) => {
    setIsLoading(true);
    setApiError(null);
    setSuccessMessage(null);

    try {
      const res = await authService.changePassword(data.currentPassword, data.newPassword);

      if (res.success) {
        setSuccessMessage(res.message);
        toast.success('Password Changed Successfully', res.message);
        reset(); // Clear input fields
        if (forced) navigate('/', { replace: true });
      } else {
        setApiError(res.message);
        toast.error('Change Password Failed', res.message);
      }
    } catch {
      setApiError('Unable to process password change request.');
      toast.error('Network Error', 'Please check connection.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <AuthLayout
      title="Change Account Password"
      subtitle={currentUser?.email ? `Choose a new password for ${currentUser.email}.` : 'Choose a new password for your account.'}
      badge="Active Session Security"
    >
      <Form form={form} onSubmit={onSubmit} className="space-y-4">
        {/* Active User Banner */}
        <div className="p-3 rounded-xl bg-card border border-border flex items-center justify-between text-xs">
          <div className="flex items-center gap-2.5">
            <img
              src={generatedAvatar(currentUser?.name)}
              alt="" 
              className="h-8 w-8 rounded-full object-cover border border-border shrink-0"
            />
            <div>
              <p className="font-bold text-foreground">{currentUser?.name || '—'}</p>
              <p className="text-[10px] text-muted-foreground">{currentUser?.email || '—'}</p>
            </div>
          </div>
          {currentUser?.role && (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-primary/10 text-primary border border-primary/20">
              {currentUser.role}
            </span>
          )}
        </div>

        {forced && !successMessage && (
          <FormFeedbackAlert
            variant="warning"
            title="Password change required"
            description="Choose a new password to continue. Your current password was issued to you and must be replaced before first use."
          />
        )}

        {/* Success Banner */}
        {successMessage && (
          <FormFeedbackAlert
            variant="success"
            title="Security Updated"
            description={successMessage}
            onClose={() => setSuccessMessage(null)}
          />
        )}

        {/* API Error Banner */}
        {apiError && (
          <FormFeedbackAlert
            variant="error"
            title="Password Change Error"
            description={apiError}
            onClose={() => setApiError(null)}
          />
        )}

        {/* Current Password Field */}
        <FormPasswordInput
          name="currentPassword"
          label="Current Password"
          placeholder="Enter current password..."
          required
        />

        {/* New Password Field with built-in strength meter */}
        <FormPasswordInput
          name="newPassword"
          label="New Password"
          placeholder="Enter new strong password..."
          showStrengthMeter
          required
        />

        {/* Confirm New Password Field */}
        <FormPasswordInput
          name="confirmNewPassword"
          label="Confirm New Password"
          placeholder="Re-enter new password..."
          required
        />

        {/* Action Buttons */}
        <div className="pt-2 flex items-center gap-3">
          <FormSubmitButton
            className="flex-1 py-2.5 gap-2 text-xs font-bold shadow-lg cursor-pointer"
            isLoading={isLoading}
            leftIcon={<KeyRound className="h-4 w-4" />}
          >
            Update Password
          </FormSubmitButton>

          <Button
            type="button"
            variant="outline"
            onClick={() => reset()}
            className="gap-1.5 text-xs cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Reset
          </Button>
        </div>
      </Form>
    </AuthLayout>
  );
};

