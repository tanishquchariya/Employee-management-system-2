import React, { useState } from 'react';
import {
  Lock,
  Eye,
  EyeOff,
  Check,
  ShieldCheck,
  KeyRound,
  AlertCircle,
  Smartphone,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { useToast } from '../../../context/ToastContext';
import { profileApi } from '../../../services/profileApi';
import { errorMessage } from '../../../lib/errorHandler';

interface PasswordTabProps {
  /*
   * Both props are retained and unused: the 2FA card is disabled (see the
   * note beside it) and there is nothing to read or toggle. They stay on the
   * interface so the call site does not have to change shape twice when 2FA
   * is actually implemented.
   */
  twoFactorEnabled?: boolean;
  on2FAToggle?: (enabled: boolean) => void;
}

export const PasswordTab: React.FC<PasswordTabProps> = () => {
  const { addToast } = useToast();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);

  // Strength rules
  const hasMinLength = newPassword.length >= 8;
  const hasUppercase = /[A-Z]/.test(newPassword);
  const hasLowercase = /[a-z]/.test(newPassword);
  const hasNumber = /[0-9]/.test(newPassword);
  const hasSpecial = /[^A-Za-z0-9]/.test(newPassword);
  const passwordsMatch = newPassword.length > 0 && newPassword === confirmPassword;

  const validCount = [hasMinLength, hasUppercase, hasLowercase, hasNumber, hasSpecial].filter(Boolean).length;
  let strengthLabel = 'Weak';
  let strengthColor = 'bg-rose-500';

  if (validCount >= 5) {
    strengthLabel = 'Strong';
    strengthColor = 'bg-emerald-500';
  } else if (validCount >= 4) {
    strengthLabel = 'Medium';
    strengthColor = 'bg-amber-500';
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!currentPassword) {
      addToast({
        title: 'Error',
        message: 'Please enter your current password.',
        type: 'error',
      });
      return;
    }

    if (!hasMinLength) {
      addToast({
        title: 'Error',
        message: 'New password must be at least 8 characters long.',
        type: 'error',
      });
      return;
    }

    // The server's policy (auth.validation.js): every rule, special character included.
    if (!(hasUppercase && hasLowercase && hasNumber && hasSpecial)) {
      addToast({
        title: 'Error',
        message: 'New password needs an uppercase letter, a lowercase letter, a number and a special character.',
        type: 'error',
      });
      return;
    }

    if (!passwordsMatch) {
      addToast({
        title: 'Error',
        message: 'New passwords do not match.',
        type: 'error',
      });
      return;
    }

    try {
      setIsSubmitting(true);
      const res = await profileApi.changePassword({
        currentPassword,
        newPassword,
        confirmPassword,
      });

      addToast({
        title: 'Password Changed',
        message: res.message,
        type: 'success',
      });

      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err) {
      addToast({
        title: 'Password Update Failed',
        message: errorMessage(err, 'An error occurred while changing your password.'),
        type: 'error',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      {/* Change Password Form (Col 1-2) */}
      <Card className="lg:col-span-2 border-border shadow-sm">
        <CardHeader>
          <CardTitle className="text-base font-extrabold flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-primary" />
            Security & Password Update
          </CardTitle>
          <CardDescription>
            Change your account authentication credentials and review security health
          </CardDescription>
        </CardHeader>

        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Current Password */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-foreground block">
                Current Password
              </label>
              <div className="relative">
                <Input
                  type={showCurrent ? 'text' : 'password'}
                  placeholder="Enter current password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="pr-10 text-xs bg-background"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowCurrent(!showCurrent)}
                  className="absolute right-3 top-2.5 text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  {showCurrent ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {/* New Password */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-foreground block">
                New Password
              </label>
              <div className="relative">
                <Input
                  type={showNew ? 'text' : 'password'}
                  placeholder="Enter new password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="pr-10 text-xs bg-background"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowNew(!showNew)}
                  className="absolute right-3 top-2.5 text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  {showNew ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>

              {/* Password Strength Meter */}
              {newPassword.length > 0 && (
                <div className="space-y-1 pt-1">
                  <div className="flex items-center justify-between text-[10px] font-bold">
                    <span className="text-muted-foreground">Password Strength:</span>
                    <span className="text-foreground">{strengthLabel}</span>
                  </div>
                  <div className="h-1.5 w-full bg-muted rounded-full overflow-hidden flex gap-1">
                    <div
                      className={`h-full transition-all duration-300 ${strengthColor}`}
                      style={{ width: `${(validCount / 5) * 100}%` }}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Confirm New Password */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-foreground block">
                Confirm New Password
              </label>
              <div className="relative">
                <Input
                  type={showConfirm ? 'text' : 'password'}
                  placeholder="Re-type new password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="pr-10 text-xs bg-background"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowConfirm(!showConfirm)}
                  className="absolute right-3 top-2.5 text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  {showConfirm ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {confirmPassword.length > 0 && !passwordsMatch && (
                <p className="text-[11px] text-rose-500 font-semibold flex items-center gap-1">
                  <AlertCircle className="h-3 w-3" /> Passwords do not match
                </p>
              )}
            </div>

            {/* Password Policy Checklist */}
            <div className="p-3.5 border rounded-2xl bg-muted/20 space-y-2">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-muted-foreground block">
                Corporate Password Requirements
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
                <div className={`flex items-center gap-1.5 font-medium ${hasMinLength ? 'text-emerald-600 dark:text-emerald-400 font-bold' : 'text-muted-foreground'}`}>
                  <Check className={`h-3.5 w-3.5 ${hasMinLength ? 'text-emerald-600' : 'text-muted-foreground/50'}`} />
                  <span>At least 8 characters</span>
                </div>
                <div className={`flex items-center gap-1.5 font-medium ${hasUppercase ? 'text-emerald-600 dark:text-emerald-400 font-bold' : 'text-muted-foreground'}`}>
                  <Check className={`h-3.5 w-3.5 ${hasUppercase ? 'text-emerald-600' : 'text-muted-foreground/50'}`} />
                  <span>At least 1 uppercase (A-Z)</span>
                </div>
                <div className={`flex items-center gap-1.5 font-medium ${hasLowercase ? 'text-emerald-600 dark:text-emerald-400 font-bold' : 'text-muted-foreground'}`}>
                  <Check className={`h-3.5 w-3.5 ${hasLowercase ? 'text-emerald-600' : 'text-muted-foreground/50'}`} />
                  <span>At least 1 lowercase (a-z)</span>
                </div>
                <div className={`flex items-center gap-1.5 font-medium ${hasNumber ? 'text-emerald-600 dark:text-emerald-400 font-bold' : 'text-muted-foreground'}`}>
                  <Check className={`h-3.5 w-3.5 ${hasNumber ? 'text-emerald-600' : 'text-muted-foreground/50'}`} />
                  <span>At least 1 number (0-9)</span>
                </div>
                <div className={`flex items-center gap-1.5 font-medium ${hasSpecial ? 'text-emerald-600 dark:text-emerald-400 font-bold' : 'text-muted-foreground'}`}>
                  <Check className={`h-3.5 w-3.5 ${hasSpecial ? 'text-emerald-600' : 'text-muted-foreground/50'}`} />
                  <span>At least 1 special character (e.g. ! @ #)</span>
                </div>
              </div>
            </div>

            <div className="pt-2 flex justify-end">
              <Button
                type="submit"
                disabled={isSubmitting || !newPassword || !passwordsMatch}
                className="font-bold rounded-xl gap-2"
              >
                <Lock className="h-4 w-4" />
                {isSubmitting ? 'Updating Password...' : 'Update Password'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Security Info & 2FA Status (Col 3) */}
      <div className="space-y-6">
        <Card className="border-border shadow-sm">
          <CardHeader>
            <CardTitle className="text-base font-extrabold flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              Two-Factor Authentication
            </CardTitle>
            <CardDescription>Multi-factor verification for security</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {/*
              * ───────────────────────────────────────────────────────────
              * THIS CARD REPORTED A PROTECTION THAT DOES NOT EXIST.
              *
              * The badge read Enabled/Disabled off `twoFactorEnabled`, a
              * boolean carried in the profile's settings object, and the
              * button flipped it. Nothing else in either tree mentions MFA,
              * TOTP or 2FA: sign-in does not check the flag, no secret is
              * ever provisioned, and — since the profile route stores no
              * settings at all — the flip did not even persist. A user who
              * pressed "Enable 2FA Protection" was shown a green Enabled
              * badge on an account with single-factor sign-in.
              *
              * Stated plainly and disabled, on the same rule that removed
              * the "Verify Signatures" action: a control that claims a
              * security property the system does not have is worse than no
              * control.
              * ───────────────────────────────────────────────────────────
              */}
            <div className="p-3.5 rounded-2xl bg-muted/20 border space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-xs text-foreground flex items-center gap-1.5">
                  <Smartphone className="h-4 w-4 text-muted-foreground" /> Authenticator App
                </span>
                <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full border bg-muted text-muted-foreground border-border">
                  Not available
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                Two-factor authentication is not implemented in this build. Sign-in
                uses your password only. Your administrator will tell you when
                authenticator-app sign-in becomes available.
              </p>
            </div>

            <Button
              variant="outline"
              size="sm"
              disabled
              title="Two-factor authentication is not implemented in this build."
              className="w-full font-bold rounded-xl text-xs"
            >
              Enable 2FA Protection
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
};
