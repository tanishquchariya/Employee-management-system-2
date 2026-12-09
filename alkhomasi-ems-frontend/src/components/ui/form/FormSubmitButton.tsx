import React from 'react';
import { useFormContext } from 'react-hook-form';
import { Button, ButtonProps } from '../Button';

export interface FormSubmitButtonProps extends ButtonProps {
  children: React.ReactNode;
  loadingText?: string;
  disableIfInvalid?: boolean;
}

export const FormSubmitButton: React.FC<FormSubmitButtonProps> = ({
  children,
  loadingText,
  disableIfInvalid = false,
  isLoading: manualIsLoading,
  disabled: manualDisabled,
  type = 'submit',
  ...props
}) => {
  const formContext = useFormContext();

  const isSubmitting = formContext?.formState?.isSubmitting ?? false;
  const isValid = formContext?.formState?.isValid ?? true;

  const isLoading = manualIsLoading !== undefined ? manualIsLoading : isSubmitting;
  const disabled = manualDisabled || (disableIfInvalid && !isValid);

  return (
    <Button type={type} isLoading={isLoading} disabled={disabled} {...props}>
      {isLoading && loadingText ? loadingText : children}
    </Button>
  );
};
