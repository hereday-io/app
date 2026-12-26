import { useState, type ReactNode } from 'react';
import { ChevronRight, Compass, Crown, EyeOff, LayoutDashboard, Radio } from 'lucide-react';
import TouchDateField from '@/components/TouchDateField';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import BrandingPanel from '@/components/editor/BrandingPanel';
import { BASEMAP_OPTIONS } from '@/lib/geo';
import { BASEMAP_THUMBS } from '@/lib/basemapThumbs';
import { PRO_PRICE } from '@/lib/plans';
import TouchButton from './TouchButton';
import TouchSheet from './TouchSheet';

interface MoreSheetProps {
  open: boolean;
  onClose: () => void;
  eventId: string;
  userId: string;
  eventName: string;
  setEventName: (v: string) => void;
  eventDate: string;
  setEventDate: (v: string) => void;
  city: string;
  setCity: (v: string) => void;
  selectedBasemap: string;
  setSelectedBasemap: (id: string) => void;
  logoUrl: string | null;
  brandingStyle: 'none' | 'corner' | 'banner' | 'both';
  setLogoUrl: (url: string | null) => void;
  setBrandingStyle: (style: 'none' | 'corner' | 'banner' | 'both') => void;
  isPaid: boolean;
  onUnlockPro: () => void;
  scoutedCount: number;
  onOpenOpsCenter: () => void;
  onScoutLink: () => void;
  onVolunteerLink: () => void;
  isPublished: boolean;
  isPublishing: boolean;
  onUnpublish: () => void;
}

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="mb-8">
    <h2 className="mb-3 text-sm font-semibold text-muted-foreground">{title}</h2>
    {children}
  </section>
);

const Row = ({ icon, label, note, onClick }: { icon: ReactNode; label: string; note: string; onClick: () => void }) => (
  <button
    type="button"
    onClick={onClick}
    className="flex min-h-16 w-full items-center gap-3 px-3 py-2.5 text-left first:rounded-t-xl last:rounded-b-xl active:bg-secondary"
  >
    <span className="shrink-0 text-primary">{icon}</span>
    <span className="min-w-0 flex-1">
      <span className="block text-[15px] font-medium text-foreground">{label}</span>
      <span className="block text-sm text-muted-foreground">{note}</span>
    </span>
    <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
  </button>
);

/** Everything about the event that isn't drawing on the map. */
const MoreSheet = (p: MoreSheetProps) => {
  const [confirmUnpublish, setConfirmUnpublish] = useState(false);
  const close = () => { setConfirmUnpublish(false); p.onClose(); };

  return (
    <TouchSheet open={p.open} onClose={close} title="Event settings">
      <Section title="Details">
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="touch-event-name">Event name</Label>
            <Input id="touch-event-name" className="h-12 text-base md:text-base" value={p.eventName} onChange={(e) => p.setEventName(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="touch-event-date">Race day</Label>
            <TouchDateField id="touch-event-date" type="date" value={p.eventDate} onChange={p.setEventDate} placeholder="Pick a date" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="touch-event-city">City</Label>
            <Input id="touch-event-city" className="h-12 text-base md:text-base" value={p.city} onChange={(e) => p.setCity(e.target.value)} />
          </div>
        </div>
      </Section>

      <Section title="Map style">
        <div className="grid grid-cols-4 gap-2">
          {BASEMAP_OPTIONS.map((opt) => {
            const on = p.selectedBasemap === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={on}
                onClick={() => p.setSelectedBasemap(opt.id)}
                className={`overflow-hidden rounded-lg border-2 ${on ? 'border-primary' : 'border-border'}`}
              >
                <img src={BASEMAP_THUMBS[opt.id]} alt="" className="h-14 w-full object-cover" />
                <span className={`block py-1.5 text-center text-xs ${on ? 'font-semibold text-primary' : 'text-foreground'}`}>{opt.label}</span>
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-sm text-muted-foreground">Changes the map while you edit. Satellite helps on trails and in parks.</p>
      </Section>

      <Section title="Logo">
        <div className="-mx-3 [&_button:not(.absolute)]:min-h-11">
          <BrandingPanel
            logoUrl={p.logoUrl}
            brandingStyle={p.brandingStyle}
            onLogoChange={p.setLogoUrl}
            onStyleChange={p.setBrandingStyle}
            isPaid={p.isPaid}
            onUnlockPro={p.onUnlockPro}
            eventId={p.eventId}
            userId={p.userId}
          />
        </div>
      </Section>

      <Section title="Race day">
        <div className="divide-y divide-border rounded-xl border border-border bg-card">
          <Row icon={<Radio className="h-5 w-5" />} label="Volunteer link" note="Volunteers mark stations open, low or closed" onClick={p.onVolunteerLink} />
          <Row icon={<Compass className="h-5 w-5" />} label="Scout link" note="Others suggest markers from the course" onClick={p.onScoutLink} />
          <Row
            icon={<LayoutDashboard className="h-5 w-5" />}
            label="Ops Center"
            note={p.scoutedCount > 0 ? `${p.scoutedCount} suggested marker${p.scoutedCount === 1 ? '' : 's'} to review` : 'Live updates on race day'}
            onClick={p.onOpenOpsCenter}
          />
        </div>
      </Section>

      {!p.isPaid && (
        <TouchButton variant="outline" className="mb-3 h-12 w-full gap-2 text-base" onClick={p.onUnlockPro}>
          <Crown className="h-4 w-4 text-amber-500" />
          Unlock Pro for this event, {PRO_PRICE}
        </TouchButton>
      )}

      {p.isPublished && (confirmUnpublish ? (
        <div className="rounded-xl border border-destructive/30 p-4">
          <p className="text-[15px] font-medium text-foreground">Take the map offline?</p>
          <p className="mt-1 text-sm text-muted-foreground">The link and QR code stop working until you publish again.</p>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <TouchButton variant="outline" className="h-12" onClick={() => setConfirmUnpublish(false)}>Keep it live</TouchButton>
            <TouchButton variant="destructive" className="h-12" disabled={p.isPublishing} onClick={() => { close(); p.onUnpublish(); }}>Unpublish</TouchButton>
          </div>
        </div>
      ) : (
        <TouchButton variant="ghost" className="h-12 w-full gap-2 text-base text-destructive" onClick={() => setConfirmUnpublish(true)}>
          <EyeOff className="h-4 w-4" />
          Unpublish
        </TouchButton>
      ))}
    </TouchSheet>
  );
};

export default MoreSheet;
