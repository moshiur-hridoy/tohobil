/**
 * Make a picture smaller in the browser before it is uploaded (docs/ASSUMPTIONS.md 157), so a member
 * on mobile data sends a few hundred KB instead of a 3 to 8 MB phone photo, and a photo over the
 * 10 MB limit is no longer refused. The server still checks, re-encodes and strips every upload the
 * same way; this only saves the trip. Anything that goes wrong sends the original file instead.
 */

/** Same longest side the server keeps (apps/api files/process.ts MAX_SIDE). */
export const SHRINK_MAX_SIDE = 2048;
/** Below this a picture is sent as it is: shrinking would save little. */
export const SHRINK_MIN_BYTES = 300 * 1024;
const QUALITY = 0.85;
const SHRINKABLE = new Set(['image/jpeg', 'image/png', 'image/webp']);

/** The size to draw at: the longest side at most `max`, never enlarged. */
export function fitWithin(width: number, height: number, max = SHRINK_MAX_SIDE): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Whether a file is worth shrinking: a picture the server accepts, and not already small. */
export function shouldShrink(file: Pick<File, 'type' | 'size'>): boolean {
  return SHRINKABLE.has(file.type) && file.size >= SHRINK_MIN_BYTES;
}

/** The new name for a file stored as `type`: "IMG_1234.HEIC.jpg" style doubling avoided. */
export function renamedFor(name: string, type: string): string {
  const ext = type === 'image/webp' ? 'webp' : 'jpg';
  const base = name.replace(/\.(png|jpe?g|webp)$/i, '');
  return `${base || 'image'}.${ext}`;
}

const toBlob = (canvas: HTMLCanvasElement, type: string) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, QUALITY));

/** A smaller copy of `file`, or `file` itself when it is not a picture, already small, or shrinking does not help. */
export async function shrinkImage(file: File): Promise<File> {
  if (!shouldShrink(file) || typeof createImageBitmap !== 'function') return file;
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const size = fitWithin(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    // White under transparent areas, in case the browser can only write JPEG.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size.width, size.height);
    ctx.drawImage(bitmap, 0, 0, size.width, size.height);
    bitmap.close();
    // WebP where the browser can write it (Safari cannot and returns PNG), else JPEG.
    let blob = await toBlob(canvas, 'image/webp');
    if (!blob || blob.type !== 'image/webp') blob = await toBlob(canvas, 'image/jpeg');
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], renamedFor(file.name, blob.type), { type: blob.type, lastModified: file.lastModified });
  } catch {
    return file;
  }
}

/** The same form with every picture in it shrunk; the form itself is left as it was. */
export async function shrinkForm(form: FormData): Promise<FormData> {
  const out = new FormData();
  for (const [key, value] of form.entries()) {
    if (typeof value === 'string') out.append(key, value);
    else {
      const small = await shrinkImage(value);
      out.append(key, small, small.name);
    }
  }
  return out;
}
