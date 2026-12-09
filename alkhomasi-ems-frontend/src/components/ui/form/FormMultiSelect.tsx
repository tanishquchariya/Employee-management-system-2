import React, { useState, useRef, useEffect } from 'react';
import { useFormContext, Controller } from 'react-hook-form';
import { Check, ChevronDown, X, Search } from 'lucide-react';
import { cn } from '../../../lib/utils';
import { SelectOption } from '../Select';

export interface FormMultiSelectProps {
  name: string;
  label?: string;
  options: SelectOption[];
  placeholder?: string;
  helperText?: string;
  required?: boolean;
  disabled?: boolean;
  className?: string;
}

export const FormMultiSelect: React.FC<FormMultiSelectProps> = ({
  name,
  label,
  options,
  placeholder = 'Select options...',
  helperText,
  required,
  disabled = false,
  className,
}) => {
  const { control } = useFormContext();
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const filteredOptions = options.filter((opt) =>
    opt.label.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <Controller
      name={name}
      control={control}
      render={({ field, fieldState: { error } }) => {
        const selectedValues: string[] = Array.isArray(field.value) ? field.value : [];

        const toggleOption = (val: string) => {
          if (disabled) return;
          const updated = selectedValues.includes(val)
            ? selectedValues.filter((v) => v !== val)
            : [...selectedValues, val];
          field.onChange(updated);
        };

        const removeValue = (val: string, e: React.MouseEvent) => {
          e.stopPropagation();
          if (disabled) return;
          field.onChange(selectedValues.filter((v) => v !== val));
        };

        const clearAll = (e: React.MouseEvent) => {
          e.stopPropagation();
          if (disabled) return;
          field.onChange([]);
        };

        return (
          <div className="w-full space-y-1" ref={containerRef}>
            {label && (
              <label className="block text-xs font-semibold text-foreground/90 uppercase tracking-wider">
                {label} {required && <span className="text-destructive font-bold ml-0.5">*</span>}
              </label>
            )}

            <div className="relative">
              <div
                tabIndex={disabled ? -1 : 0}
                onClick={() => !disabled && setIsOpen(!isOpen)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    if (!disabled) setIsOpen(!isOpen);
                  }
                }}
                className={cn(
                  'flex min-h-9 w-full flex-wrap items-center justify-between gap-1.5 rounded-md border border-input bg-background px-3 py-1.5 text-sm shadow-xs transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  error && 'border-destructive focus-visible:ring-destructive',
                  disabled && 'opacity-50 cursor-not-allowed bg-muted',
                  className
                )}
              >
                <div className="flex flex-wrap items-center gap-1 min-w-0 flex-1">
                  {selectedValues.length === 0 ? (
                    <span className="text-muted-foreground">{placeholder}</span>
                  ) : (
                    selectedValues.map((val) => {
                      const optLabel = options.find((o) => o.value === val)?.label || val;
                      return (
                        <span
                          key={val}
                          className="inline-flex items-center gap-1 rounded-md bg-accent px-2 py-0.5 text-xs font-semibold text-accent-foreground border border-border"
                        >
                          <span>{optLabel}</span>
                          {!disabled && (
                            <button aria-label="Remove selection"
                              type="button"
                              onClick={(e) => removeValue(val, e)}
                              className="text-muted-foreground hover:text-foreground p-0.5 rounded-full hover:bg-muted transition-colors cursor-pointer"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          )}
                        </span>
                      );
                    })
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0 ml-1">
                  {selectedValues.length > 0 && !disabled && (
                    <button
                      type="button"
                      onClick={clearAll}
                      className="text-muted-foreground hover:text-destructive p-0.5 rounded-md transition-colors text-xs font-medium cursor-pointer"
                      title="Clear selection"
                    >
                      Clear
                    </button>
                  )}
                  <ChevronDown className="h-4 w-4 text-muted-foreground shrink-0" />
                </div>
              </div>

              {isOpen && (
                <div className="absolute top-full left-0 mt-1 z-50 w-full rounded-md border border-border bg-popover shadow-lg p-1.5 space-y-1 animate-in fade-in zoom-in-95">
                  {options.length > 5 && (
                    <div className="relative px-1 pt-0.5 pb-1">
                      <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                      <input
                        type="text"
                        placeholder="Filter options..."
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        className="w-full pl-8 pr-2 py-1 text-xs border rounded-md bg-background focus:outline-none focus:ring-1 focus:ring-ring"
                      />
                    </div>
                  )}

                  <div className="max-h-48 overflow-y-auto space-y-0.5">
                    {filteredOptions.length === 0 ? (
                      <div className="p-2 text-center text-xs text-muted-foreground">No options match</div>
                    ) : (
                      filteredOptions.map((opt) => {
                        const isSelected = selectedValues.includes(opt.value);
                        return (
                          <div
                            key={opt.value}
                            onClick={() => toggleOption(opt.value)}
                            className={cn(
                              'flex items-center justify-between px-2.5 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors',
                              isSelected
                                ? 'bg-primary/10 text-primary font-bold'
                                : 'hover:bg-accent text-foreground'
                            )}
                          >
                            <span>{opt.label}</span>
                            {isSelected && <Check className="h-3.5 w-3.5 text-primary" />}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            {error && <p className="text-xs text-destructive mt-1">{error.message}</p>}
            {!error && helperText && <p className="text-xs text-muted-foreground mt-1">{helperText}</p>}
          </div>
        );
      }}
    />
  );
};
