import { useState } from 'react';
import { Check, Copy, ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useDraft } from '@/hooks/crm/useCrm';
import { PLAY_HINTS, PLAY_LABELS, fillDraft } from '@/lib/crm/drafts';
import { fmtShort } from '@/lib/crm/format';
import type { DealDetail } from '@/lib/crm/types';

const CopyButton = ({ text, label }: { text: string; label: string }) => {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard blocked; the text is visible and selectable.
    }
  };
  return (
    <Button variant="outline" size="sm" onClick={copy} className="gap-1.5">
      {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
      {copied ? 'Copied' : label}
    </Button>
  );
};

// A blank compose window: the address and text go in by paste, never in a
// URL, so the director's email stays out of browser history.
const GMAIL_COMPOSE = 'https://mail.google.com/mail/?view=cm&fs=1';

/**
 * The outreach email /lead-drafts wrote for this lead, filled in for
 * whoever owns the deal. Reps who haven't claimed it see only that it's
 * waiting, the same rule as contact details.
 */
const DraftSection = ({ detail }: { detail: DealDetail }) => {
  const { deal, allowed } = detail;
  const canRead = allowed.view_details;
  const { data: draft, isLoading, error } = useDraft(deal.id, deal.has_draft && canRead);

  if (!deal.has_draft) return null;

  if (!canRead) {
    return (
      <p className="text-[13px] text-muted-foreground">
        A {deal.draft_play ? PLAY_LABELS[deal.draft_play].toLowerCase() : ''} email is written and waiting. Claim the deal to read it.
      </p>
    );
  }
  if (isLoading) return <p className="text-[13px] text-muted-foreground">Loading the draft…</p>;
  if (error) return <p className="text-[13px] text-destructive">Couldn't load the draft: {error.message}</p>;
  if (!draft) return null;

  const filled = fillDraft(draft);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="text-[12px] font-medium rounded-full bg-primary/10 text-primary px-2 py-0.5">
          {PLAY_LABELS[draft.play]}
        </span>
        <span className="text-[12.5px] text-muted-foreground">{PLAY_HINTS[draft.play]}</span>
      </div>

      {filled.missing.includes('map') && (
        <p className="text-[12.5px] rounded-md bg-amber-50 text-amber-900 border border-amber-200 px-2.5 py-1.5">
          No map linked yet. Build it, then use Link map: the link goes where the draft says [map link].
        </p>
      )}
      {filled.missing.includes('name') && (
        <p className="text-[12.5px] text-muted-foreground">
          Unclaimed: whoever claims it gets their own name and opening line in the email.
        </p>
      )}

      <div className="rounded-md border border-border bg-muted/30">
        <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
          <p className="text-[13px] min-w-0">
            <span className="text-muted-foreground">Subject: </span>
            <span className="font-medium">{filled.subject}</span>
          </p>
          <CopyButton text={filled.subject} label="Copy" />
        </div>
        <p className="px-3 py-2.5 text-[13px] leading-relaxed whitespace-pre-wrap select-text">{filled.body}</p>
      </div>

      <div className="flex flex-wrap gap-2">
        <CopyButton text={filled.body} label="Copy email" />
        <Button variant="outline" size="sm" asChild className="gap-1.5">
          <a href={GMAIL_COMPOSE} target="_blank" rel="noopener noreferrer">
            <ExternalLink className="h-3.5 w-3.5" />
            Open Gmail
          </a>
        </Button>
      </div>

      {draft.notes && (
        <details className="text-[13px]">
          <summary className="cursor-pointer text-muted-foreground hover:text-foreground">Build notes</summary>
          <p className="mt-1.5 whitespace-pre-wrap text-foreground/90">{draft.notes}</p>
        </details>
      )}

      <p className="text-[11.5px] text-muted-foreground">
        Written by {draft.written_by ?? 'someone'} {fmtShort(draft.written_at)}
        {draft.updated_by && draft.updated_at !== draft.written_at ? `, edited by ${draft.updated_by} ${fmtShort(draft.updated_at)}` : ''}.
        Read it before sending: it's a draft, not a send.
      </p>
    </div>
  );
};

export default DraftSection;
