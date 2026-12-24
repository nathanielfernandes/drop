const KEY = 'keep-location';
export const keepsLocation = () => localStorage.getItem(KEY) === '1';
export const setKeepsLocation = (keep: boolean) =>
  keep ? localStorage.setItem(KEY, '1') : localStorage.removeItem(KEY);
