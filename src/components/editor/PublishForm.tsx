import { useEffect, useRef, useState } from 'react';
import { Globe, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { normalizeSlug } from '@/lib/slug';

export type PublishResult = 'ok' | 'slug-taken' | 'failed';

interface PublishFormProps {
  /** The event's current slug, pre-filled and editable. */
  slug: string | null;
  isPublishing: boolean;
  /** Publishes, saving `slug` first when it changed. */
  onConfirm: (slug: string) => Promise<PublishResult>;
  onDone: () => void;
  onCancel?: () => void;
  /** Bigger targets, and no keyboard until the link is tapped. */
  touch?: boolean;
}

/** The public link, editable, and the button that puts it live. Shown in a
 *  popover on a computer and a sheet on a phone. */
const PublishForm = ({ slug, isPublishing, onConfirm, onDone, onCancel, touch = false }: PublishFormProps) => {
  const [value, setValue] = useState(slug ?? '');
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (touch) return;
    // Focus after the popover renders so Enter publishes straight away.
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [touch]);

  const normalized = normalizeSlug(value);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!normalized) {
      setError('Add at least one letter or number.');
      return;
    }
    setError(null);
    const result = await onConfirm(normalized);
    if (result === 'ok') onDone();
    else if (result === 'slug-taken') setError('That link is taken. Try another.');
    // 'failed' already raised a toast with the reason; stay open so a
    // retry is one click.
  };

  return (
    <form onSubmit={submit} className={touch ? 'space-y-4' : 'space-y-2.5'}>
      <label className="block">
        <span className={`font-medium text-muted-foreground ${touch ? 'text-sm' : 'text-[11px]'}`}>Public link</span>
        <div className={`mt-1 flex items-center rounded-md border bg-muted/40 font-mono focus-within:ring-2 focus-within:ring-ring ${touch ? 'flex-wrap px-1 text-base' : 'text-xs'} ${error ? 'border-destructive' : 'border-border'}`}>
          <span className={`text-muted-foreground shrink-0 pl-2 ${touch ? 'w-full pt-2 text-sm' : ''}`}>{window.location.host}/event/</span>
          <input
            ref={inputRef}
            value={value}
            onChange={(e) => { setValue(e.target.value); setError(null); }}
            aria-invalid={!!error}
            aria-describedby={error ? 'publish-slug-error' : undefined}
            className={`flex-1 min-w-0 bg-transparent pr-2 outline-none text-foreground ${touch ? 'pb-2.5 pl-2 pt-1' : 'py-1.5'}`}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
          />
        </div>
      </label>
      {error && <p id="publish-slug-error" role="alert" className={`text-destructive ${touch ? 'text-sm' : 'text-xs'}`}>{error}</p>}
      {!error && normalized && normalized !== value.trim() && (
        <p className={`text-muted-foreground ${touch ? 'text-sm' : 'text-[11px]'}`}>Will be saved as <span className="font-mono">{normalized}</span></p>
      )}
      <div className="flex gap-1.5 pt-0.5">
        {onCancel && (
          <Button type="button" variant="ghost" size="sm" className="flex-1 h-8" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button type="submit" size="sm" className={`flex-1 gap-1.5 ${touch ? 'h-12 text-base' : 'h-8'}`} disabled={isPublishing}>
          {isPublishing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Globe className="h-3.5 w-3.5" />}
          {isPublishing ? 'Publishing…' : 'Publish'}
        </Button>
      </div>
    </form>
  );
};

export default PublishForm;
