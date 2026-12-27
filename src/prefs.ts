/** A choice kept on this device, off until it is made. */
const choice = (key: string) => ({
  get: () => localStorage.getItem(key) === '1',
  set: (on: boolean) => (on ? localStorage.setItem(key, '1') : localStorage.removeItem(key))
});

export const keepsLocation = choice('keep-location');
export const keepsMov = choice('keep-mov');

export const QUALITIES = {
  best: 'looks the same, up to 1.5× the size',
  smaller: '1080p, 40 to 60 MB a minute',
  smallest: '720p at 30 fps, about 15 MB a minute'
};
export type Quality = keyof typeof QUALITIES;
export const mp4Quality = {
  get(): Quality {
    const kept = localStorage.getItem('mp4-quality');
    return kept && kept in QUALITIES ? (kept as Quality) : 'best';
  },
  set: (quality: Quality) => localStorage.setItem('mp4-quality', quality)
};
