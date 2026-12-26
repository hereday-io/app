import { useEffect, useRef, useState } from 'react';
import { Globe } from 'lucide-react';
import { Button } from '@/components/ui/button';
import PublishForm, { type PublishResult } from '@/components/editor/PublishForm';

export type { PublishResult };

interface PublishConfirmPopoverProps {
  /** The event's current slug, pre-filled and editable. */
  slug: string | null;
  canPublish: boolean;
  isPublishing: boolean;
  /** Publishes, saving `slug` first when it changed. */
  onConfirm: (slug: string) => Promise<PublishResult>;
  /** Open it without a click, for someone who came here to publish. */
  openOnLoad?: boolean;
}

/**
 * The publish step for a draft: shows the public link before it goes out
 * and lets the organizer change it. This is the last moment the URL can
 * change safely; once it's live it ends up on QR codes and in group chats,
 * so Edit details locks it.
 */
const PublishConfirmPopover = ({ slug, canPublish, isPublishing, onConfirm, openOnLoad = false }: PublishConfirmPopoverProps) => {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => { if (openOnLoad) setOpen(true); }, [openOnLoad]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    // Capture phase so the editor's own Escape handler doesn't also fire.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setOpen(false); e.stopPropagation(); }
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      <Button
        size="sm"
        onClick={() => setOpen((v) => !v)}
        disabled={isPublishing || !canPublish}
        title={!canPublish ? 'Draw a route first — you need at least 2 points to publish' : undefined}
        className="h-8 gap-1.5"
        aria-expanded={open}
      >
        <Globe className="h-4 w-4" />
        {isPublishing ? 'Publishing…' : 'Publish'}
      </Button>

      {open && (
        <div className="absolute right-0 top-full mt-2 w-80 rounded-xl bg-background border border-border shadow-lg z-50 p-3 space-y-2.5">
          <div>
            <p className="text-sm font-semibold text-foreground">Publish this event?</p>
            <p className="text-xs text-muted-foreground mt-0.5">
              Anyone with the link can see it. You can change the link now; after publishing it stays fixed so shared links and QR codes keep working.
            </p>
          </div>
          <PublishForm
            slug={slug}
            isPublishing={isPublishing}
            onConfirm={onConfirm}
            onDone={() => setOpen(false)}
            onCancel={() => setOpen(false)}
          />
        </div>
      )}
    </div>
  );
};

export default PublishConfirmPopover;
