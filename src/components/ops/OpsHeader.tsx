import { Link } from 'react-router-dom';
import { ArrowLeft, Copy, ExternalLink, ListChecks, Navigation, Radio } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import type { OpsEvent } from './shared';

function formatDate(value: string | null): string {
  if (!value) return '';
  const d = new Date(value.includes('T') ? value : value + 'T00:00:00');
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

const OpsHeader = ({
  event,
  onBack,
  locked,
  onOpenStatusDialog,
  onDownloadChecklist,
  checklistLoading,
}: {
  event: OpsEvent;
  onBack: () => void;
  locked?: boolean;
  onOpenStatusDialog?: () => void;
  onDownloadChecklist?: () => void;
  checklistLoading?: boolean;
}) => {
  // Hide Checklist for past events — a race-day checklist for a race
  // that already happened has no value. Matches the same gate on the
  // Dashboard card button.
  const today = new Date().toISOString().slice(0, 10);
  const isPastEvent = !!event.event_date && event.event_date < today;
  const { toast } = useToast();
  const publicUrl = event.slug ? `${window.location.origin}/event/${event.slug}` : null;

  const handleCopy = async () => {
    if (!publicUrl) return;
    try {
      await navigator.clipboard.writeText(publicUrl);
      toast({ title: 'Share link copied!' });
    } catch {
      toast({ title: "Couldn't copy the link", description: publicUrl, variant: 'destructive' });
    }
  };

  return (
    <header className="sticky top-0 z-40 border-b border-border bg-card/85 backdrop-blur-md">
      <div className="max-w-[1180px] mx-auto px-6 py-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3 min-w-0">
          <button
            onClick={onBack}
            aria-label="Back to dashboard"
            className="h-9 w-9 shrink-0 flex items-center justify-center rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-primary">
              <Radio className="h-3 w-3" />
              Ops Center
            </div>
            <h1 className="font-display font-bold text-[18px] leading-tight text-foreground truncate">
              {event.name}
            </h1>
            <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[11.5px] text-muted-foreground">
              {event.event_date && <span>{formatDate(event.event_date)}</span>}
              {event.city && <span>· {event.city}</span>}
              <span
                className="ml-1 font-display font-semibold text-[9.5px] uppercase tracking-wider px-1.5 py-0.5 rounded-full"
                style={
                  event.status === 'published'
                    ? { background: 'hsl(152 60% 42%)', color: 'white' }
                    : { background: 'hsl(210 15% 93%)', color: 'hsl(215 20% 45%)' }
                }
              >
                {event.status === 'published' ? 'Live' : 'Draft'}
              </span>
              <span
                className="font-display font-semibold text-[9.5px] uppercase tracking-wider px-1.5 py-0.5 rounded-full"
                style={
                  event.paid_at
                    ? {
                        background: 'hsl(217 91% 50% / 0.1)',
                        color: 'hsl(217 91% 40%)',
                        border: '1px solid hsl(217 91% 50% / 0.2)',
                      }
                    : { background: 'hsl(45 93% 94%)', color: 'hsl(32 65% 35%)' }
                }
              >
                {event.paid_at ? 'Pro' : 'Free'}
              </span>
            </div>
          </div>
        </div>

        {!locked && (
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <Button variant="outline" size="sm" className="h-8 gap-1.5" asChild>
              <Link to={`/editor?id=${event.id}`}>
                <ExternalLink className="h-3 w-3" />
                Editor
              </Link>
            </Button>
            {publicUrl && (
              <>
                <Button variant="outline" size="sm" className="h-8 gap-1.5" onClick={handleCopy}>
                  <Copy className="h-3 w-3" />
                  Copy link
                </Button>
                <Button variant="outline" size="sm" className="h-8 gap-1.5" asChild>
                  <a href={publicUrl} target="_blank" rel="noopener noreferrer">
                    <Navigation className="h-3 w-3" />
                    View live
                  </a>
                </Button>
              </>
            )}
            {onOpenStatusDialog && (
              <Button variant="outline" size="sm" className="h-8 gap-1.5" onClick={onOpenStatusDialog}>
                <Radio className="h-3 w-3" />
                Volunteer link
              </Button>
            )}
            {onDownloadChecklist && !isPastEvent && (
              <Button
                variant="outline"
                size="sm"
                className="h-8 gap-1.5"
                onClick={onDownloadChecklist}
                disabled={checklistLoading}
              >
                <ListChecks className="h-3 w-3" />
                {checklistLoading ? 'Preparing…' : 'Checklist'}
              </Button>
            )}
          </div>
        )}
      </div>
    </header>
  );
};

export default OpsHeader;
