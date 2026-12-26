import type { TouchEditing } from '@/hooks/editor/useTouchEditing';
import { poiTone } from '@/lib/pois';
import type { RoutePoi } from '@/types/mapEditor';

interface EditorCrosshairProps {
  tool: TouchEditing['tool'];
  aim: TouchEditing['aim'];
  isDrawing: boolean;
  color?: string;
  pois: RoutePoi[];
}

/**
 * The fixed spot in the middle of the map that the bottom button acts on.
 * It shows what's about to land there: a + for a course point, or the
 * marker itself, centered where its pin will be. Hidden when no button
 * would use it.
 */
const EditorCrosshair = ({ tool, aim, isDrawing, color = '#2563eb', pois }: EditorCrosshairProps) => {
  const markerType = tool.kind === 'place' ? tool.type
    : tool.kind === 'move-marker' ? pois.find((p) => p.id === tool.poiId)?.type
      : undefined;
  if (tool.kind === 'aim' && !isDrawing) return null;

  const center = 'pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2';

  if (markerType) {
    const tone = poiTone(markerType);
    return (
      <div className={center} aria-hidden>
        <div className="absolute inset-0 -m-2 rounded-full border-2 border-dashed" style={{ borderColor: tone.dot }} />
        <div
          className="flex h-9 w-9 items-center justify-center rounded-full border-[3px] border-white text-lg shadow-lg"
          style={{ background: tone.dot }}
        >
          {tone.emoji}
        </div>
      </div>
    );
  }

  // Filled once it has hold of something: the line, or the start of a loop.
  const caught = aim.onLine || aim.closesLoop || tool.kind === 'move-point';
  return (
    <div className={center} aria-hidden>
      <div
        className="relative flex h-11 w-11 items-center justify-center rounded-full border-[2.5px] shadow-[0_0_0_2px_rgba(255,255,255,0.9)] transition-colors"
        style={{ borderColor: color, background: caught ? `${color}40` : 'rgba(255,255,255,0.25)' }}
      >
        <span className="absolute h-[2px] w-4 rounded" style={{ background: color }} />
        <span className="absolute h-4 w-[2px] rounded" style={{ background: color }} />
      </div>
    </div>
  );
};

export default EditorCrosshair;
