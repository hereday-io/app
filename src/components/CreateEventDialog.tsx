import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import FormDialog, { FormDialogActions } from '@/components/FormDialog';
import TouchDateField from '@/components/TouchDateField';
import { supabase } from '@/integrations/supabase/client';
import { useToast } from '@/hooks/use-toast';
import { errorToast } from '@/lib/userFacingError';
import { useMapboxToken } from '@/hooks/useMapboxToken';
import CitySearch from '@/components/editor/CitySearch';
import { isTouchScreen } from '@/lib/touchEditor';
import { normalizeSlug, isUniqueViolation, withRandomTail } from '@/lib/slug';

interface CreateEventDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  userId: string;
  onCreated: (eventId: string, cityCenter: [number, number] | null) => void;
}

const CreateEventDialog = ({ open, onOpenChange, userId, onCreated }: CreateEventDialogProps) => {
  const [name, setName] = useState('');
  const [city, setCity] = useState('');
  const [cityCenter, setCityCenter] = useState<[number, number] | null>(null);
  const [date, setDate] = useState('');
  const [startTime, setStartTime] = useState('');
  const [saving, setSaving] = useState(false);
  const [touch] = useState(isTouchScreen);
  const { toast } = useToast();
  const { token: mapboxToken } = useMapboxToken();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);

    // The plain name: the events_unique_slug trigger adds -2, -3… if the
    // URL is taken. One retry with a random tail covers a create racing
    // another for the same name.
    const slug = normalizeSlug(name);
    const insert = (s: string) => supabase.from('events').insert({
      user_id: userId,
      name: name.trim(),
      city: city.trim() || null,
      event_date: date || null,
      start_time: startTime || null,
      slug: s,
    }).select('id').single();
    let { data, error } = await insert(slug);
    if (isUniqueViolation(error)) ({ data, error } = await insert(withRandomTail(slug)));

    if (error || !data) {
      toast(errorToast(error, { action: 'create your event', logLabel: 'CreateEventDialog insert' }));
      setSaving(false);
      return;
    }

    toast({ title: 'Event created' });

    const center = cityCenter;
    setName('');
    setCity('');
    setCityCenter(null);
    setDate('');
    setStartTime('');
    onOpenChange(false);
    onCreated(data.id, center);
    setSaving(false);
  };

  // Treat the form as dirty once the user has typed anything meaningful
  // so the cancel/backdrop close path can confirm before discarding.
  // Ignores the tracking-window defaults (start/end/startTime often get
  // auto-filled alongside date — that's not "user input").
  const isDirty = Boolean(name.trim() || city.trim() || date || startTime);

  const handleOpenChange = (next: boolean) => {
    if (!next && isDirty && !saving) {
      // eslint-disable-next-line no-alert
      const ok = window.confirm('Discard your changes?');
      if (!ok) return;
    }
    onOpenChange(next);
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={handleOpenChange}
      title="New Event"
      description="Create a new event map to get started."
      hideDescriptionOnTouch
    >
      <form onSubmit={handleSubmit} className={touch ? 'space-y-4' : 'space-y-4 pt-2'}>
        <div className="space-y-2">
          <Label htmlFor="event-name">Event name *</Label>
          <Input
            id="event-name"
            placeholder="Spring Marathon"
            autoComplete="off"
            value={name}
            onChange={(e) => setName(e.target.value)}
            // The keyboard's Done key would otherwise create the event
            // before the fields it covers have been seen.
            enterKeyHint={touch ? 'done' : undefined}
            onKeyDown={(e) => {
              if (touch && e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); }
            }}
            required
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="event-city">City</Label>
          {mapboxToken ? (
            <CitySearch
              id="event-city"
              value={city}
              onChange={(val, center) => {
                setCity(val);
                if (center) setCityCenter(center);
              }}
              token={mapboxToken}
            />
          ) : (
            <Input
              id="event-city"
              placeholder="San Francisco"
              value={city}
              onChange={(e) => setCity(e.target.value)}
            />
          )}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-2">
            <Label htmlFor="event-date">Event date</Label>
            {touch ? (
              <TouchDateField id="event-date" type="date" value={date} onChange={setDate} placeholder="Pick a date" />
            ) : (
              <Input
                id="event-date"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="event-start-time">Start time</Label>
            {touch ? (
              <TouchDateField id="event-start-time" type="time" value={startTime} onChange={setStartTime} placeholder="Pick a time" />
            ) : (
              <Input
                id="event-start-time"
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                placeholder="07:00"
              />
            )}
          </div>
        </div>
        {/* No Pro offer here: nobody has seen the event yet, so there's
            nothing to pay for. Pro is offered where it earns its place —
            hitting a limit, branding, the Ops Center, and after publish. */}
        <FormDialogActions onCancel={() => handleOpenChange(false)}>
          <Button type="submit" disabled={saving || !name.trim()}>
            {saving ? 'Creating…' : 'Create Event'}
          </Button>
        </FormDialogActions>
        {touch && (
          <p className="text-center text-sm text-muted-foreground">
            Only the name is needed. Add the rest later.
          </p>
        )}
      </form>
    </FormDialog>
  );
};

export default CreateEventDialog;
