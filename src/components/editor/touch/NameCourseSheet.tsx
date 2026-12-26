import { useState } from 'react';
import { Input } from '@/components/ui/input';
import { COURSE_NAMES } from '@/lib/touchEditor';
import TouchButton from './TouchButton';
import TouchSheet from './TouchSheet';

interface NameCourseSheetProps {
  open: boolean;
  miles: number;
  /** Names already on this event, so the same one isn't offered twice. */
  taken: string[];
  onName: (name: string) => void;
  onSkip: () => void;
}

/** Asked once, when a course is finished. Without it runners pick between
 *  "Route 1" and "Route 2". */
const NameCourseSheet = ({ open, miles, taken, onName, onSkip }: NameCourseSheetProps) => {
  const [name, setName] = useState('');
  const used = new Set(taken.map((t) => t.trim().toLowerCase()));
  const offered = COURSE_NAMES.filter((n) => !used.has(n.toLowerCase()));

  return (
    <TouchSheet
      open={open}
      onClose={onSkip}
      title="Name this course"
      description={`Runners see this name on your map. You drew ${miles.toFixed(2)} miles.`}
    >
      {offered.length > 0 && (
        <div className="flex gap-2">
          {offered.map((n) => (
            <TouchButton key={n} variant="outline" className="h-14 flex-auto px-3 text-base" onClick={() => onName(n)}>{n}</TouchButton>
          ))}
        </div>
      )}
      <form
        className="mt-6 space-y-3"
        onSubmit={(e) => { e.preventDefault(); if (name.trim()) onName(name.trim()); }}
      >
        <label htmlFor="course-name" className="block text-sm font-medium text-muted-foreground">Or type your own</label>
        <Input
          id="course-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Kids' mile"
          maxLength={60}
          enterKeyHint="done"
          autoComplete="off"
          className="h-12 text-base md:text-base"
        />
        <TouchButton type="submit" className="h-12 w-full text-base" disabled={!name.trim()}>Save name</TouchButton>
      </form>
      <TouchButton variant="ghost" className="mt-2 h-12 w-full text-muted-foreground" onClick={onSkip}>Skip for now</TouchButton>
    </TouchSheet>
  );
};

export default NameCourseSheet;
