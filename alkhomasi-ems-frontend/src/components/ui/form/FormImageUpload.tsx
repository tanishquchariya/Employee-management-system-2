import React, { useRef, useState } from 'react';
import { useFormContext, Controller } from 'react-hook-form';
import { Image, X, RefreshCw } from 'lucide-react';
import { cn } from '../../../lib/utils';
import { toast } from '../../../context/ToastContext';

export interface FormImageUploadProps {
  name: string;
  label?: string;
  helperText?: string;
  required?: boolean;
  maxSizeMB?: number;
  accept?: string;
  disabled?: boolean;
  className?: string;
}

export const FormImageUpload: React.FC<FormImageUploadProps> = ({
  name,
  label,
  helperText,
  required,
  maxSizeMB = 5,
  accept = 'image/jpeg,image/png,image/webp,image/gif',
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
        const previewUrl =
          typeof field.value === 'string'
            ? field.value
            : field.value instanceof File
            ? URL.createObjectURL(field.value)
            : null;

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

            {previewUrl ? (
              <div className="relative group rounded-lg border border-border overflow-hidden bg-muted/30 p-2 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <img
                    src={previewUrl}
                    alt="Upload preview"
                    className="h-14 w-14 rounded-md object-cover border border-border shrink-0 bg-background"
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-foreground truncate">
                      {field.value instanceof File ? field.value.name : 'Image Uploaded'}
                    </p>
                    <p className="text-[10px] text-muted-foreground">
                      {field.value instanceof File
                        ? `${(field.value.size / (1024 * 1024)).toFixed(2)} MB`
                        : 'Image URL'}
                    </p>
                  </div>
                </div>

                {!disabled && (
                  <div className="flex items-center gap-1 shrink-0">
                    <button aria-label="Replace image"
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="p-1.5 rounded-md hover:bg-accent text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                      title="Replace image"
                    >
                      <RefreshCw className="h-4 w-4" />
                    </button>
                    <button aria-label="Remove image"
                      type="button"
                      onClick={handleRemove}
                      className="p-1.5 rounded-md hover:bg-destructive/10 text-muted-foreground hover:text-destructive transition-colors cursor-pointer"
                      title="Remove image"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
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
                  'border-2 border-dashed rounded-lg p-4 text-center cursor-pointer transition-all flex flex-col items-center justify-center gap-1.5 bg-background hover:bg-accent/40',
                  isDragging && 'border-primary bg-primary/5',
                  error && 'border-destructive bg-destructive/5',
                  disabled && 'opacity-50 cursor-not-allowed hover:bg-background',
                  className
                )}
              >
                <div className="p-2.5 rounded-full bg-muted/80 text-muted-foreground">
                  <Image className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-xs font-semibold text-foreground">
                    Click to upload <span className="text-muted-foreground font-normal">or drag and drop</span>
                  </p>
                  <p className="text-[10px] text-muted-foreground mt-0.5">
                    PNG, JPG, WEBP, GIF up to {maxSizeMB}MB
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
