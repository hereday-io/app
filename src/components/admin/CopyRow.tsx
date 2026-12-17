import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';

/**
 * A labelled value with a copy button. Extracted from AdminTransfers.
 * With `href` (mailto:, tel:) the value is also a link.
 */
const CopyRow = ({ label, value, href }: { label: string; value: string; href?: string }) => {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard blocked; the value is visible and selectable.
    }
  };
  return (
    <div className="flex items-start gap-2">
      <div className="min-w-0 flex-1">
        <p className="text-xs text-muted-foreground mb-0.5">{label}</p>
        <p className="text-sm text-foreground break-words select-all">
          {href ? (
            <a href={href} className="text-primary underline-offset-2 hover:underline">
              {value}
            </a>
          ) : (
            value
          )}
        </p>
      </div>
      <Button variant="outline" size="sm" onClick={copy} className="gap-1 shrink-0">
        {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
        {copied ? 'Copied' : 'Copy'}
      </Button>
    </div>
  );
};

export default CopyRow;
