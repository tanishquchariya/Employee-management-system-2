import React, { useRef, useState } from 'react';
import { useFormContext, Controller } from 'react-hook-form';
import { FileText, Upload, X, CheckCircle } from 'lucide-react';
import { cn } from '../../../lib/utils';
import { toast } from '../../../context/ToastContext';

export interface FormFileUploadProps {
  name: string;
  label?: string;
  helperText?: string;
  required?: boolean;
  maxSizeMB?: number;
  accept?: string;
  disabled?: boolean;
  className?: string;
}

export const FormFileUpload: React.FC<FormFileUploadProps> = ({
  name,
  label,
  helperText,
  required,
  maxSizeMB = 10,
  accept = '.pdf,.doc,.docx,.xlsx,.csv,.zip',
  disabled = false,
  className,
}) => {
  const { control } = useFormContext();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  return (
    <Controller
      name={name}
      control={control}
      render={({ field, fieldState: { error } }) => {
        const fileObj = field.value instanceof File ? field.value : null;
        const fileName = fileObj ? fileObj.name : typeof field.value === 'string' ? field.value : null;

        const handleFileChange = (file: File | null) => {
          if (!file) return;
          if (file.size > maxSizeMB * 1024 * 1024) {
            toast.error(`File size exceeds ${maxSizeMB}MB limit`);
            return;
          }
          field.onChange(file);
        };

        const handleDrop = (e: React.DragEvent) => {
          e.preventDefault();
          setIsDragging(false);
          if (disabled) return;
          if (e.dataTransfer.files && e.dataTransfer.files[0]) {
            handleFileChange(e.dataTransfer.files[0]);
          }
        };

        const handleRemove = (e: React.MouseEvent) => {
          e.stopPropagation();
          field.onChange(null);
          if (fileInputRef.current) fileInputRef.current.value = '';
        };

        return (
          <div className="w-full space-y-1">
            {label && (
              <label className="block text-xs font-semibold text-foreground/90 uppercase tracking-wider">
                {label} {required && <span className="text-destructive font-bold ml-0.5">*</span>}
              </label>
            )}

            <input
              type="file"
              ref={fileInputRef}
              accept={accept}
              disabled={disabled}
              className="hidden"
              onChange={(e) => {
                if (e.target.files && e.target.files[0]) {
                  handleFileChange(e.target.files[0]);
                }
              }}
            />

            {fileName ? (
              <div className="rounded-lg border border-border bg-muted/30 p-2.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="p-2 rounded-md bg-primary/10 text-primary shrink-0">
                    <FileText className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-foreground truncate">{fileName}</p>
                    {fileObj && (
                      <p className="text-[10px] text-muted-foreground flex items-center gap-1">
                        <span>{(fileObj.size / 1024).toFixed(1)} KB</span>
                        <span>•</span>
                        <span className="text-emerald-600 font-semibold flex items-center gap-0.5">
                          <CheckCircle className="h-3 w-3" /> Ready
                        </span>
                      </p>
                    )}
                  </div>
                </div>

                {!disabled && (
                  <button aria-label="Remove file"
                    type="button"
                    onClick={handleRemove}
                    className="p-1.5 rounded-md hover:bg-destructive/10 text-muted-foreground hover:text-destructive transition-colors cursor-pointer shrink-0"
                    title="Remove file"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
            ) : (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                onClick={() => !disabled && fileInputRef.current?.click()}
                className={cn(
                  'border-2 border-dashed rounded-lg p-4 text-center cursor-pointer transition-all flex flex-col items-center justify-center gap-1 bg-background hover:bg-accent/40',
                  isDragging && 'border-primary bg-primary/5',
                  error && 'border-destructive bg-destructive/5',
                  disabled && 'opacity-50 cursor-not-allowed hover:bg-background',
                  className
                )}
              >
                <div className="p-2 rounded-full bg-muted/80 text-muted-foreground">
                  <Upload className="h-4 w-4" />
                </div>
                <div>
                  <p className="text-xs font-semibold text-foreground">
                    Upload file <span className="text-muted-foreground font-normal">or drag & drop</span>
                  </p>
                  <p className="text-[10px] text-muted-foreground mt-0.5">
                    Supports {accept} up to {maxSizeMB}MB
                  </p>
                </div>
              </div>
            )}

            {error && <p className="text-xs text-destructive mt-1">{error.message}</p>}
            {!error && helperText && <p className="text-xs text-muted-foreground mt-1">{helperText}</p>}
          </div>
        );
      }}
    />
  );
};
