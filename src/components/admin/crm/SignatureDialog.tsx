import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/hooks/useAuth';
import { useStaffRole } from '@/hooks/useStaffRole';
import { useStaff } from '@/hooks/crm/useCrm';
import { type SignatureInfo, signatureHtml, signatureText } from '@/lib/emailSignature';

/**
 * Builds a rep's Hereday email signature and copies it, formatted, for
 * pasting into Gmail once. What they type is remembered on this device.
 */

const STORAGE_KEY = 'hereday.signature.v1';

function stored(): Partial<SignatureInfo> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<SignatureInfo>;
  } catch {
    return {};
  }
}

async function copyRich(html: string, text: string, fallbackNode: HTMLElement | null): Promise<boolean> {
  try {
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([text], { type: 'text/plain' }),
        }),
      ]);
      return true;
    }
  } catch {
    // Fall through to selecting the preview.
  }
  if (!fallbackNode) return false;
  const range = document.createRange();
  range.selectNodeContents(fallbackNode);
  const sel = window.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
  // execCommand is deprecated but is the only rich-copy path left in
  // browsers without ClipboardItem.
  const ok = document.execCommand('copy');
  sel?.removeAllRanges();
  return ok;
}

const SignatureDialog = ({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) => {
  const { user } = useAuth();
  const { role } = useStaffRole();
  const { data: staff = [] } = useStaff();
  const me = staff.find((s) => s.user_id === user?.id);
  const [info, setInfo] = useState<SignatureInfo>({ name: '', title: '', email: '', phone: '' });
  const [copied, setCopied] = useState<'ok' | 'failed' | null>(null);
  const previewRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const saved = stored();
    setInfo({
      name: saved.name ?? me?.display_name ?? '',
      title: saved.title ?? (role === 'admin' ? 'Founder' : 'Partnerships'),
      email: saved.email ?? user?.email ?? '',
      phone: saved.phone ?? '',
    });
    setCopied(null);
  }, [open, me?.display_name, role, user?.email]);

  const html = useMemo(() => signatureHtml(info), [info]);
  const set = (k: keyof SignatureInfo, v: string) => {
    setInfo((i) => {
      const next = { ...i, [k]: v };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      return next;
    });
    setCopied(null);
  };

  const copy = async () => {
    setCopied((await copyRich(html, signatureText(info), previewRef.current)) ? 'ok' : 'failed');
  };

  const offDomain = info.email.trim() !== '' && !/@hereday\.io$/i.test(info.email.trim());

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[640px]">
        <DialogHeader>
          <DialogTitle>Your email signature</DialogTitle>
          <DialogDescription className="text-[13px]">
            Outreach emails stay plain text so they read like a note from you. The signature is where Hereday's
            logo shows. Set it up once in Gmail.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="sig-name" className="text-[13px]">Name</Label>
            <Input id="sig-name" value={info.name} onChange={(e) => set('name', e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="sig-title" className="text-[13px]">Title</Label>
            <Input id="sig-title" value={info.title} onChange={(e) => set('title', e.target.value)} placeholder="Partnerships" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="sig-email" className="text-[13px]">Email</Label>
            <Input id="sig-email" value={info.email} onChange={(e) => set('email', e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="sig-phone" className="text-[13px]">Phone (optional)</Label>
            <Input id="sig-phone" value={info.phone ?? ''} onChange={(e) => set('phone', e.target.value)} />
          </div>
        </div>
        {offDomain && (
          <p className="text-[12.5px] text-amber-700">Outreach goes out from your hereday.io address, so use that one here.</p>
        )}

        <div>
          <p className="text-[12px] font-semibold uppercase tracking-wide text-muted-foreground mb-1.5">Preview</p>
          {/* Everything typed is escaped by signatureHtml. */}
          <div
            ref={previewRef}
            className="rounded-lg border border-border bg-white p-4"
            dangerouslySetInnerHTML={{ __html: html }}
          />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={() => void copy()} className="gap-1.5">
            {copied === 'ok' ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            {copied === 'ok' ? 'Copied' : 'Copy signature'}
          </Button>
          {copied === 'failed' && (
            <span className="text-[12.5px] text-destructive">Couldn't copy. Select the preview and copy it by hand.</span>
          )}
        </div>

        <ol className="list-decimal space-y-1 pl-5 text-[13px] text-muted-foreground">
          <li>In Gmail, open Settings (the gear), then <strong>See all settings</strong>.</li>
          <li>On the General tab, under <strong>Signature</strong>, click <strong>Create new</strong> and paste.</li>
          <li>Set it as the default for new emails and replies, then <strong>Save changes</strong> at the bottom.</li>
          <li>Drafts pushed into Gmail from the CRM don't get it automatically: click the pen icon in the draft to insert it.</li>
        </ol>
      </DialogContent>
    </Dialog>
  );
};

export default SignatureDialog;
