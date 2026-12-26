import { CalendarDays, Clock } from 'lucide-react';

interface TouchDateFieldProps {
  id: string;
  type: 'date' | 'time';
  /** yyyy-mm-dd or HH:mm, as the native input has it. Empty for none. */
  value: string;
  onChange: (value: string) => void;
  /** Shown while empty. An iPhone shows a blank box otherwise. */
  placeholder: string;
}

/** The value in the reader's own format, or '' when there is none. */
export function shownDate(type: 'date' | 'time', value: string): string {
  if (!value) return '';
  const at = new Date(type === 'date' ? `${value}T00:00:00` : `2000-01-01T${value}`);
  if (Number.isNaN(at.getTime())) return '';
  return type === 'date'
    ? at.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
    : at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

/**
 * Date or time on a phone. Safari gives its own date and time boxes a
 * width that ignores the page and pushes them past the edge of the screen.
 * So the box here is ours, and the native input lies invisible on top of
 * it: a tap still opens the phone's own picker.
 */
const TouchDateField = ({ id, type, value, onChange, placeholder }: TouchDateFieldProps) => {
  const Icon = type === 'date' ? CalendarDays : Clock;
  const shown = shownDate(type, value);
  return (
    <div className="relative flex h-12 min-w-0 items-center justify-between gap-2 overflow-hidden rounded-md border border-input bg-background px-3 focus-within:border-ring focus-within:ring-1 focus-within:ring-ring">
      <span aria-hidden="true" className={`truncate text-base ${shown ? 'text-foreground' : 'text-muted-foreground'}`}>
        {shown || placeholder}
      </span>
      <Icon aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" />
      <input
        id={id}
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        // A phone opens its picker from anywhere in the box. A mouse, in a
        // narrow window, only does from an icon nobody can see here.
        onClick={(e) => {
          if (!window.matchMedia?.('(pointer: fine)').matches) return;
          try { e.currentTarget.showPicker(); } catch { /* It can still be typed. */ }
        }}
        className="absolute inset-0 h-full w-full min-w-0 cursor-pointer appearance-none opacity-0"
      />
    </div>
  );
};

export default TouchDateField;
