import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, History, Loader2, RotateCcw, Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import {
  lifecycleEmails,
  type LifecycleSettings,
  type SavedTemplate,
  type TemplateVersion,
} from '@/hooks/useLifecycleEmails';
import { renderSample } from '@/lib/lifecyclePreview';
import {
  LIFECYCLE_LABELS,
  PLACEHOLDERS,
  type RenderedEmail,
  type TemplateFields,
  type VariantInfo,
  checkTemplate,
  defaultTemplate,
} from '@/lib/lifecycleTemplates';
import { cn } from '@/lib/utils';

/**
 * Edits the words of one version of a lifecycle email. The preview on
 * the right is rendered in the browser by the same code that sends, and
 * the edge function runs the same checks again before it saves.
 */

type FieldKey = keyof TemplateFields;
type FieldEl = HTMLInputElement | HTMLTextAreaElement;

const FIELD_KEYS: FieldKey[] = ['subject', 'preheader', 'body', 'button', 'link'];

const sameFields = (a: TemplateFields, b: TemplateFields) =>
  FIELD_KEYS.every((k) => (a[k] ?? '') === (b[k] ?? ''));

function fmtWhen(iso: string): string {
  return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

interface Props {
  variant: VariantInfo | null;
  saved: SavedTemplate | undefined;
  settings: LifecycleSettings;
  onClose: () => void;
  onSaved: () => void;
}

const TemplateEditor = ({ variant, saved, settings, onClose, onSaved }: Props) => {
  const { toast } = useToast();
  const [fields, setFields] = useState<TemplateFields | null>(null);
  const [initial, setInitial] = useState<TemplateFields | null>(null);
  const [lastField, setLastField] = useState<FieldKey>('body');
  const [noViews, setNoViews] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [history, setHistory] = useState<TemplateVersion[] | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [lastGood, setLastGood] = useState<RenderedEmail | null>(null);
  const refs = useRef<Partial<Record<FieldKey, FieldEl | null>>>({});

  // Load the variant's current words whenever a different one opens.
  useEffect(() => {
    if (!variant) {
      setFields(null);
      return;
    }
    const start = { ...defaultTemplate(variant.id), ...(saved?.fields ?? {}) };
    setFields(start);
    setInitial(start);
    setNoViews(false);
    setHistory(null);
    setHistoryError(null);
    setLastGood(null);
    setLastField('body');
    // Only when the dialog opens on a variant, not when saved data refreshes under it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [variant?.id]);

  const defaults = variant ? defaultTemplate(variant.id) : null;
  const check = useMemo(
    () => (variant && fields ? checkTemplate(variant.id, fields) : { errors: [], warnings: [] }),
    [variant, fields],
  );
  const preview = useMemo(() => {
    if (!variant || !fields || check.errors.length) return null;
    return renderSample(variant.id, settings, { [variant.id]: fields }, { noViews });
  }, [variant, fields, check.errors.length, settings, noViews]);

  // While there are errors, keep showing the last version that rendered.
  useEffect(() => {
    if (preview) setLastGood(preview);
  }, [preview]);
  const shown = preview ?? lastGood;

  if (!variant || !fields || !defaults || !initial) {
    return <Dialog open={false} onOpenChange={() => onClose()} />;
  }

  const dirty = !sameFields(fields, initial);
  const isDefault = sameFields(fields, defaults);

  const set = (k: FieldKey, v: string) => setFields((f) => (f ? { ...f, [k]: v } : f));

  const insert = (text: string) => {
    const el = refs.current[lastField];
    const current = fields[lastField] ?? '';
    const start = el?.selectionStart ?? current.length;
    const end = el?.selectionEnd ?? current.length;
    set(lastField, current.slice(0, start) + text + current.slice(end));
    requestAnimationFrame(() => {
      if (!el) return;
      el.focus();
      el.setSelectionRange(start + text.length, start + text.length);
    });
  };

  const close = () => {
    if (dirty && !window.confirm('Close without saving your changes?')) return;
    onClose();
  };

  const save = async () => {
    setSaving(true);
    try {
      await lifecycleEmails.saveTemplate(variant.id, isDefault ? null : fields);
      toast({ title: isDefault ? 'Back to the built-in words' : 'Saved. The next run uses these words.' });
      onSaved();
      onClose();
    } catch (e) {
      toast({ title: 'Not saved', description: e instanceof Error ? e.message : undefined, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const sendTest = async () => {
    setTesting(true);
    try {
      const r = await lifecycleEmails.sendDraftTest(variant.id, fields);
      const failed = r.results.find((x) => !x.ok);
      toast(failed
        ? { title: 'Test send failed', description: failed.detail, variant: 'destructive' }
        : { title: `Sent a test to ${r.to}`, description: 'With these words, saved or not.' });
    } catch (e) {
      toast({ title: 'Test send failed', description: e instanceof Error ? e.message : undefined, variant: 'destructive' });
    } finally {
      setTesting(false);
    }
  };

  const loadHistory = async (open: boolean) => {
    if (!open || history) return;
    try {
      setHistory((await lifecycleEmails.templateHistory(variant.id)).versions);
    } catch (e) {
      setHistoryError(e instanceof Error ? e.message : 'Could not load history');
    }
  };

  const fieldProps = (k: FieldKey) => ({
    id: `tpl-${k}`,
    value: fields[k] ?? '',
    onFocus: () => setLastField(k),
    onChange: (e: React.ChangeEvent<FieldEl>) => set(k, e.target.value),
    ref: (el: FieldEl | null) => {
      refs.current[k] = el;
    },
  });

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="max-w-[1240px] w-[96vw] h-[92vh] flex flex-col gap-4">
        <DialogHeader>
          <DialogTitle className="text-[17px]">
            {LIFECYCLE_LABELS[variant.key]} <span className="text-muted-foreground font-normal">· {variant.name}</span>
          </DialogTitle>
          <DialogDescription className="text-[12.5px]">Goes out when: {variant.when}</DialogDescription>
        </DialogHeader>

        <div className="grid flex-1 min-h-0 gap-6 lg:grid-cols-2">
          {/* ── Words ─────────────────────────────────────────── */}
          <div className="min-h-0 overflow-y-auto pr-1 space-y-4">
            <div>
              <p className="text-[12px] text-muted-foreground mb-1.5">
                Placeholders. Click one to put it where your cursor is in the <strong>{lastField === 'preheader' ? 'preview text' : lastField === 'link' ? 'form link' : lastField}</strong>:
              </p>
              <div className="flex flex-wrap gap-1.5">
                {variant.placeholders.map((p) => {
                  const optional = variant.optional.includes(p);
                  return (
                    <button
                      key={p}
                      type="button"
                      onClick={() => insert(optional ? `{{#${p}}}{{${p}}}{{/${p}}}` : `{{${p}}}`)}
                      title={`${PLACEHOLDERS[p].label}, e.g. ${PLACEHOLDERS[p].example}${optional ? '. Can be empty, so it comes wrapped in a section that only shows when there is one.' : ''}`}
                      className="rounded-md border border-primary/25 bg-primary/5 px-2 py-0.5 font-mono text-[12px] text-primary hover:bg-primary/10"
                    >
                      {`{{${p}}}`}
                      {optional && <span className="ml-1 text-muted-foreground">optional</span>}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="tpl-subject" className="text-[13px]">Subject</Label>
              <Input {...fieldProps('subject')} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tpl-preheader" className="text-[13px]">Preview text</Label>
              <Input {...fieldProps('preheader')} />
              <p className="text-[12px] text-muted-foreground">The grey line most inboxes show after the subject.</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tpl-body" className="text-[13px]">Body</Label>
              <Textarea {...fieldProps('body')} rows={14} className="font-mono text-[13px] leading-relaxed" />
              <p className="text-[12px] text-muted-foreground">
                A blank line starts a new paragraph. <code>**bold**</code>, <code>[link text](https://…)</code>, and
                lines starting with <code>- </code> or <code>1. </code> make lists. "Hi Kevin," above and your
                sign-off below are added for you.
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tpl-button" className="text-[13px]">Button</Label>
              <Input {...fieldProps('button')} />
              <p className="text-[12px] text-muted-foreground">
                {variant.replyButton
                  ? 'This button opens a reply to you. The plain-text version leaves it out.'
                  : 'Where it goes is fixed in code, with click tracking.'}
              </p>
            </div>
            {variant.hasLink && (
              <div className="space-y-1.5">
                <Label htmlFor="tpl-link" className="text-[13px]">Feedback form link text</Label>
                <Input {...fieldProps('link')} />
                <p className="text-[12px] text-muted-foreground">
                  {settings.feedback_url
                    ? 'Shown under the button, linking to your feedback form.'
                    : 'Only shows once you set a feedback form link under Sending.'}
                </p>
              </div>
            )}

          </div>

          {/* ── Preview ───────────────────────────────────────── */}
          <div className="min-h-0 flex flex-col">
            <div className="mb-2 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-[13.5px] font-semibold text-foreground">{shown?.subject ?? '—'}</p>
                <p className="truncate text-[12px] text-muted-foreground">{shown?.preheader}</p>
              </div>
              {variant.optional.includes('views') && (
                <label className="flex shrink-0 items-center gap-2 text-[12px] text-muted-foreground">
                  <Switch checked={noViews} onCheckedChange={setNoViews} />
                  No views yet
                </label>
              )}
            </div>
            <Tabs defaultValue="html" className="flex min-h-0 flex-1 flex-col">
              <TabsList className="self-start">
                <TabsTrigger value="html">Email</TabsTrigger>
                <TabsTrigger value="text">Plain text</TabsTrigger>
              </TabsList>
              <div className={cn('relative min-h-0 flex-1', !preview && 'opacity-60')}>
                <TabsContent value="html" className="h-full mt-2">
                  <iframe
                    title="Preview"
                    srcDoc={shown?.html ?? ''}
                    sandbox=""
                    className="h-full w-full rounded-md border border-border bg-white"
                  />
                </TabsContent>
                <TabsContent value="text" className="h-full mt-2">
                  <pre className="h-full overflow-auto whitespace-pre-wrap rounded-md border border-border bg-muted/40 p-4 text-[12.5px] leading-relaxed">
                    {shown?.text}
                  </pre>
                </TabsContent>
              </div>
            </Tabs>
            {!preview && (
              <p className="mt-2 text-[12px] text-destructive">Fix the problems below to update the preview.</p>
            )}
          </div>
        </div>

        {(check.errors.length > 0 || check.warnings.length > 0) && (
          <div className="max-h-[96px] overflow-y-auto space-y-1.5">
            {check.errors.map((e) => (
              <p key={e} className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12.5px] text-destructive">
                {e}
              </p>
            ))}
            {check.warnings.map((w) => (
              <p key={w} className="flex items-start gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-[12.5px] text-amber-800">
                <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" /> {w}
              </p>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
          <div className="flex gap-2">
            <Button variant="ghost" size="sm" className="gap-1.5" disabled={isDefault} onClick={() => setFields({ ...defaults })}>
              <RotateCcw className="h-3.5 w-3.5" /> Reset to default
            </Button>
            <Popover onOpenChange={(open) => void loadHistory(open)}>
              <PopoverTrigger asChild>
                <Button variant="ghost" size="sm" className="gap-1.5">
                  <History className="h-3.5 w-3.5" /> History
                </Button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-[380px] p-0">
                <div className="max-h-[320px] overflow-y-auto divide-y divide-border">
                  {historyError && <p className="p-3 text-[12.5px] text-destructive">{historyError}</p>}
                  {!history && !historyError && (
                    <p className="flex items-center gap-2 p-3 text-[12.5px] text-muted-foreground">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading…
                    </p>
                  )}
                  {history?.length === 0 && (
                    <p className="p-3 text-[12.5px] text-muted-foreground">Never edited. These are the built-in words.</p>
                  )}
                  {history?.map((v, i) => (
                    <div key={v.id} className="flex items-center gap-3 p-3">
                      <div className="min-w-0 flex-1">
                        <p className="text-[12px] text-muted-foreground">
                          {fmtWhen(v.created_at)}{i === 0 ? ' · current' : ''}
                        </p>
                        <p className="truncate text-[13px] text-foreground">
                          {v.fields ? v.fields.subject : 'Reset to the built-in words'}
                        </p>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setFields({ ...defaults, ...(v.fields ?? {}) })}
                      >
                        Load
                      </Button>
                    </div>
                  ))}
                </div>
              </PopoverContent>
            </Popover>
          </div>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5"
              disabled={testing || check.errors.length > 0}
              onClick={() => void sendTest()}
            >
              {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              Send me a test
            </Button>
            <Button variant="outline" size="sm" onClick={close}>Cancel</Button>
            <Button size="sm" disabled={!dirty || saving || check.errors.length > 0} onClick={() => void save()}>
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />}Save
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default TemplateEditor;
