import { supabase } from '@/integrations/supabase/client';
import type { RoutePoi } from '@/types/mapEditor';

/**
 * Converts a base64 data URL into a Blob for upload.
 */
function dataUrlToBlob(dataUrl: string): Blob {
  const [header, b64] = dataUrl.split(',');
  const mimeMatch = /data:([^;]+);base64/.exec(header);
  const mime = mimeMatch?.[1] ?? 'image/jpeg';
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

/**
 * Uploads a POI image (base64 data URL) to the poi-images storage bucket
 * and returns the public URL. Path layout mirrors event-logos:
 *   {userId}/{eventId}/{poiId}-{timestamp}.{ext}
 *
 * RLS on the bucket requires the first path segment to equal auth.uid(),
 * so callers must pass the authenticated user's id.
 */
export async function uploadPoiImage(
  dataUrl: string,
  userId: string,
  eventId: string,
  poiId: string,
): Promise<string> {
  const blob = dataUrlToBlob(dataUrl);
  const ext = blob.type.split('/')[1]?.split('+')[0] || 'jpg';
  const path = `${userId}/${eventId}/${poiId}-${Date.now()}.${ext}`;

  const { error } = await supabase.storage
    .from('poi-images')
    .upload(path, blob, {
      cacheControl: '3600',
      upsert: true,
      contentType: blob.type,
    });

  if (error) throw error;

  const { data } = supabase.storage.from('poi-images').getPublicUrl(path);
  return data.publicUrl;
}

/**
 * True if the string looks like a base64 data URL (as opposed to an
 * already-uploaded https URL).
 */
export function isDataUrl(value: string | undefined): boolean {
  return !!value && value.startsWith('data:');
}

/**
 * Uploads every image still held as a base64 data URL: the marker photo and
 * the sponsor logo. An image that fails to upload is dropped rather than
 * saved as base64.
 */
export async function uploadPendingImages(
  input: RoutePoi[],
  userId: string,
  eventId: string,
): Promise<{ pois: RoutePoi[]; changed: boolean; failed: number }> {
  const out: RoutePoi[] = [];
  let mutated = false;
  let failed = 0;
  for (const poi of input) {
    let next = poi;
    if (isDataUrl(next.imageDataUrl)) {
      try {
        const url = await uploadPoiImage(next.imageDataUrl!, userId, eventId, next.id);
        next = { ...next, imageUrl: url, imageDataUrl: undefined };
        mutated = true;
      } catch (err) {
        // If upload fails, drop the base64 rather than persist it. The
        // user keeps the in-memory preview until the next edit.
        console.error('POI image upload failed', err);
        failed++;
        next = { ...next, imageDataUrl: undefined };
        mutated = true;
      }
    }
    if (isDataUrl(next.sponsor?.logoDataUrl)) {
      try {
        const url = await uploadPoiImage(
          next.sponsor!.logoDataUrl!,
          userId,
          eventId,
          `${next.id}-sponsor`,
        );
        next = { ...next, sponsor: { ...next.sponsor!, logoUrl: url, logoDataUrl: undefined } };
        mutated = true;
      } catch (err) {
        console.error('Sponsor logo upload failed', err);
        failed++;
        next = { ...next, sponsor: { ...next.sponsor!, logoDataUrl: undefined } };
        mutated = true;
      }
    }
    out.push(next);
  }
  return { pois: out, changed: mutated, failed };
}

/**
 * Puts uploaded images on the marker as it is now, given what was sent
 * (`before`) and what came back (`after`). Other edits made during the
 * upload stay, and so does an image picked after it started.
 */
export function withUploadedImages(now: RoutePoi, before?: RoutePoi, after?: RoutePoi): RoutePoi {
  if (!before || !after) return now;
  let next = now;
  if (isDataUrl(now.imageDataUrl) && now.imageDataUrl === before.imageDataUrl) {
    next = { ...next, imageUrl: after.imageUrl, imageDataUrl: after.imageDataUrl };
  }
  const logo = now.sponsor?.logoDataUrl;
  if (isDataUrl(logo) && logo === before.sponsor?.logoDataUrl) {
    next = {
      ...next,
      sponsor: { ...next.sponsor!, logoUrl: after.sponsor?.logoUrl, logoDataUrl: after.sponsor?.logoDataUrl },
    };
  }
  return next;
}
