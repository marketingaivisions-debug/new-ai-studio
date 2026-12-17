/**
 * Pictures a person attaches to a prompt (a screenshot, a sketch, a design to copy). Safe in the browser
 * and on the server: the browser shrinks each picture before sending (shrinkImage), the server checks them
 * again (readPromptImages) before any AI sees them.
 */

export const MAX_PROMPT_IMAGES = 4;
/** After shrinking, per picture (base64 text length, about 3 MB of image) */
export const MAX_IMAGE_BASE64 = 4_000_000;
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const;
export type PromptImageType = (typeof IMAGE_TYPES)[number];

export interface PromptImage {
  mediaType: PromptImageType;
  /** base64, no "data:" prefix */
  data: string;
  name?: string;
}

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** The pictures in a request body, checked; null with a reason when something is wrong */
export function readPromptImages(value: unknown): { images: PromptImage[] } | { error: string } {
  if (value == null) return { images: [] };
  if (!Array.isArray(value)) return { error: 'The attached pictures could not be read.' };
  if (value.length > MAX_PROMPT_IMAGES) return { error: `Attach up to ${MAX_PROMPT_IMAGES} pictures at a time.` };
  const images: PromptImage[] = [];
  for (const v of value) {
    const img = v as Partial<PromptImage> | null;
    if (!img || typeof img.data !== 'string' || typeof img.mediaType !== 'string') return { error: 'The attached pictures could not be read.' };
    if (!(IMAGE_TYPES as readonly string[]).includes(img.mediaType)) return { error: 'Attach PNG, JPG, WebP or GIF pictures.' };
    if (img.data.length > MAX_IMAGE_BASE64) return { error: 'One of the pictures is too large. Try a smaller one.' };
    if (img.data.length < 16 || !BASE64.test(img.data)) return { error: 'The attached pictures could not be read.' };
    const name = typeof img.name === 'string' ? img.name.replace(/[^\w .()-]/g, '').slice(0, 80) : undefined;
    images.push({ mediaType: img.mediaType as PromptImageType, data: img.data, name });
  }
  return { images };
}

export const imageDataUrl = (img: PromptImage) => `data:${img.mediaType};base64,${img.data}`;

export const imageFileExtension = (img: PromptImage) =>
  img.mediaType === 'image/jpeg' ? 'jpg' : img.mediaType.slice('image/'.length);

/** Browser only: reads a picture, shrinks it to at most `maxSide` pixels a side, and returns it ready to send */
export async function shrinkImage(file: File, maxSide = 1568): Promise<PromptImage> {
  if (!(IMAGE_TYPES as readonly string[]).includes(file.type)) throw new Error('Attach PNG, JPG, WebP or GIF pictures.');
  if (file.size > 20_000_000) throw new Error('That picture is too large (over 20 MB).');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('That picture could not be opened.'));
      el.src = url;
    });
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('That picture could not be opened.');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    // Screenshots and drawings stay sharp as PNG; photos get much smaller as JPEG
    let mediaType: PromptImageType = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
    let dataUrl = canvas.toDataURL(mediaType, 0.85);
    if (dataUrl.length > MAX_IMAGE_BASE64) {
      mediaType = 'image/jpeg';
      dataUrl = canvas.toDataURL(mediaType, 0.8);
    }
    const data = dataUrl.slice(dataUrl.indexOf(',') + 1);
    if (data.length > MAX_IMAGE_BASE64) throw new Error('That picture is too large. Try a smaller one.');
    return { mediaType, data, name: file.name.slice(0, 80) };
  } finally {
    URL.revokeObjectURL(url);
  }
}
