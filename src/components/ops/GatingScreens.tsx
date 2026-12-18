import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  BarChart3,
  Crown,
  Lock,
  Megaphone,
  Radio,
  Users,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import UpgradeModal, { PAYMENTS_LIVE } from '@/components/UpgradeModal';
import ProWaitlistCapture from '@/components/ProWaitlistCapture';
import { PRO_PRICE } from '@/lib/plans';
import OpsHeader from './OpsHeader';
import { cn } from '@/lib/utils';
import type { OpsEvent } from './shared';

export const LoadErrorState = ({ message, onReload, onBack }: { message: string; onReload: () => void; onBack: () => void }) => (
  <div className="min-h-screen bg-background flex items-center justify-center px-6">
    <div className="max-w-md text-center space-y-3">
      <div className="w-12 h-12 mx-auto rounded-xl bg-destructive/10 text-destructive flex items-center justify-center">
        <BarChart3 className="h-6 w-6" />
      </div>
      <h1 className="text-xl font-display font-bold text-foreground">We couldn't open this event</h1>
      <p className="text-sm text-muted-foreground">{message}</p>
      <div className="flex items-center justify-center gap-2">
        <Button size="sm" onClick={onReload}>
          Reload
        </Button>
        <Button variant="outline" size="sm" onClick={onBack}>
          <ArrowLeft className="h-3.5 w-3.5 mr-1.5" />
          Back to dashboard
        </Button>
      </div>
    </div>
  </div>
);

/**
 * LoadErrorState for a single panel. A blank panel on race day reads as
 * "no reports yet", so a failed load always says so. `inline` is the slim
 * version that sits above rows that did load.
 */
export const PanelLoadError = ({
  title,
  message,
  onRetry,
  inline = false,
  className,
}: {
  title: string;
  message: string;
  onRetry: () => Promise<void>;
  inline?: boolean;
  className?: string;
}) => {
  const [retrying, setRetrying] = useState(false);

  const handleRetry = async () => {
    setRetrying(true);
    try {
      await onRetry();
    } finally {
      setRetrying(false);
    }
  };

  return (
    <div
      role="alert"
      className={cn(inline ? 'flex items-center justify-between gap-3 bg-muted/40' : 'text-center', className)}
    >
      <div className="min-w-0">
        <p className={cn('font-medium text-foreground', inline ? 'text-xs' : 'text-sm')}>{title}</p>
        <p className="text-xs text-muted-foreground mt-1">{message}</p>
      </div>
      <Button
        variant="outline"
        size="sm"
        className={inline ? 'shrink-0' : 'mt-3'}
        onClick={handleRetry}
        disabled={retrying}
      >
        {retrying ? 'Trying…' : 'Try again'}
      </Button>
    </div>
  );
};

export const PublishFirstState = ({ event, onBack }: { event: OpsEvent; onBack: () => void }) => {
  const navigate = useNavigate();
  return (
    <div className="min-h-screen bg-background flex items-center justify-center px-6">
      <div className="max-w-md text-center space-y-4">
        <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-500/10 text-amber-600 flex items-center justify-center">
          <Radio className="h-7 w-7" />
        </div>
        <div className="space-y-1.5">
          <h1 className="text-xl font-display font-bold text-foreground">Publish this event first</h1>
          <p className="text-sm text-muted-foreground max-w-sm mx-auto">
            The Ops Center shows live volunteer activity, subscriber growth, and analytics — all of
            which start once <strong>{event.name}</strong> is published.
          </p>
        </div>
        <div className="flex items-center justify-center gap-2">
          <Button variant="outline" size="sm" onClick={onBack}>
            <ArrowLeft className="h-3.5 w-3.5 mr-1.5" />
            Back
          </Button>
          <Button size="sm" onClick={() => navigate(`/editor?id=${event.id}`)}>
            Open editor
          </Button>
        </div>
      </div>
    </div>
  );
};

export const LockedPreviewState = ({
  event,
  onBack,
  onUpgrade,
  upgradeModalOpen,
  onCloseUpgrade,
}: {
  event: OpsEvent;
  onBack: () => void;
  onUpgrade: () => void;
  upgradeModalOpen: boolean;
  onCloseUpgrade: () => void;
}) => (
  <>
    <div className="min-h-screen bg-background">
      <OpsHeader event={event} onBack={onBack} locked />
      <main className="max-w-[1180px] mx-auto px-6 py-10">
        <div
          className="rounded-2xl border border-border bg-card p-8 max-w-2xl mx-auto text-center space-y-4"
          style={{
            background: 'linear-gradient(180deg, hsl(var(--card)) 0%, hsl(var(--muted) / 0.3) 100%)',
          }}
        >
          <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-500/10 text-amber-600 flex items-center justify-center">
            <Lock className="h-6 w-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-2xl font-display font-bold text-foreground">Open the Ops Center for {event.name}</h1>
            <p className="text-sm text-muted-foreground max-w-md mx-auto leading-relaxed">
              Unlock Pro to follow live volunteer updates, scouted markers, and race-day analytics — all
              in one place.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3 max-w-md mx-auto pt-2">
            <FeatureChip icon={Radio} label="Live marker statuses" />
            <FeatureChip icon={BarChart3} label="Analytics + sponsors" />
            <FeatureChip icon={Users} label="Subscriber tracking" />
            <FeatureChip icon={Megaphone} label="Activity feed" />
          </div>
          {PAYMENTS_LIVE ? (
            <Button onClick={onUpgrade} className="gap-2 mt-2">
              <Crown className="h-4 w-4" />
              Unlock Pro — {PRO_PRICE}
            </Button>
          ) : (
            <div className="max-w-sm mx-auto w-full pt-1">
              <ProWaitlistCapture
                variant="card"
                eventId={event.id}
                trigger="ops_center_lock"
              />
            </div>
          )}
        </div>
      </main>
    </div>
    <UpgradeModal
      open={upgradeModalOpen}
      onClose={onCloseUpgrade}
      trigger="ops"
      eventId={event.id}
    />
  </>
);

const FeatureChip = ({ icon: Icon, label }: { icon: typeof Radio; label: string }) => (
  <div className="flex items-center gap-2 rounded-lg border border-border bg-background/60 px-3 py-2 text-[12.5px] text-foreground">
    <Icon className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
    <span className="truncate">{label}</span>
  </div>
);
