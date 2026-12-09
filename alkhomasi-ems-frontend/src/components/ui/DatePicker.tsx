import React, { useState, useRef, useEffect } from 'react';
import { Calendar as CalendarIcon, X } from 'lucide-react';
import { Calendar } from './Calendar';
import { cn } from '../../lib/utils';
import { APP_LOCALE, todayKey, dateKeyToLocalDate } from '../../config/locale';

export interface DatePickerProps {
  value?: Date;
  onChange?: (date: Date | undefined) => void;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
}

export const DatePicker: React.FC<DatePickerProps> = ({
  value,
  onChange,
  placeholder = 'Select date...',
  className,
  disabled = false,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const formattedDate = value
    ? value.toLocaleDateString(APP_LOCALE, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : '';

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleSelectPreset = (daysOffset: number) => {
    // From today in the app's zone (IST), not the browser's.
    const d = dateKeyToLocalDate(todayKey()) ?? new Date();
    d.setDate(d.getDate() + daysOffset);
    if (onChange) onChange(d);
    setIsOpen(false);
  };

  return (
    <div ref={containerRef} className={cn('relative inline-block w-full', className)}>
      {/* Input trigger */}
      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-disabled={disabled || undefined}
        onClick={() => !disabled && setIsOpen(!isOpen)}
        onKeyDown={(e) => {
          if (disabled) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setIsOpen(!isOpen);
          } else if (e.key === 'Escape') {
            setIsOpen(false);
          }
        }}
        className={cn(
          'flex items-center justify-between px-3 py-2 border rounded-lg bg-background text-foreground text-xs font-medium cursor-pointer transition-colors shadow-2xs hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          isOpen && 'ring-2 ring-primary/20 border-primary',
          disabled && 'opacity-50 cursor-not-allowed bg-muted'
        )}
      >
        <div className="flex items-center gap-2 min-w-0">
          <CalendarIcon className="h-4 w-4 text-muted-foreground shrink-0" />
          <span className={cn('truncate', !formattedDate && 'text-muted-foreground')}>
            {formattedDate || placeholder}
          </span>
        </div>

        {value && !disabled && (
          <button aria-label="Clear date"
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (onChange) onChange(undefined);
            }}
            className="text-muted-foreground hover:text-foreground p-0.5 rounded-full hover:bg-muted transition-colors cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Popover Calendar */}
      {isOpen && (
        <div className="absolute top-full left-0 mt-1.5 z-50 bg-popover border border-border shadow-2xl rounded-xl p-2 animate-in fade-in zoom-in-95">
          {/* Quick Preset Buttons */}
          <div className="flex items-center gap-1 pb-2 mb-2 border-b border-border/80 text-[11px]">
            <button
              type="button"
              onClick={() => handleSelectPreset(0)}
              className="px-2 py-1 rounded-md bg-muted/60 hover:bg-accent text-foreground font-medium transition-colors cursor-pointer"
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => handleSelectPreset(1)}
              className="px-2 py-1 rounded-md bg-muted/60 hover:bg-accent text-foreground font-medium transition-colors cursor-pointer"
            >
              Tomorrow
            </button>
            <button
              type="button"
              onClick={() => handleSelectPreset(7)}
              className="px-2 py-1 rounded-md bg-muted/60 hover:bg-accent text-foreground font-medium transition-colors cursor-pointer"
            >
              In 7 Days
            </button>
          </div>

          <Calendar
            selectedDate={value}
            onSelectDate={(d) => {
              if (onChange) onChange(d);
              setIsOpen(false);
            }}
          />
        </div>
      )}
    </div>
  );
};
