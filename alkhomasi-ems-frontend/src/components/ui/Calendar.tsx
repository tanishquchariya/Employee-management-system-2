import React, { useState } from 'react';
import { ChevronLeft, ChevronRight, Calendar as CalendarIcon } from 'lucide-react';
import { cn } from '../../lib/utils';
import { Button } from './Button';

export interface CalendarProps {
  selectedDate?: Date;
  onSelectDate?: (date: Date) => void;
  className?: string;
  highlightDates?: { [key: string]: 'success' | 'warning' | 'danger' | 'info' };
}

export const Calendar: React.FC<CalendarProps> = ({
  selectedDate,
  onSelectDate,
  className,
  highlightDates = {},
}) => {
  const [currentMonth, setCurrentMonth] = useState<Date>(selectedDate || new Date());

  const year = currentMonth.getFullYear();
  const month = currentMonth.getMonth();

  const monthNames = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ];

  const daysOfWeek = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  // Days in current month
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstDayIndex = new Date(year, month, 1).getDay();

  // Previous month trailing days
  const prevMonthDays = new Date(year, month, 0).getDate();

  const handlePrevMonth = () => {
    setCurrentMonth(new Date(year, month - 1, 1));
  };

  const handleNextMonth = () => {
    setCurrentMonth(new Date(year, month + 1, 1));
  };

  const handleToday = () => {
    const today = new Date();
    setCurrentMonth(today);
    if (onSelectDate) onSelectDate(today);
  };

  const isToday = (day: number) => {
    const today = new Date();
    return (
      today.getDate() === day &&
      today.getMonth() === month &&
      today.getFullYear() === year
    );
  };

  const isSelected = (day: number) => {
    if (!selectedDate) return false;
    return (
      selectedDate.getDate() === day &&
      selectedDate.getMonth() === month &&
      selectedDate.getFullYear() === year
    );
  };

  const getDateKey = (day: number) => {
    const formattedMonth = String(month + 1).padStart(2, '0');
    const formattedDay = String(day).padStart(2, '0');
    return `${year}-${formattedMonth}-${formattedDay}`;
  };

  return (
    <div
      className={cn(
        'p-4 bg-card text-card-foreground border border-border rounded-xl shadow-xs select-none w-full max-w-sm',
        className
      )}
    >
      {/* Month Header */}
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2">
          <CalendarIcon className="h-4 w-4 text-primary" />
          <span className="font-bold text-sm text-foreground">
            {monthNames[month]} {year}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={handlePrevMonth}
            className="h-7 w-7 rounded-lg hover:bg-accent"
            aria-label="Previous Month"
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleToday}
            className="h-7 text-xs px-2"
          >
            Today
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={handleNextMonth}
            className="h-7 w-7 rounded-lg hover:bg-accent"
            aria-label="Next Month"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {/* Weekday Labels */}
      <div className="grid grid-cols-7 gap-1 text-center mb-2">
        {daysOfWeek.map((day) => (
          <span
            key={day}
            className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider"
          >
            {day}
          </span>
        ))}
      </div>

      {/* Days Grid */}
      <div className="grid grid-cols-7 gap-1">
        {/* Leading blank days from previous month */}
        {Array.from({ length: firstDayIndex }).map((_, idx) => {
          const dayNum = prevMonthDays - firstDayIndex + idx + 1;
          return (
            <div
              key={`prev-${idx}`}
              className="h-8 w-8 flex items-center justify-center text-xs text-muted-foreground/30 mx-auto"
            >
              {dayNum}
            </div>
          );
        })}

        {/* Days of current month */}
        {Array.from({ length: daysInMonth }).map((_, idx) => {
          const day = idx + 1;
          const dateKey = getDateKey(day);
          const badgeType = highlightDates[dateKey];

          const active = isSelected(day);
          const current = isToday(day);

          return (
            <button
              type="button"
              key={day}
              aria-label={`${day} ${monthNames[month]} ${year}`}
              aria-pressed={active}
              aria-current={current ? 'date' : undefined}
              onClick={() => {
                const clickedDate = new Date(year, month, day);
                if (onSelectDate) onSelectDate(clickedDate);
              }}
              className={cn(
                'h-8 w-8 rounded-lg flex flex-col items-center justify-center text-xs font-medium cursor-pointer transition-all relative mx-auto',
                active
                  ? 'bg-primary text-primary-foreground font-bold shadow-xs scale-105'
                  : current
                  ? 'border border-primary text-primary font-bold bg-primary/10'
                  : 'hover:bg-accent text-foreground'
              )}
            >
              <span>{day}</span>
              {badgeType && !active && (
                <span
                  className={cn(
                    'h-1 w-1 rounded-full absolute bottom-1',
                    badgeType === 'success' && 'bg-emerald-500',
                    badgeType === 'warning' && 'bg-amber-500',
                    badgeType === 'danger' && 'bg-red-500',
                    badgeType === 'info' && 'bg-blue-500'
                  )}
                />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
};
