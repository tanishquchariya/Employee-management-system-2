import React, { useEffect, useRef, useState } from 'react';
import { Calendar as CalendarIcon } from 'lucide-react';
import { Calendar } from './Calendar';
import { cn } from '../../lib/utils';
import { dateKeyToLocalDate, pickedDateToKey } from '../../config/locale';
import { keyToDisplay, parseTypedDate, typedDateProblem } from '../../utils/dateInput';

export interface DateFieldProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> {
  /** Error from the caller; takes precedence over the field's own format message. */
  error?: string;
  /** Extra id(s) for aria-describedby (the caller's error or helper text). */
  describedBy?: string;
}

/**
 * The shared date field behind `<Input type="date">`: shows and accepts
 * DD/MM/YYYY whatever the browser's locale, and reports YYYY-MM-DD through
 * `onChange(e)` exactly as a native date input would (`e.target.value`),
 * with '' while the text is empty or not yet a whole date.
 */
export const DateField = React.forwardRef<HTMLInputElement, DateFieldProps>(
  ({ value, defaultValue, onChange, onBlur, min, max, name, id, disabled, className, error, describedBy, placeholder, ...rest }, ref) => {
    const controlled = value !== undefined;
    const [ownValue, setOwnValue] = useState(String(defaultValue ?? ''));
    const current = controlled ? String(value ?? '') : ownValue;
    // What is being typed; null shows the stored value in DD/MM/YYYY.
    const [draft, setDraft] = useState<string | null>(null);
    const [open, setOpen] = useState(false);
    const [focused, setFocused] = useState(false);
    const boxRef = useRef<HTMLDivElement>(null);
    const messageId = React.useId();

    const minKey = typeof min === 'string' && min ? min : undefined;
    const maxKey = typeof max === 'string' && max ? max : undefined;
    const shown = draft ?? keyToDisplay(current);
    // Judged once typing pauses at the field's edge (blur), not on every keystroke.
    const problem = focused && draft !== null
      ? null
      : typedDateProblem(draft ?? keyToDisplay(current), minKey, maxKey);

    const emit = (key: string) => {
      if (!controlled) setOwnValue(key);
      if (!onChange) return;
      // Shaped like a change event from a native date input.
      const pseudoTarget = { value: key, name: name ?? '', id: id ?? '', type: 'date' } as unknown as HTMLInputElement;
      onChange({ target: pseudoTarget, currentTarget: pseudoTarget, nativeEvent: undefined, type: 'change', persist() {}, preventDefault() {}, stopPropagation() {} } as unknown as React.ChangeEvent<HTMLInputElement>);
    };

    useEffect(() => {
      if (!open) return;
      const onDown = (e: MouseEvent) => {
        if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
      };
      const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
      document.addEventListener('mousedown', onDown);
      window.addEventListener('keydown', onKey);
      return () => {
        document.removeEventListener('mousedown', onDown);
        window.removeEventListener('keydown', onKey);
      };
    }, [open]);

    const shownError = error || problem || undefined;
    const ids = [describedBy, !error && problem ? messageId : undefined].filter(Boolean).join(' ') || undefined;

    return (
      <div ref={boxRef} className="relative w-full">
        <input
          {...rest}
          ref={ref}
          id={id}
          name={name}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          placeholder={placeholder || 'DD/MM/YYYY'}
          disabled={disabled}
          value={shown}
          aria-invalid={shownError ? true : undefined}
          aria-describedby={ids}
          onChange={(e) => {
            const text = e.target.value;
            setDraft(text);
            if (!text.trim()) emit('');
            else emit(parseTypedDate(text) ?? '');
          }}
          onFocus={(e) => {
            setFocused(true);
            rest.onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            // A whole date settles into DD/MM/YYYY; anything else stays visible with its message.
            if (draft !== null && (draft.trim() === '' || parseTypedDate(draft))) setDraft(null);
            onBlur?.(e);
          }}
          className={cn(
            'flex h-9 w-full rounded-md border border-input bg-background pl-3 pr-9 py-1 text-sm shadow-xs transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50',
            shownError && 'border-destructive focus-visible:ring-destructive',
            className
          )}
        />
        <button
          type="button"
          aria-label="Open calendar"
          aria-haspopup="dialog"
          aria-expanded={open}
          disabled={disabled}
          onClick={() => setOpen((o) => !o)}
          className="absolute right-1 top-1/2 -translate-y-1/2 inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        >
          <CalendarIcon className="h-4 w-4" aria-hidden="true" />
        </button>
        {open && (
          <div role="dialog" aria-label="Choose a date" className="absolute left-0 top-full z-50 mt-1.5 rounded-xl border border-border bg-popover p-2 shadow-2xl">
            <Calendar
              selectedDate={current ? dateKeyToLocalDate(current) : undefined}
              onSelectDate={(d) => {
                const key = pickedDateToKey(d);
                setDraft(null);
                emit(key);
                setOpen(false);
              }}
            />
          </div>
        )}
        {!error && problem && (
          <p id={messageId} className="text-xs text-destructive mt-1 font-medium">{problem}</p>
        )}
      </div>
    );
  }
);
DateField.displayName = 'DateField';
