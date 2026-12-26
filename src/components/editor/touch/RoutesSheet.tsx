import { useRef, type Dispatch, type SetStateAction } from 'react';
import { Check, Crown, Eye, EyeOff, Plus, Trash2, Upload } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { totalDistanceMiles } from '@/lib/geo';
import { FREE_LIMITS } from '@/lib/plans';
import type { EventRoute } from '@/types/mapEditor';
import TouchButton from './TouchButton';
import TouchSheet from './TouchSheet';

interface RoutesSheetProps {
  open: boolean;
  onClose: () => void;
  routes: EventRoute[];
  activeRouteId: string;
  isPaid: boolean;
  setRoutes: Dispatch<SetStateAction<EventRoute[]>>;
  onSelect: (id: string) => void;
  onAdd: () => void;
  onImport: (files: FileList) => void;
  onDelete: (id: string) => void;
}

/** Every distance on the event: pick one to work on, rename, recolor, hide,
 *  delete, add, or bring one in from a GPX file. */
const RoutesSheet = ({
  open, onClose, routes, activeRouteId, isPaid, setRoutes, onSelect, onAdd, onImport, onDelete,
}: RoutesSheetProps) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const full = !isPaid && routes.length >= FREE_LIMITS.routes;
  const patch = (id: string, change: Partial<EventRoute>) =>
    setRoutes((prev) => prev.map((r) => (r.id === id ? { ...r, ...change } : r)));

  return (
    <TouchSheet open={open} onClose={onClose} title="Routes" description="One route per distance, like a 5K and a 10K.">
      <ul className="space-y-3">
        {routes.map((route) => {
          const active = route.id === activeRouteId;
          const name = route.name || 'Route';
          return (
            <li key={route.id} className={`rounded-xl border bg-card p-3 ${active ? 'border-primary ring-1 ring-primary/30' : 'border-border'}`}>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={route.color}
                  onChange={(e) => patch(route.id, { color: e.target.value })}
                  aria-label={`Color of ${name}`}
                  className="h-11 w-11 shrink-0 cursor-pointer rounded-lg border-0 bg-transparent p-0"
                />
                <Input
                  value={route.name}
                  onChange={(e) => patch(route.id, { name: e.target.value })}
                  aria-label={`Name of ${name}`}
                  className="h-11 text-base font-medium md:text-base"
                />
              </div>
              <div className="mt-2 flex items-center gap-1">
                <span className="flex-1 pl-1 text-sm text-muted-foreground">
                  {route.routeCoords.length > 1 ? `${totalDistanceMiles(route.routeCoords).toFixed(2)} mi` : 'Not drawn yet'}
                </span>
                <button
                  type="button"
                  onClick={() => patch(route.id, { visible: !route.visible })}
                  aria-label={route.visible ? `Hide ${name}` : `Show ${name}`}
                  className="flex h-11 w-11 items-center justify-center rounded-lg text-muted-foreground active:bg-secondary"
                >
                  {route.visible ? <Eye className="h-5 w-5" /> : <EyeOff className="h-5 w-5" />}
                </button>
                {(routes.length > 1 || route.waypoints.length > 0) && (
                  <button
                    type="button"
                    onClick={() => onDelete(route.id)}
                    aria-label={`Delete ${name}`}
                    className="flex h-11 w-11 items-center justify-center rounded-lg text-muted-foreground active:bg-secondary"
                  >
                    <Trash2 className="h-5 w-5" />
                  </button>
                )}
                {active ? (
                  <span className="inline-flex h-11 items-center gap-1.5 px-3 text-sm font-semibold text-primary"><Check className="h-4 w-4" /> Editing</span>
                ) : (
                  <TouchButton variant="outline" className="h-11" onClick={() => onSelect(route.id)}>Edit</TouchButton>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      <div className="mt-5 grid grid-cols-2 gap-3">
        <TouchButton variant="outline" className="h-12 gap-2" onClick={onAdd}>
          {full ? <Crown className="h-4 w-4 text-amber-500" /> : <Plus className="h-4 w-4" />}
          Add a route
        </TouchButton>
        <TouchButton variant="outline" className="h-12 gap-2" onClick={() => fileRef.current?.click()}>
          <Upload className="h-4 w-4" />
          Import GPX
        </TouchButton>
        {/* No `accept`: phones don't know the .gpx type and gray the file
            out. The importer says so if the file isn't a course. */}
        <input
          ref={fileRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) onImport(e.target.files);
            e.target.value = '';
          }}
        />
      </div>
      <p className="mt-3 text-sm text-muted-foreground">
        A GPX file is a course saved from Strava, Garmin or MapMyRun.
        {!isPaid && ` Free events have up to ${FREE_LIMITS.routes} routes.`}
      </p>
    </TouchSheet>
  );
};

export default RoutesSheet;
