import { useCallback, useEffect, useMemo, useState } from 'react';
import { Users } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { unwrap } from '@/lib/unwrap';
import { errorToast, userFacingError } from '@/lib/userFacingError';
import { PanelLoadError } from './GatingScreens';
import type { OpsEvent } from './shared';

// Subscribers panel — organizer-only list of captured emails
interface SubscriberRow {
  id: number;
  email: string;
  source: string | null;
  created_at: string;
  unsubscribed_at: string | null;
}

const SubscribersPanel = ({ event }: { event: OpsEvent }) => {
  const { toast } = useToast();
  const [rows, setRows] = useState<SubscriberRow[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [mutating, setMutating] = useState<number | null>(null);

  const fetchRows = useCallback(async () => {
    try {
      const data = unwrap(
        await supabase
          .from('event_subscribers')
          .select('id, email, source, created_at, unsubscribed_at')
          .eq('event_id', event.id)
          .order('created_at', { ascending: false })
          .limit(200),
      );
      setRows((data ?? []) as SubscriberRow[]);
      setLoadError(null);
    } catch (err) {
      // Keep any rows already on screen; they're still the best we have.
      setLoadError(userFacingError(err, { action: 'load subscribers', logLabel: 'OpsCenter subscribers' }).description);
    }
  }, [event.id]);

  useEffect(() => {
    fetchRows();
  }, [fetchRows]);

  const active = useMemo(() => (rows ?? []).filter((r) => !r.unsubscribed_at), [rows]);
  const visible = expanded ? (rows ?? []) : (rows ?? []).slice(0, 5);

  const handleUnsub = async (row: SubscriberRow) => {
    if (!window.confirm(`Unsubscribe ${row.email}? They won't receive future updates.`)) return;
    setMutating(row.id);
    const { error } = await supabase
      .from('event_subscribers')
      .update({ unsubscribed_at: new Date().toISOString() })
      .eq('id', row.id);
    setMutating(null);
    if (error) {
      toast(errorToast(error, { action: 'unsubscribe this person', logLabel: 'OpsCenter unsubscribe' }));
      return;
    }
    toast({ title: 'Unsubscribed' });
    fetchRows();
  };

  if (loadError && !rows?.length) {
    return (
      <Card>
        <CardContent className="p-5">
          <PanelLoadError title="Couldn't load subscribers" message={loadError} onRetry={fetchRows} />
        </CardContent>
      </Card>
    );
  }
  if (rows === null) {
    return (
      <Card>
        <CardContent className="p-4"><Skeleton className="h-24 w-full" /></CardContent>
      </Card>
    );
  }
  if (rows.length === 0) return null;

  return (
    <Card>
      <CardContent className="p-4">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <Users className="h-3.5 w-3.5 text-muted-foreground" />
            <span className="text-xs font-medium text-muted-foreground">Subscribers</span>
          </div>
          <span className="text-[10px] text-muted-foreground">
            {active.length} active
          </span>
        </div>
        {loadError && (
          <PanelLoadError
            inline
            className="mb-3 rounded-lg px-3 py-2"
            title="Couldn't refresh subscribers"
            message={`This list may be out of date. ${loadError}`}
            onRetry={fetchRows}
          />
        )}
        <ul className="space-y-1.5">
          {visible.map((row) => {
            const isUnsub = !!row.unsubscribed_at;
            return (
              <li
                key={row.id}
                className="flex items-center gap-2 py-1.5 border-b border-border/40 last:border-b-0"
              >
                <div className="flex-1 min-w-0">
                  <p
                    className={`text-[12px] truncate ${isUnsub ? 'text-muted-foreground line-through' : 'text-foreground'}`}
                    title={row.email}
                  >
                    {row.email}
                  </p>
                  <p className="text-[10px] text-muted-foreground font-display">
                    {row.source ? `via ${row.source}` : 'direct'}
                    {' · '}
                    {new Date(row.created_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                  </p>
                </div>
                {!isUnsub && (
                  <button
                    type="button"
                    onClick={() => handleUnsub(row)}
                    disabled={mutating === row.id}
                    title="Unsubscribe this email"
                    className="text-[10px] text-muted-foreground hover:text-destructive transition-colors px-1.5 py-0.5 rounded disabled:opacity-50"
                  >
                    {mutating === row.id ? '…' : 'Unsub'}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        {rows.length > 5 && (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="w-full mt-2 pt-2 border-t border-border/40 text-[11px] text-muted-foreground hover:text-foreground transition-colors"
          >
            {expanded ? 'Collapse' : `Show ${rows.length - 5} more →`}
          </button>
        )}
      </CardContent>
    </Card>
  );
};

export default SubscribersPanel;
