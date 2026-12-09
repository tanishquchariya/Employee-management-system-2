import React, { useState } from 'react';
import { useFormContext, Controller } from 'react-hook-form';
import { Eye, EyeOff, Lock } from 'lucide-react';
import { cn } from '../../../lib/utils';
import { PasswordStrengthMeter } from '../../auth/PasswordStrengthMeter';

export interface FormPasswordInputProps {
  name: string;
  label?: string;
  placeholder?: string;
  helperText?: string;
  required?: boolean;
  showStrengthMeter?: boolean;
  className?: string;
  disabled?: boolean;
}

export const FormPasswordInput: React.FC<FormPasswordInputProps> = ({
  name,
  label,
  placeholder = '••••••••',
  helperText,
  required,
  showStrengthMeter = false,
  className,
  disabled = false,
}) => {
  const { control } = useFormContext();
  const [showPassword, setShowPassword] = useState(false);

  /*
   * ─────────────────────────────────────────────────────────────────────
   * THE SCORING USED TO LIVE HERE, AND A SECOND COPY OF IT LIVED IN A
   * COMPONENT NOTHING IMPORTED.
   *
   * `components/auth/PasswordStrengthMeter.tsx` computed the same five checks
   * — length, upper, lower, digit, symbol — and was dead code. This input
   * reimplemented them inline and rendered bars only, so the user was told
   * their password was "Weak" and never which requirement was unmet; the dead
   * component listed them by name.
   *
   * Two copies of a policy is the second-source-of-truth mistake, and here the
   * better copy was the one nobody was using. The duplicate is gone and the
   * shared component is what renders.
   * ─────────────────────────────────────────────────────────────────────
   */

  return (
    <Controller
      name={name}
      control={control}
      render={({ field, fieldState: { error } }) => {
        const val = field.value || '';

        return (
          <div className="w-full space-y-1">
            {label && (
              <label
                htmlFor={name}
                className="block text-xs font-semibold text-foreground/90 uppercase tracking-wider"
              >
                {label} {required && <span className="text-destructive font-bold ml-0.5">*</span>}
              </label>
            )}
            <div className="relative flex items-center">
              <div className="absolute left-3 text-muted-foreground pointer-events-none flex items-center justify-center">
                <Lock className="h-4 w-4" />
              </div>
              <input
                id={name}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? `${name}-error` : undefined}
                aria-required={required || undefined}
                type={showPassword ? 'text' : 'password'}
                placeholder={placeholder}
                disabled={disabled}
                {...field}
                value={val}
                className={cn(
                  'flex h-9 w-full rounded-md border border-input bg-background pl-9 pr-10 py-1 text-sm shadow-xs transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50',
                  error && 'border-destructive focus-visible:ring-destructive',
                  className
                )}
              />
              <button
                type="button"
                tabIndex={-1}
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                title={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>

            {showStrengthMeter && val.length > 0 && (
              <PasswordStrengthMeter password={val} className="pt-1" />
            )}

            {error && <p id={`${name}-error`} className="text-xs text-destructive mt-1">{error.message}</p>}
            {!error && helperText && <p className="text-xs text-muted-foreground mt-1">{helperText}</p>}
          </div>
        );
      }}
    />
  );
};
