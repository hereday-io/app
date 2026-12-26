const MAX_SIDE = 1600;

const readAsDataUrl = (file: File): Promise<string> => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result as string);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(file);
});

/**
 * A phone photo as a JPEG data URL no larger than 1600px a side, which is
 * sharper than the marker card ever shows it. Falls back to the original
 * when the browser can't decode or redraw it.
 */
export async function shrinkPhoto(file: File): Promise<string> {
  const original = await readAsDataUrl(file);
  try {
    // An <img> applies the photo's EXIF rotation; createImageBitmap may not.
    const img = new Image();
    img.src = original;
    await img.decode();
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return original;
    // JPEG has no transparency; without this a clear PNG turns black.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const small = canvas.toDataURL('image/jpeg', 0.82);
    return small.length < original.length ? small : original;
  } catch {
    return original;
  }
}
