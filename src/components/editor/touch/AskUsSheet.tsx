import { useEffect, useState } from 'react';
import { Check, Loader2, Send } from 'lucide-react';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { supabase } from '@/integrations/supabase/client';
import { logEvent } from '@/lib/analytics';
import { MAX_QUESTION, SUPPORT_EMAIL, questionMailto } from '@/lib/editorQuestion';
import TouchButton from './TouchButton';
import TouchSheet from './TouchSheet';

interface AskUsSheetProps {
  open: boolean;
  onClose: () => void;
  eventId: string;
  eventName: string;
  /** Where the answer goes. */
  userEmail?: string;
  /** What they were doing, sent along with the question. */
  context: string;
}

/**
 * The way out when someone is stuck. Files the question in the CRM as work
 * due today; if that fails for any reason, the same words go into an email,
 * so asking never hits a dead end of its own.
 */
const AskUsSheet = ({ open, onClose, eventId, eventName, userEmail, context }: AskUsSheetProps) => {
  const [question, setQuestion] = useState('');
  const [state, setState] = useState<'writing' | 'sending' | 'sent' | 'failed'>('writing');
  const [empty, setEmpty] = useState(false);

  useEffect(() => {
    if (!open) return;
    // A half-written question survives closing the sheet; a sent one doesn't.
    setState((s) => (s === 'sent' ? 'writing' : s));
    logEvent('editor_question_opened', eventId, { surface: 'touch' });
  }, [open, eventId]);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!question.trim()) { setEmpty(true); return; }
    setState('sending');
    let error: unknown = null;
    try {
      ({ error } = await supabase.rpc('ask_editor_question', {
        p_event_id: eventId,
        p_question: question.trim(),
        p_context: context,
      }));
    } catch (err) {
      error = err;
    }
    if (error) {
      console.error('[AskUsSheet] question failed', error);
      setState('failed');
      logEvent('editor_question_failed', eventId, { surface: 'touch' });
      return;
    }
    setQuestion('');
    setState('sent');
    logEvent('editor_question_sent', eventId, { surface: 'touch' });
  };

  if (state === 'sent') {
    return (
      <TouchSheet open={open} onClose={onClose} title="Ask us">
        <div className="space-y-5 pt-6 text-center" role="status">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-600">
            <Check className="h-7 w-7" />
          </div>
          <div className="space-y-2">
            <h2 className="text-xl font-bold text-foreground">We've got your question</h2>
            <p className="text-[15px] leading-relaxed text-muted-foreground">
              We'll reply{userEmail ? <> to <span className="break-all font-medium text-foreground">{userEmail}</span></> : ' by email'}.
              Your map is saved, so you can keep going or come back later.
            </p>
          </div>
          <TouchButton className="h-12 w-full text-base" onClick={onClose}>Back to my map</TouchButton>
        </div>
      </TouchSheet>
    );
  }

  return (
    <TouchSheet
      open={open}
      onClose={onClose}
      title="Ask us"
      description="Stuck, or not sure how to show something? Tell us and a person will email you back."
    >
      <form onSubmit={send} className="space-y-4" noValidate>
        <div className="space-y-2">
          <Label htmlFor="editor-question">Your question</Label>
          <Textarea
            id="editor-question"
            // 16px, or iOS zooms the page when the box is tapped.
            className="min-h-[128px] text-base"
            placeholder="How do I show two laps of the same loop?"
            maxLength={MAX_QUESTION}
            value={question}
            onChange={(e) => { setQuestion(e.target.value); setEmpty(false); }}
            aria-invalid={empty}
            aria-describedby={empty ? 'editor-question-error' : undefined}
            disabled={state === 'sending'}
          />
          {empty && <p id="editor-question-error" role="alert" className="text-sm text-destructive">Type your question first.</p>}
        </div>

        {state === 'failed' && (
          <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-foreground">
            We couldn't send that. Try again, or{' '}
            <a className="font-medium text-primary underline" href={questionMailto(eventName, question)}>
              email it to {SUPPORT_EMAIL}
            </a>
            .
          </div>
        )}

        <TouchButton type="submit" className="h-12 w-full gap-2 text-base" disabled={state === 'sending'}>
          {state === 'sending' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          {state === 'sending' ? 'Sending…' : 'Send'}
        </TouchButton>
      </form>
    </TouchSheet>
  );
};

export default AskUsSheet;
