import {
  CalendarCheck,
  ExternalLink,
  Globe,
  Home,
  ListOrdered,
  Mail,
  Map as MapIcon,
  MapPinned,
  MessageSquareText,
  Search,
  type LucideIcon,
} from 'lucide-react';
import type { DealDetail } from '@/lib/crm/types';
import { dealLinks, type DealLinkKind } from '@/lib/crm/links';
import { cn } from '@/lib/utils';

const ICONS: Record<DealLinkKind, LucideIcon> = {
  race: Globe,
  website: Home,
  form: MessageSquareText,
  their_map: MapIcon,
  results: ListOrdered,
  date_source: CalendarCheck,
  hereday: MapPinned,
  gmail_thread: Mail,
  gmail_draft: Mail,
  search: Search,
};

/**
 * Every page a rep opens for this deal, one click each, at the top of the
 * panel. Each opens in a new tab so the panel stays where it was.
 */
const DealLinks = ({ detail }: { detail: DealDetail }) => {
  const links = dealLinks(detail);
  if (links.length === 0) return null;
  return (
    <nav aria-label="Links for this deal" className="flex flex-wrap gap-1.5">
      {links.map((l) => {
        const Icon = ICONS[l.kind];
        return (
          <a
            key={`${l.kind}:${l.href}`}
            href={l.href}
            target="_blank"
            rel="noopener noreferrer"
            title={l.title}
            className={cn(
              'inline-flex items-center gap-1.5 h-8 rounded-md border px-2.5 text-[12.5px] font-medium transition-colors',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              l.kind === 'search'
                ? 'border-dashed border-border text-muted-foreground hover:text-foreground hover:bg-muted/50'
                : 'border-border bg-card text-foreground hover:bg-muted/50',
            )}
          >
            <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
            {l.label}
            <ExternalLink className="h-3 w-3 shrink-0 text-muted-foreground/70" aria-hidden />
          </a>
        );
      })}
    </nav>
  );
};

export default DealLinks;
