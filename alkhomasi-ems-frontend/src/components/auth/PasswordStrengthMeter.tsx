import React from 'react';
import { Check, X } from 'lucide-react';
import { cn } from '../../lib/utils';

export interface PasswordStrengthMeterProps {
  password?: string;
  className?: string;
}

export const PasswordStrengthMeter: React.FC<PasswordStrengthMeterProps> = ({
  password = '',
  className,
}) => {
  const checks = {
    length: password.length >= 8,
    uppercase: /[A-Z]/.test(password),
    lowercase: /[a-z]/.test(password),
    number: /[0-9]/.test(password),
    special: /[^A-Za-z0-9]/.test(password),
  };

  const score = Object.values(checks).filter(Boolean).length;

  const getStrengthLabel = () => {
    if (!password) return { label: 'Empty', color: 'bg-muted', text: 'text-muted-foreground' };
    if (score <= 2) return { label: 'Weak', color: 'bg-red-500', text: 'text-red-500' };
    if (score <= 4) return { label: 'Fair / Moderate', color: 'bg-amber-500', text: 'text-amber-500' };
    return { label: 'Strong Security', color: 'bg-emerald-500', text: 'text-emerald-500' };
  };

  const strength = getStrengthLabel();

  return (
    <div className={cn('space-y-2 text-xs', className)}>
      {/* Strength Bar */}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-[11px] font-semibold">
          <span className="text-muted-foreground">Password Strength:</span>
          <span className={cn('font-bold', strength.text)}>{strength.label}</span>
        </div>

        <div className="grid grid-cols-5 gap-1.5 h-1.5 w-full bg-muted rounded-full overflow-hidden p-0.5 border border-border">
          {Array.from({ length: 5 }).map((_, idx) => (
            <div
              key={idx}
              className={cn(
                'h-full rounded-full transition-all duration-300',
                idx < score ? strength.color : 'bg-transparent'
              )}
            />
          ))}
        </div>
      </div>

      {/* Requirement Checklist */}
      <div className="grid grid-cols-2 gap-1.5 pt-1 text-[11px]">
        <RequirementItem label="8+ characters" isMet={checks.length} />
        <RequirementItem label="Uppercase letter" isMet={checks.uppercase} />
        <RequirementItem label="Number (0-9)" isMet={checks.number} />
        <RequirementItem label="Special symbol (!@#$)" isMet={checks.special} />
      </div>
    </div>
  );
};

const RequirementItem: React.FC<{ label: string; isMet: boolean }> = ({ label, isMet }) => (
  <div
    className={cn(
      'flex items-center gap-1.5 transition-colors font-medium',
      isMet ? 'text-emerald-600 dark:text-emerald-400 font-bold' : 'text-muted-foreground/60'
    )}
  >
    {isMet ? (
      <Check className="h-3 w-3 text-emerald-500 shrink-0" />
    ) : (
      <X className="h-3 w-3 text-muted-foreground/40 shrink-0" />
    )}
    <span className="truncate">{label}</span>
  </div>
);
