import React from 'react';
import { FormProvider, UseFormReturn, FieldValues } from 'react-hook-form';
import { cn } from '../../../lib/utils';
import { FormFeedbackAlert } from './FormFeedbackAlert';

/**
 * `T` is what the fields hold; `TTransformed` is what the resolver hands to
 * `onSubmit` (they differ when the schema coerces or preprocesses a field).
 */
export interface FormProps<T extends FieldValues, TTransformed extends FieldValues = T>
  extends Omit<React.FormHTMLAttributes<HTMLFormElement>, 'onSubmit'> {
  form: UseFormReturn<T, unknown, TTransformed>;
  onSubmit: (data: TTransformed) => void | Promise<void>;
  children: React.ReactNode;
  showErrorSummary?: boolean;
  className?: string;
}

export function Form<T extends FieldValues, TTransformed extends FieldValues = T>({
  form,
  onSubmit,
  children,
  showErrorSummary = false,
  className,
  ...props
}: FormProps<T, TTransformed>) {
  const { handleSubmit, formState } = form;

  return (
    <FormProvider {...form}>
      <form
        onSubmit={handleSubmit(onSubmit)}
        className={cn('space-y-4 text-left', className)}
        noValidate
        {...props}
      >
        {showErrorSummary && formState.isSubmitted && !formState.isValid && (
          <FormFeedbackAlert
            variant="error"
            title="Form Submission Error"
            description="Please review and correct the highlighted fields before submitting."
            errors={Object.values(formState.errors).map((err) => (err?.message as string) || 'Invalid field')}
          />
        )}
        {children}
      </form>
    </FormProvider>
  );
}
