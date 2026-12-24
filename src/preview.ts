import type { ThumbExt } from '../shared/api';

export type Preview = { width?: number; height?: number; thumb?: { blob: Blob; ext: ThumbExt } };

const SIDE = 480;
const VIDEO_WAIT_MS = 8000;

/** The size of an image or video and a small square picture of it; empty when the browser cannot show it. */
export async function makePreview(file: File): Promise<Preview> {
  const video = file.type.startsWith('video/');
  if (!video && !file.type.startsWith('image/')) return {};
  const url = URL.createObjectURL(file);
  try {
    if (video) {
      const el = await firstFrame(url);
      try {
        return await draw(el, el.videoWidth, el.videoHeight);
      } finally {
        el.removeAttribute('src');
        el.load();
      }
    }
    const img = new Image();
    img.src = url;
    await img.decode();
    return await draw(img, img.naturalWidth, img.naturalHeight);
  } catch {
    return {};
  } finally {
    URL.revokeObjectURL(url);
  }
}

function firstFrame(url: string): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const el = document.createElement('video');
    el.muted = true;
    el.playsInline = true;
    el.preload = 'auto';
    el.onloadedmetadata = () => (el.currentTime = Math.min(0.5, el.duration / 2 || 0));
    el.onseeked = () => resolve(el);
    el.onerror = () => reject(new Error('cannot play'));
    // Some phones never load a video that was not tapped.
    setTimeout(() => reject(new Error('no frame')), VIDEO_WAIT_MS);
    el.src = url;
  });
}

async function draw(source: CanvasImageSource, width: number, height: number): Promise<Preview> {
  if (!width || !height) return {};
  const crop = Math.min(width, height);
  const side = Math.min(SIDE, crop);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = side;
  const ctx = canvas.getContext('2d')!;
  const paint = () => ctx.drawImage(source, (width - crop) / 2, (height - crop) / 2, crop, crop, 0, 0, side, side);
  const encode = (type: string) => new Promise<Blob | null>((done) => canvas.toBlob(done, type, 0.8));

  paint();
  let blob = await encode('image/webp');
  let ext: ThumbExt = 'webp';
  if (blob?.type !== 'image/webp') {
    // Safari cannot write WebP. JPEG has no transparency, so it goes on white.
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, side, side);
    blob = await encode('image/jpeg');
    ext = 'jpg';
  }
  return { width, height, thumb: blob ? { blob, ext } : undefined };
}
