/** A choice kept on this device, off until it is made. */
const choice = (key: string) => ({
  get: () => localStorage.getItem(key) === '1',
  set: (on: boolean) => (on ? localStorage.setItem(key, '1') : localStorage.removeItem(key))
});

export const keepsLocation = choice('keep-location');
export const keepsMov = choice('keep-mov');
