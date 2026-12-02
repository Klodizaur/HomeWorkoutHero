/**
 * Turn any photo into a small square JPEG for a profile picture: centre-cropped,
 * 256×256, around 20–40 KB — whatever size the original was. Done in the
 * browser, so a 12 MB phone photo never has to be uploaded at all.
 */
const SIZE = 256;
const QUALITY = 0.85;
/** Anything bigger than this is almost certainly not a photo anyone meant to pick. */
const MAX_INPUT_BYTES = 30 * 1024 * 1024;

export class PictureError extends Error {
  constructor(public code: 'not_an_image' | 'too_large') { super(code); }
}

export async function squarePicture(file: File): Promise<Blob> {
  if (!file.type.startsWith('image/')) throw new PictureError('not_an_image');
  if (file.size > MAX_INPUT_BYTES) throw new PictureError('too_large');

  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new PictureError('not_an_image'));
      el.src = url;
    });
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    if (!side) throw new PictureError('not_an_image');
    const canvas = document.createElement('canvas');
    canvas.width = SIZE;
    canvas.height = SIZE;
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(
      img,
      (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side,
      0, 0, SIZE, SIZE
    );
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', QUALITY));
    if (!blob) throw new PictureError('not_an_image');
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** A plan cover's longest side: sharp on a big screen, and small enough to travel in a plan file. */
const COVER_MAX_SIDE = 1920;
const COVER_QUALITY = 0.86;

/**
 * Shrink a photo for a plan cover: at most 1920px on its longest side, as a
 * JPEG, so a 12 MB phone photo becomes a few hundred KB. A cover travels inside
 * an exported plan file, which is why it's worth keeping small. A GIF is kept
 * as it is (redrawing would stop it moving); anything already small enough is
 * only re-encoded, never enlarged.
 */
export async function coverPicture(file: File): Promise<File> {
  if (!file.type.startsWith('image/')) throw new PictureError('not_an_image');
  if (file.size > MAX_INPUT_BYTES) throw new PictureError('too_large');
  if (file.type === 'image/gif') return file;

  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new PictureError('not_an_image'));
      el.src = url;
    });
    const { naturalWidth: w, naturalHeight: h } = img;
    if (!w || !h) throw new PictureError('not_an_image');
    const scale = Math.min(1, COVER_MAX_SIDE / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    const ctx = canvas.getContext('2d')!;
    // A see-through PNG would turn black as a JPEG; give it a white ground.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', COVER_QUALITY));
    if (!blob) throw new PictureError('not_an_image');
    const name = (file.name.replace(/\.[^.]+$/, '') || 'cover') + '.jpg';
    return new File([blob], name, { type: 'image/jpeg' });
  } finally {
    URL.revokeObjectURL(url);
  }
}
