import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight, Loader2, Mail, Play, RefreshCw, Send } from 'lucide-react';
import AdminHeader from '@/components/admin/AdminHeader';
import AdminRouteGuard from '@/components/admin/AdminRouteGuard';
import { EmptyRow, SectionCard } from '@/components/admin/AdminStats';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useToast } from '@/hooks/use-toast';
import {
  lifecycleEmails,
  useLifecycleEmails,
  type LifecycleLogRow,
  type LifecycleMode,
  type RenderedLifecycleEmail,
} from '@/hooks/useLifecycleEmails';
import { cn } from '@/lib/utils';

/**
 * /admin/emails: the organizer lifecycle emails
 * (agents/email_lifecycle_strategy.md). One place to see how every email
 * looks, who the next run would email, what went out, and to move
 * between off → dry run → live.
 */

const MODES: Array<{ value: LifecycleMode; label: string; hint: string }> = [
  { value: 'off', label: 'Off', hint: 'The daily run does nothing.' },
  { value: 'dry_run', label: 'Dry run', hint: 'The daily run logs who it would email. Nothing is sent.' },
  { value: 'live', label: 'Live', hint: 'The daily run sends, from you, at 9am Chicago time.' },
];

const STATUS_STYLE: Record<LifecycleLogRow['status'], string> = {
  sent: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  dry_run: 'bg-slate-100 text-slate-700 border-slate-200',
  sending: 'bg-amber-100 text-amber-800 border-amber-200',
  failed: 'bg-red-100 text-red-800 border-red-200',
};
const STATUS_LABEL: Record<LifecycleLogRow['status'], string> = {
  sent: 'Sent',
  dry_run: 'Would send',
  sending: 'Sending',
  failed: 'Failed',
};

function fmtDate(iso: string): string {
  return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}
function fmtDay(day: string | null): string {
  if (!day) return 'no date';
  return new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

const EmailPreviewDialog = ({
  email,
  meta,
  onClose,
}: {
  email: RenderedLifecycleEmail | null;
  meta?: string;
  onClose: () => void;
}) => (
  <Dialog open={!!email} onOpenChange={(open) => !open && onClose()}>
    <DialogContent className="max-w-[720px]">
      {email && (
        <>
          <DialogHeader>
            <DialogTitle className="text-[16px] leading-snug pr-6">{email.subject}</DialogTitle>
            <DialogDescription className="text-[12.5px]">
              {meta ? `${meta} · ` : ''}Preview text: {email.preheader}
            </DialogDescription>
          </DialogHeader>
          <Tabs defaultValue="html">
            <TabsList>
              <TabsTrigger value="html">Email</TabsTrigger>
              <TabsTrigger value="text">Plain text</TabsTrigger>
            </TabsList>
            <TabsContent value="html">
              <iframe
                title={email.subject}
                srcDoc={email.html}
                sandbox=""
                className="w-full h-[520px] rounded-md border border-border bg-white"
              />
            </TabsContent>
            <TabsContent value="text">
              <pre className="h-[520px] overflow-auto whitespace-pre-wrap rounded-md border border-border bg-muted/40 p-4 text-[12.5px] leading-relaxed">
                {email.text}
              </pre>
            </TabsContent>
          </Tabs>
        </>
      )}
    </DialogContent>
  </Dialog>
);

const AdminEmailsInner = () => {
  const { data, error, loading, reload } = useLifecycleEmails();
  const { toast } = useToast();
  const [postal, setPostal] = useState('');
  const [feedback, setFeedback] = useState('');
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [testing, setTesting] = useState(false);
  const [confirmLive, setConfirmLive] = useState(false);
  const [preview, setPreview] = useState<{ email: RenderedLifecycleEmail; meta?: string } | null>(null);

  useEffect(() => {
    if (!data) return;
    setPostal(data.settings.postal_address ?? '');
    setFeedback(data.settings.feedback_url ?? '');
  }, [data]);

  const settings = data?.settings;
  const dirty = !!settings &&
    (postal.trim() !== (settings.postal_address ?? '') || feedback.trim() !== (settings.feedback_url ?? ''));

  const save = async (patch: Parameters<typeof lifecycleEmails.saveSettings>[0], done: string) => {
    setSaving(true);
    try {
      await lifecycleEmails.saveSettings(patch);
      toast({ title: done });
      await reload();
    } catch (e) {
      toast({ title: 'Not saved', description: e instanceof Error ? e.message : undefined, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const setMode = (mode: LifecycleMode) => {
    if (!settings || mode === settings.mode) return;
    if (mode === 'live') {
      setConfirmLive(true);
      return;
    }
    void save({ mode }, mode === 'off' ? 'Lifecycle emails are off' : 'Dry run: logging only, nothing sends');
  };

  const runNow = async () => {
    setRunning(true);
    try {
      const r = await lifecycleEmails.runNow();
      toast({
        title: r.mode === 'off' ? 'Mode is off: nothing ran'
          : r.mode === 'dry_run' ? `Dry run: ${r.logged} logged`
            : `Sent ${r.sent}${r.failed ? `, ${r.failed} failed` : ''}`,
      });
      await reload();
    } catch (e) {
      toast({ title: 'Run failed', description: e instanceof Error ? e.message : undefined, variant: 'destructive' });
    } finally {
      setRunning(false);
    }
  };

  const sendTests = async () => {
    setTesting(true);
    try {
      const r = await lifecycleEmails.sendTests();
      const failed = r.results.filter((x) => !x.ok);
      toast(failed.length
        ? { title: `${failed.length} of ${r.results.length} failed`, description: failed[0].detail, variant: 'destructive' }
        : { title: `Sent ${r.results.length} test emails to ${r.to}` });
    } catch (e) {
      toast({ title: 'Test send failed', description: e instanceof Error ? e.message : undefined, variant: 'destructive' });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="min-h-screen" style={{ background: 'hsl(210 20% 98%)' }}>
      <AdminHeader />
      <main className="max-w-[1180px] mx-auto px-6 pt-9 pb-16">
        <div className="flex items-center gap-1.5 text-[12.5px] text-muted-foreground mb-3">
          <Link to="/admin" className="hover:text-foreground transition-colors">Admin</Link>
          <ChevronRight className="h-3 w-3" />
          <span className="text-foreground font-medium">Emails</span>
        </div>
        <div className="flex items-end justify-between gap-4 mb-8">
          <div>
            <h1 className="font-display font-bold text-[32px] leading-none tracking-tight mb-1.5 text-foreground flex items-center gap-3">
              <Mail className="h-7 w-7 text-primary" />
              Lifecycle emails
            </h1>
            <p className="text-[14px] text-muted-foreground max-w-[70ch]">
              Short notes from you to organizers, triggered by what they do with their event. At most one
              every 3 days, five per event, and never to anyone a human is already talking to.
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => void reload()} disabled={loading} className="gap-1.5">
            <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} /> Refresh
          </Button>
        </div>

        {error && (
          <div className="mb-6 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-[13.5px] text-destructive">
            {error}
          </div>
        )}
        {!data && loading && (
          <div className="flex items-center gap-2 text-muted-foreground text-sm py-16 justify-center">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading…
          </div>
        )}

        {data && settings && (
          <div className="space-y-6">
            {/* ── Sending ─────────────────────────────────────────── */}
            <SectionCard
              title="Sending"
              hint={`From ${settings.from_address}, replies to ${settings.reply_to}. Runs daily at 15:00 UTC.`}
              action={
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={() => void sendTests()} disabled={testing || !data.resend_configured} className="gap-1.5">
                    {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                    Send me all 9 as tests
                  </Button>
                  <Button size="sm" onClick={() => void runNow()} disabled={running || settings.mode === 'off'} className="gap-1.5">
                    {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                    Run now
                  </Button>
                </div>
              }
            >
              {!data.resend_configured && (
                <p className="mb-4 text-[13px] text-amber-700">RESEND_API_KEY isn't set on the function, so nothing can send.</p>
              )}
              <div className="inline-flex rounded-lg border border-border bg-muted/40 p-1 mb-2" role="radiogroup" aria-label="Mode">
                {MODES.map((m) => (
                  <button
                    key={m.value}
                    type="button"
                    role="radio"
                    aria-checked={settings.mode === m.value}
                    disabled={saving}
                    onClick={() => setMode(m.value)}
                    className={cn(
                      'px-4 py-1.5 text-[13px] font-medium rounded-md transition-colors',
                      settings.mode === m.value
                        ? m.value === 'live' ? 'bg-emerald-600 text-white shadow-sm' : 'bg-background text-foreground shadow-sm'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              <p className="text-[12.5px] text-muted-foreground mb-6">
                {MODES.find((m) => m.value === settings.mode)?.hint}
              </p>

              <div className="grid gap-5 md:grid-cols-2 max-w-[900px]">
                <div className="space-y-1.5">
                  <Label htmlFor="postal" className="text-[13px]">Postal address (footer)</Label>
                  <Input id="postal" value={postal} onChange={(e) => setPostal(e.target.value)} placeholder="Street, City, ST 00000" />
                  <p className="text-[12px] text-muted-foreground">CAN-SPAM requires one. Live is locked until it's set. A PO box works.</p>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="feedback" className="text-[13px]">Feedback form link (optional)</Label>
                  <Input id="feedback" value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder="https://…" />
                  <p className="text-[12px] text-muted-foreground">Adds a form link to the post-race email. Without it, the email asks for a reply.</p>
                </div>
              </div>
              <Button
                size="sm"
                className="mt-4"
                disabled={!dirty || saving}
                onClick={() => void save({ postal_address: postal, feedback_url: feedback }, 'Saved')}
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />}Save
              </Button>
            </SectionCard>

            {/* ── Next run ────────────────────────────────────────── */}
            <SectionCard
              title={`Next run: ${data.upcoming.length} ${data.upcoming.length === 1 ? 'email' : 'emails'}`}
              hint={settings.mode === 'live'
                ? 'Who the next daily run will email, if nothing changes before then.'
                : 'Who the daily run would email today. In dry run these are logged, not sent.'}
            >
              {data.upcoming.length === 0 ? (
                <EmptyRow>Nobody is due an email today.</EmptyRow>
              ) : (
                <div className="divide-y divide-border">
                  {data.upcoming.map((u) => (
                    <button
                      key={`${u.event_id}-${u.email_key}`}
                      type="button"
                      onClick={() => setPreview({ email: u, meta: `To ${u.to}` })}
                      className="w-full text-left py-3 flex items-center gap-4 hover:bg-muted/40 rounded-md px-2 -mx-2"
                    >
                      <span className="w-[230px] shrink-0 text-[12.5px] font-medium text-muted-foreground">{u.label}</span>
                      <span className="flex-1 min-w-0">
                        <span className="block truncate text-[13.5px] text-foreground">{u.subject}</span>
                        <span className="block truncate text-[12px] text-muted-foreground">
                          {u.to} · {u.event_name} · {fmtDay(u.event_date)}
                        </span>
                      </span>
                      <span className="text-[12px] text-primary shrink-0">Preview</span>
                    </button>
                  ))}
                </div>
              )}
            </SectionCard>

            {/* ── All emails ──────────────────────────────────────── */}
            <SectionCard title="The emails" hint="Each one rendered with sample data. Click to see it as it arrives.">
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {data.samples.map((s) => (
                  <button
                    key={s.email_key}
                    type="button"
                    onClick={() => setPreview({ email: s, meta: s.label })}
                    className="text-left rounded-lg border border-border bg-background p-3.5 hover:border-primary/50 hover:shadow-sm transition"
                  >
                    <span className="block text-[11.5px] font-semibold uppercase tracking-wide text-muted-foreground mb-1">{s.label}</span>
                    <span className="block text-[13.5px] font-medium text-foreground leading-snug">{s.subject}</span>
                    <span className="block text-[12px] text-muted-foreground mt-1 line-clamp-2">{s.preheader}</span>
                  </button>
                ))}
              </div>
            </SectionCard>

            {/* ── Log ─────────────────────────────────────────────── */}
            <SectionCard title="Log" hint="Most recent first. Dry-run rows show what live mode would have sent that day.">
              {data.recent.length === 0 ? (
                <EmptyRow>Nothing yet. The first daily run fills this in.</EmptyRow>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-[13px]">
                    <thead>
                      <tr className="text-left text-[11.5px] uppercase tracking-wide text-muted-foreground">
                        <th className="pb-2 font-semibold">When</th>
                        <th className="pb-2 font-semibold">Email</th>
                        <th className="pb-2 font-semibold">To</th>
                        <th className="pb-2 font-semibold">Event</th>
                        <th className="pb-2 font-semibold">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {data.recent.map((r) => (
                        <tr key={r.id} className="align-top">
                          <td className="py-2 pr-4 whitespace-nowrap text-muted-foreground tabular-nums">{fmtDate(r.created_at)}</td>
                          <td className="py-2 pr-4">
                            <span className="block text-foreground">{data.labels[r.email_key] ?? r.email_key}</span>
                            {r.subject && <span className="block text-[12px] text-muted-foreground">{r.subject}</span>}
                          </td>
                          <td className="py-2 pr-4 text-muted-foreground">{r.to_email ?? '—'}</td>
                          <td className="py-2 pr-4">
                            {r.events ? (
                              <>
                                <span className="block text-foreground">{r.events.name}</span>
                                <span className="block text-[12px] text-muted-foreground">now {r.events.status}</span>
                              </>
                            ) : <span className="text-muted-foreground">deleted</span>}
                          </td>
                          <td className="py-2">
                            <Badge variant="outline" className={cn('font-medium', STATUS_STYLE[r.status])} title={r.error ?? undefined}>
                              {STATUS_LABEL[r.status]}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </SectionCard>
          </div>
        )}
      </main>

      <EmailPreviewDialog email={preview?.email ?? null} meta={preview?.meta} onClose={() => setPreview(null)} />

      <AlertDialog open={confirmLive} onOpenChange={setConfirmLive}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Start sending to organizers?</AlertDialogTitle>
            <AlertDialogDescription>
              From the next daily run, real organizers get these emails from {settings?.from_address}.
              {data && ` ${data.upcoming.length} would go out today.`} You can switch back to dry run at any time.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Not yet</AlertDialogCancel>
            <AlertDialogAction onClick={() => void save({ mode: 'live' }, 'Live: the daily run now sends')}>
              Go live
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

const AdminEmails = () => (
  <AdminRouteGuard>
    <AdminEmailsInner />
  </AdminRouteGuard>
);

export default AdminEmails;
