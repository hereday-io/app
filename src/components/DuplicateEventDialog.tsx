import { useState } from 'react';
import { format, addYears } from 'date-fns';
import { CalendarIcon, Copy } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import FormDialog, { FormDialogActions } from '@/components/FormDialog';
import TouchDateField from '@/components/TouchDateField';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { supabase } from '@/integrations/supabase/client';
import { useToast } from '@/hooks/use-toast';
import { errorToast } from '@/lib/userFacingError';
import { isTouchScreen } from '@/lib/touchEditor';
import { normalizeSlug, isUniqueViolation, withRandomTail } from '@/lib/slug';

interface SourceEvent {
  id: string;
  name: string;
  city: string | null;
  event_date: string | null;
  route_count: number;
  poi_count: number;
}

interface DuplicateEventDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  event: SourceEvent;
  userId: string;
  onCreated: (eventId: string) => void;
}

/** If the name contains a 4-digit year, increment it. Otherwise append " (Copy)". */
function suggestName(name: string): string {
  const match = name.match(/\b(20\d{2})\b/);
  if (match) return name.replace(match[1], String(parseInt(match[1]) + 1));
  return `${name} (Copy)`;
}

const DuplicateEventDialog = ({ open, onOpenChange, event, userId, onCreated }: DuplicateEventDialogProps) => {
  const [name, setName] = useState(() => suggestName(event.name));
  const [date, setDate] = useState<Date | undefined>(() => {
    if (!event.event_date) return undefined;
    return addYears(new Date(event.event_date + 'T00:00:00'), 1);
  });
  const [saving, setSaving] = useState(false);
  const [touch] = useState(isTouchScreen);
  const { toast } = useToast();

  const handleDuplicate = async () => {
    if (!name.trim()) return;
    setSaving(true);

    // Fetch source event's routes, pois, and city
    const { data: source, error: fetchError } = await supabase
      .from('events')
      .select('routes, pois, city')
      .eq('id', event.id)
      .single();

    if (fetchError || !source) {
      toast(errorToast(fetchError ?? new Error('source event not found'), {
        action: `copy ${event.name}`,
        logLabel: 'DuplicateEventDialog read source',
      }));
      setSaving(false);
      return;
    }

    // The plain name: the events_unique_slug trigger adds -2, -3… (so a
    // copied "Turkey Trot" becomes turkey-trot-2). One retry with a random
    // tail covers a create racing another for the same name.
    const slug = normalizeSlug(name);
    const insert = (s: string) => supabase
      .from('events')
      .insert({
        user_id: userId,
        name: name.trim(),
        city: source.city ?? null,
        event_date: date ? format(date, 'yyyy-MM-dd') : null,
        slug: s,
        status: 'draft',
        routes: source.routes ?? [],
        pois: source.pois ?? [],
        route_count: event.route_count,
        poi_count: event.poi_count,
      })
      .select('id')
      .single();
    let { data, error } = await insert(slug);
    if (isUniqueViolation(error)) ({ data, error } = await insert(withRandomTail(slug)));

    if (error || !data) {
      toast(errorToast(error, { action: `copy ${event.name}`, logLabel: 'DuplicateEventDialog insert' }));
    } else {
      onOpenChange(false);
      onCreated(data.id);
    }
    setSaving(false);
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Duplicate Event"
      icon={<Copy className="h-4 w-4 text-primary" />}
      description={<>Creates a new draft with the same route and markers as <strong>{event.name}</strong>.</>}
    >
      <div className="space-y-4 pt-2">
        <div className="space-y-2">
          <Label htmlFor="dup-name">New event name</Label>
          <Input
            id="dup-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Turkey Trot"
            autoFocus={!touch}
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor={touch ? 'dup-date' : undefined}>Event date</Label>
          {touch ? (
            <TouchDateField
              id="dup-date"
              type="date"
              value={date ? format(date, 'yyyy-MM-dd') : ''}
              onChange={(v) => setDate(v ? new Date(`${v}T00:00:00`) : undefined)}
              placeholder="Pick a date"
            />
          ) : (
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  className={cn('w-full justify-start text-left font-normal', !date && 'text-muted-foreground')}
                >
                  <CalendarIcon className="mr-2 h-4 w-4" />
                  {date ? format(date, 'PPP') : <span>Pick a date</span>}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0" align="start">
                <Calendar
                  mode="single"
                  selected={date}
                  onSelect={setDate}
                  initialFocus
                  className={cn('p-3 pointer-events-auto')}
                />
              </PopoverContent>
            </Popover>
          )}
        </div>

        <p className="text-xs text-muted-foreground bg-secondary/60 rounded-lg px-3 py-2">
          The city, route, and all markers will be copied. You can make changes in the editor.
        </p>

        <FormDialogActions onCancel={() => onOpenChange(false)}>
          <Button onClick={handleDuplicate} disabled={saving || !name.trim()}>
            {saving ? 'Duplicating…' : 'Duplicate & Edit'}
          </Button>
        </FormDialogActions>
      </div>
    </FormDialog>
  );
};

export default DuplicateEventDialog;
