import { useEffect, useState } from 'react';
import { Check, Loader2, Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { supabase } from '@/integrations/supabase/client';
import { logEvent } from '@/lib/analytics';
import { MAX_NOTES, SUPPORT_EMAIL, courseMailto, markCourseSent, parseCourseLink, wasCourseSent } from '@/lib/courseRequest';

interface CourseRequestFormProps {
  eventId: string;
  eventName: string;
  /** Where the finished map's link goes. */
  userEmail?: string;
}

/**
 * Offers to build the map for an organizer who is on a phone, where the
 * route editor doesn't work. Files the request in the CRM as work due
 * today; if that fails, the same details go into an email instead, so a
 * request is never a dead end.
 */
const CourseRequestForm = ({ eventId, eventName, userEmail }: CourseRequestFormProps) => {
  const [link, setLink] = useState('');
  const [notes, setNotes] = useState('');
  const [linkError, setLinkError] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(() => wasCourseSent(eventId));

  useEffect(() => {
    logEvent('course_request_viewed', eventId);
  }, [eventId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const url = parseCourseLink(link);
    if (link.trim() && !url) {
      setLinkError("That doesn't look like a web address. Paste the full link, or describe the course below.");
      return;
    }
    if (!url && !notes.trim()) {
      setLinkError('Add a link, or describe the course below.');
      return;
    }
    setLinkError(null);
    setFailed(false);
    setSending(true);
    let error: unknown = null;
    try {
      ({ error } = await supabase.rpc('request_course_build', {
        p_event_id: eventId,
        p_link: url ?? undefined,
        p_notes: notes.trim() || undefined,
      }));
    } catch (err) {
      error = err;
    }
    setSending(false);
    if (error) {
      console.error('[CourseRequestForm] request failed', error);
      setFailed(true);
      logEvent('course_request_failed', eventId);
      return;
    }
    markCourseSent(eventId);
    setSent(true);
    logEvent('course_request_sent', eventId, {
      link_host: url ? new URL(url).hostname : null,
      has_notes: Boolean(notes.trim()),
    });
  };

  if (sent) {
    return (
      <div className="space-y-4 text-center" role="status">
        <div className="mx-auto h-14 w-14 rounded-2xl bg-emerald-500/10 text-emerald-600 flex items-center justify-center">
          <Check className="h-7 w-7" />
        </div>
        <div className="space-y-2">
          <h1 className="text-2xl font-display font-bold text-foreground">We've got your course</h1>
          <p className="text-[15px] text-muted-foreground leading-relaxed">
            We'll build the map for {eventName} and email the link
            {userEmail ? <> to <span className="font-medium text-foreground break-all">{userEmail}</span></> : ' to you'} within
            2 business days.
          </p>
        </div>
        <Button
          variant="link"
          className="h-11"
          onClick={() => {
            setLink('');
            setNotes('');
            setSent(false);
          }}
        >
          Send something else
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h1 className="text-2xl font-display font-bold text-foreground">Send us your course</h1>
        <p className="text-[15px] text-muted-foreground leading-relaxed">
          We'll build the map for {eventName} and email you the link within 2 business days. It's free.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        <div className="space-y-2">
          <Label htmlFor="course-link">Link to your course</Label>
          <Input
            id="course-link"
            inputMode="url"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            placeholder="Strava, MapMyRun or your race page"
            className="h-12"
            value={link}
            onChange={(e) => {
              setLink(e.target.value);
              setLinkError(null);
            }}
            aria-invalid={Boolean(linkError)}
            aria-describedby={linkError ? 'course-link-error' : undefined}
            disabled={sending}
          />
          {linkError && (
            <p id="course-link-error" role="alert" className="text-sm text-destructive">{linkError}</p>
          )}
        </div>
        <div className="space-y-2">
          <Label htmlFor="course-notes">Anything we should know? (optional)</Label>
          <Textarea
            id="course-notes"
            placeholder="Start and finish, water stops, parking"
            // 16px, or iOS zooms the page when the box is tapped.
            className="text-base"
            rows={3}
            maxLength={MAX_NOTES}
            value={notes}
            onChange={(e) => {
              setNotes(e.target.value);
              setLinkError(null);
            }}
            disabled={sending}
          />
        </div>

        {failed && (
          <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-foreground">
            We couldn't send that. Try again, or{' '}
            <a className="font-medium text-primary underline" href={courseMailto(eventName, link, notes)}>
              email it to {SUPPORT_EMAIL}
            </a>
            .
          </div>
        )}

        <Button type="submit" className="h-12 w-full gap-2 text-base" disabled={sending}>
          {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          {sending ? 'Sending…' : 'Send my course'}
        </Button>
      </form>

      <p className="text-sm text-muted-foreground">
        Have a PDF or a photo of the course?{' '}
        <a className="inline-block py-1 font-medium text-primary underline" href={courseMailto(eventName, link, notes)}>
          Email it to us
        </a>
      </p>
    </div>
  );
};

export default CourseRequestForm;
