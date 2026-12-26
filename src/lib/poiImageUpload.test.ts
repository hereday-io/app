import { describe, expect, it, vi } from 'vitest';
import { withUploadedImages } from './poiImageUpload';
import type { RoutePoi } from '@/types/mapEditor';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

const poi = (change: Partial<RoutePoi> = {}): RoutePoi =>
  ({ id: 'p1', type: 'water', title: 'Water', description: '', coordinates: [0, 0], ...change });

describe('withUploadedImages', () => {
  const before = poi({ imageDataUrl: 'data:image/jpeg;base64,AAA' });
  const after = poi({ imageUrl: 'https://x/a.jpg', imageDataUrl: undefined });

  it('keeps a rename and a move made while the photo was uploading', () => {
    const now = { ...before, title: 'Mile 2 water', coordinates: [1, 1] as [number, number] };
    expect(withUploadedImages(now, before, after)).toEqual({ ...now, imageUrl: 'https://x/a.jpg', imageDataUrl: undefined });
  });
  it('keeps a newer photo picked during the upload', () => {
    const now = { ...before, imageDataUrl: 'data:image/jpeg;base64,BBB' };
    expect(withUploadedImages(now, before, after)).toBe(now);
  });
  it('leaves a marker added during the upload alone', () => {
    const added = poi({ id: 'p2' });
    expect(withUploadedImages(added, undefined, undefined)).toBe(added);
  });
  it('swaps a sponsor logo without touching the rest of the sponsor', () => {
    const b = poi({ type: 'sponsor', sponsor: { logoDataUrl: 'data:image/png;base64,L', ctaText: 'Old' } });
    const a = poi({ type: 'sponsor', sponsor: { logoUrl: 'https://x/l.png', ctaText: 'Old' } });
    const now = { ...b, sponsor: { ...b.sponsor, ctaText: 'New' } };
    expect(withUploadedImages(now, b, a).sponsor).toEqual({ logoUrl: 'https://x/l.png', logoDataUrl: undefined, ctaText: 'New' });
  });
});
