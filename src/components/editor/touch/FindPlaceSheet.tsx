import { useEffect, useRef, useState } from 'react';
import { LocateFixed, Loader2, MapPin, Search } from 'lucide-react';
import { Input } from '@/components/ui/input';
import TouchSheet from './TouchSheet';

interface Place { id: string; name: string; detail: string; center: [number, number] }

interface FindPlaceSheetProps {
  open: boolean;
  onClose: () => void;
  token: string;
  /** Prefer results near what's on screen: "Main St" means the one here. */
  near: () => [number, number] | null;
  onPick: (center: [number, number]) => void;
  onUseMyLocation: () => void;
}

/** Search for where the race starts, or jump to where you're standing. */
const FindPlaceSheet = ({ open, onClose, token, near, onPick, onUseMyLocation }: FindPlaceSheetProps) => {
  const [query, setQuery] = useState('');
  const [places, setPlaces] = useState<Place[]>([]);
  const [state, setState] = useState<'idle' | 'loading' | 'done' | 'failed'>('idle');
  const nearRef = useRef(near);
  nearRef.current = near;

  useEffect(() => {
    const text = query.trim();
    if (!open || text.length < 2) { setPlaces([]); setState('idle'); return; }
    let stale = false;
    setState('loading');
    const timer = setTimeout(async () => {
      try {
        const at = nearRef.current();
        const res = await fetch(
          `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(text)}.json`
          + `?access_token=${token}&limit=6${at ? `&proximity=${at[0]},${at[1]}` : ''}`,
        );
        if (!res.ok) throw new Error(`geocoding ${res.status}`);
        const data: { features?: { id: string; text: string; place_name: string; center: [number, number] }[] } = await res.json();
        if (stale) return;
        setPlaces((data.features ?? []).map((f) => ({
          id: f.id,
          name: f.place_name.split(', ')[0],
          detail: f.place_name.split(', ').slice(1).join(', '),
          center: f.center,
        })));
        setState('done');
      } catch {
        if (!stale) { setPlaces([]); setState('failed'); }
      }
    }, 300);
    return () => { stale = true; clearTimeout(timer); };
  }, [query, open, token]);

  return (
    <TouchSheet open={open} onClose={onClose} title="Find a place">
      <div className="relative">
        <Search className="absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
        <Input
          autoFocus
          type="search"
          enterKeyHint="search"
          aria-label="Park, school or address"
          placeholder="Park, school or address"
          className="h-12 pl-11 text-base md:text-base"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <button
        type="button"
        onClick={onUseMyLocation}
        className="mt-3 flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-left text-[15px] font-medium text-primary active:bg-secondary"
      >
        <LocateFixed className="h-5 w-5 shrink-0" />
        I'm there now, use my location
      </button>
      <div className="mt-1 divide-y divide-border border-t border-border" aria-live="polite">
        {places.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => onPick(p.center)}
            className="flex min-h-14 w-full items-center gap-3 px-3 py-2.5 text-left active:bg-secondary"
          >
            <MapPin className="h-5 w-5 shrink-0 text-muted-foreground" />
            <span className="min-w-0">
              <span className="block truncate text-[15px] font-medium text-foreground">{p.name}</span>
              {p.detail && <span className="block truncate text-sm text-muted-foreground">{p.detail}</span>}
            </span>
          </button>
        ))}
        {state === 'loading' && places.length === 0 && (
          <p className="flex items-center gap-2 px-3 py-4 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Searching…</p>
        )}
        {state === 'done' && places.length === 0 && (
          <p className="px-3 py-4 text-sm text-muted-foreground">Nothing found. Try the street address or the town.</p>
        )}
        {state === 'failed' && (
          <p className="px-3 py-4 text-sm text-muted-foreground">Search isn't working right now. Check your connection, or close this and move the map there.</p>
        )}
      </div>
    </TouchSheet>
  );
};

export default FindPlaceSheet;
