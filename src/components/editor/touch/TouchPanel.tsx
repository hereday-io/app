import type { ReactNode } from 'react';
import { Check, Globe, Loader2, MapPin, Pencil, Plus, Search, Share2, Trash2, Undo2 } from 'lucide-react';
import type { TouchEditing, TouchTab } from '@/hooks/editor/useTouchEditing';
import { totalDistanceMiles } from '@/lib/geo';
import { FREE_LIMITS } from '@/lib/plans';
import { poiTone } from '@/lib/pois';
import { TOUCH_POI_TYPES } from '@/lib/touchEditor';
import type { EventRoute } from '@/types/mapEditor';
import TouchButton from './TouchButton';

interface TouchPanelProps {
  touch: TouchEditing;
  onTab: (tab: TouchTab) => void;
  route: EventRoute | undefined;
  markerCount: number;
  isPaid: boolean;
  isSnapping: boolean;
  snapToRoads: boolean;
  onSnapToRoads: (v: boolean) => void;
  /** The map still shows half the country: find the town first. */
  zoomedOut: boolean;
  onFindPlace: () => void;
  onImport: () => void;
  onFinish: () => void;
  onKeepDrawing: () => void;
  isPublished: boolean;
  onPublish: () => void;
  onShare: () => void;
}

const Hint = ({ title, children }: { title: ReactNode; children?: ReactNode }) => (
  <div className="min-w-0 flex-1" aria-live="polite">
    <p className="truncate text-[15px] font-semibold leading-tight text-foreground">{title}</p>
    {children && <p className="mt-0.5 text-[13px] leading-snug text-muted-foreground">{children}</p>}
  </div>
);

/**
 * The bottom of the phone editor: one line on what to do, and the buttons
 * that do it, always in the same place under a thumb. What it shows follows
 * from the tool in hand (see useTouchEditing).
 */
const TouchPanel = (p: TouchPanelProps) => {
  const { touch, route } = p;
  const { tool, aim } = touch;
  const points = route?.waypoints.length ?? 0;
  const miles = totalDistanceMiles(route?.routeCoords ?? []);

  const roads = (
    <button
      type="button"
      role="switch"
      aria-checked={p.snapToRoads}
      onClick={() => p.onSnapToRoads(!p.snapToRoads)}
      className="flex h-11 shrink-0 items-center gap-2 pl-2 text-[13px] font-medium text-foreground"
    >
      Follow roads
      <span className={`flex h-6 w-10 items-center rounded-full p-0.5 transition-colors ${p.snapToRoads ? 'bg-primary' : 'bg-muted-foreground/40'}`}>
        <span className={`h-5 w-5 rounded-full bg-white shadow transition-transform ${p.snapToRoads ? 'translate-x-4' : ''}`} />
      </span>
    </button>
  );
  const undo = (enabled: boolean) => (
    <TouchButton variant="outline" className="w-12 shrink-0 px-0" aria-label="Undo" disabled={!enabled || p.isSnapping} onClick={() => void touch.undo()}>
      <Undo2 className="!size-5" />
    </TouchButton>
  );

  // ── Something is in hand: that's all the panel is about ────────────────
  if (tool.kind === 'place') {
    const tone = poiTone(tool.type);
    return (
      <Shell>
        <Hint title={tool.placed === 0 ? `Where's the ${tone.label.toLowerCase()}?` : `${tool.placed} added. Any more?`}>
          Move the map until the pin is in the right spot.
        </Hint>
        <Buttons>
          <TouchButton variant="outline" onClick={touch.cancel}>{tool.placed === 0 ? 'Cancel' : 'Done'}</TouchButton>
          <TouchButton className="flex-1" onClick={touch.placeMarker}>
            <MapPin />
            {tool.placed === 0 ? 'Place it here' : 'Place another'}
          </TouchButton>
        </Buttons>
      </Shell>
    );
  }
  if (tool.kind === 'move-marker') {
    return (
      <Shell>
        <Hint title="Move the marker">Move the map until the pin is in the right spot.</Hint>
        <Buttons>
          <TouchButton variant="outline" onClick={touch.cancel}>Cancel</TouchButton>
          <TouchButton className="flex-1" disabled={!aim.moved} onClick={touch.dropMarker}><MapPin />Put it here</TouchButton>
        </Buttons>
      </Shell>
    );
  }
  if (tool.kind === 'move-point') {
    const end = tool.index === 0 ? 'start' : tool.index === points - 1 ? 'finish' : null;
    return (
      <Shell>
        <Hint title={touch.holdsLoopEnd ? 'Move the start and finish' : end ? `Move the ${end}` : 'Move this point'}>Move the map to where it should go.</Hint>
        <Buttons>
          <TouchButton variant="outline" onClick={touch.cancel}>Cancel</TouchButton>
          {tool.then === 'adjust' && points > 2 && (
            <TouchButton variant="outline" className="w-12 shrink-0 px-0 text-destructive hover:text-destructive" aria-label="Remove this point" disabled={p.isSnapping} onClick={() => void touch.removePoint()}>
              <Trash2 className="!size-5" />
            </TouchButton>
          )}
          <TouchButton className="flex-1" disabled={!aim.moved || p.isSnapping} onClick={() => void touch.dropPoint()}><MapPin />Put it here</TouchButton>
        </Buttons>
      </Shell>
    );
  }
  if (tool.kind === 'adjust') {
    return (
      <Shell>
        <div className="flex items-start gap-2">
          <Hint title={`Edit the course, ${miles.toFixed(2)} mi`}>
            Tap a point to move or remove it. To add one, put the + on the line.
          </Hint>
          {roads}
        </div>
        <Buttons>
          {undo(touch.undoDepth > 0)}
          <TouchButton variant="outline" className="flex-1" disabled={!aim.onLine || p.isSnapping} onClick={() => void touch.insertPoint()}>
            {p.isSnapping ? <Loader2 className="animate-spin" /> : <Plus />}
            Add a point
          </TouchButton>
          <TouchButton onClick={touch.cancel}>Done</TouchButton>
        </Buttons>
        <button type="button" onClick={() => { touch.cancel(); p.onKeepDrawing(); }} className="mt-1 h-10 w-full text-[13px] font-medium text-primary">
          Or keep drawing from the finish
        </button>
      </Shell>
    );
  }

  const tabs = (
    <div role="tablist" className="mb-3 grid grid-cols-2 rounded-lg bg-secondary p-1">
      {(['course', 'markers'] as const).map((t) => (
        <button
          key={t}
          type="button"
          role="tab"
          aria-selected={touch.tab === t}
          onClick={() => p.onTab(t)}
          className={`h-9 rounded-md text-sm font-semibold transition-colors ${touch.tab === t ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground'}`}
        >
          {t === 'course' ? 'Course' : `Markers${p.markerCount > 0 ? ` (${p.markerCount})` : ''}`}
        </button>
      ))}
    </div>
  );

  // ── Markers ─────────────────────────────────────────────────────────────
  if (touch.tab === 'markers') {
    const nearLimit = !p.isPaid && p.markerCount >= FREE_LIMITS.markers - 10;
    return (
      <Shell>
        {tabs}
        <div className="grid grid-cols-5 gap-1">
          {TOUCH_POI_TYPES.map((type) => {
            const tone = poiTone(type);
            return (
              <button
                key={type}
                type="button"
                onClick={() => touch.startPlacing(type)}
                className="flex h-[66px] flex-col items-center justify-start gap-1 rounded-lg pt-1.5 active:bg-secondary"
              >
                <span className="flex h-8 w-8 items-center justify-center rounded-full text-base" style={{ background: `${tone.dot}26` }}>{tone.emoji}</span>
                <span className="px-0.5 text-center text-[11px] font-medium leading-[1.1] text-foreground">{SHORT_LABEL[type] ?? tone.label}</span>
              </button>
            );
          })}
        </div>
        <p className="mt-1 text-center text-[13px] text-muted-foreground">
          {nearLimit
            ? `${p.markerCount} of ${FREE_LIMITS.markers} free markers used`
            : p.markerCount > 0 ? 'Tap a marker on the map to name, move or remove it.' : 'Pick what to add to the map.'}
        </p>
      </Shell>
    );
  }

  // ── Course ──────────────────────────────────────────────────────────────
  if (touch.isFinished) {
    return (
      <Shell>
        {tabs}
        <Hint title={<><Check className="mr-1 inline h-4 w-4 text-emerald-600" />{route?.name || 'Course'}, {miles.toFixed(2)} mi</>}>
          {p.markerCount === 0
            ? 'Next, add water stops, parking and restrooms.'
            : p.isPublished ? 'Your map is live. Changes save as you go.' : 'Ready to publish. You can still change it later.'}
        </Hint>
        <Buttons>
          <TouchButton variant="outline" className="flex-1" onClick={touch.startAdjusting}><Pencil />Edit course</TouchButton>
          {p.markerCount === 0
            ? <TouchButton className="flex-1" onClick={() => p.onTab('markers')}><Plus />Add markers</TouchButton>
            : p.isPublished
              ? <TouchButton className="flex-1" onClick={p.onShare}><Share2 />Share</TouchButton>
              : <TouchButton className="flex-1" onClick={p.onPublish}><Globe />Publish</TouchButton>}
        </Buttons>
      </Shell>
    );
  }

  if (points === 0) {
    return (
      <Shell>
        {tabs}
        <Hint title="Where does the race start?">
          {p.zoomedOut ? 'Find the park, school or street first.' : 'Move the map until the + is on the start line.'}
        </Hint>
        <Buttons>
          <TouchButton variant={p.zoomedOut ? undefined : 'outline'} className="flex-1" onClick={p.onFindPlace}><Search />Find it</TouchButton>
          {!p.zoomedOut && <TouchButton className="flex-1" onClick={() => void touch.addPoint()}>Start here</TouchButton>}
        </Buttons>
        <button type="button" onClick={p.onImport} className="mt-1 h-10 w-full text-[13px] font-medium text-primary">
          Have a GPX file of the course? Import it
        </button>
      </Shell>
    );
  }

  return (
    <Shell>
      {tabs}
      <div className="flex items-start gap-2">
        <Hint title={points === 1 ? 'Start is set' : `${miles.toFixed(2)} mi`}>
          {aim.closesLoop ? "You're back at the start."
            : points === 1 ? 'Move the map to the first turn.' : 'Add a point at each turn, then tap Finish.'}
        </Hint>
        {roads}
      </div>
      <Buttons>
        {undo(true)}
        <TouchButton className="flex-1" disabled={p.isSnapping} onClick={() => void touch.addPoint()}>
          {p.isSnapping ? <Loader2 className="animate-spin" /> : <Plus />}
          {aim.closesLoop ? 'Close the loop' : 'Add point'}
        </TouchButton>
        <TouchButton variant="outline" disabled={points < 2 || p.isSnapping} onClick={p.onFinish}>Finish</TouchButton>
      </Buttons>
    </Shell>
  );
};

/** Names that fit under an icon a fifth of a phone wide. */
const SHORT_LABEL: Partial<Record<string, string>> = {
  water: 'Water', 'aid-station': 'Aid', custom: 'Other', registration: 'Check-in',
};

const Shell = ({ children }: { children: ReactNode }) => <div className="mx-auto w-full max-w-xl px-4 pb-3 pt-3">{children}</div>;
const Buttons = ({ children }: { children: ReactNode }) => <div className="mt-3 flex gap-2">{children}</div>;

export default TouchPanel;
