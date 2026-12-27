import { useCallback, useEffect, useRef, useState } from 'react';
import type { FileItem, FilePage } from '../shared/api';
import { api } from './api';

/**
 * The files behind an address, loaded page by page as `end` nears the screen. When `place` changes the old files go
 * at once; when only the address does, as in a search, they stay until the new ones are here.
 */
export function useListing(place: string, address: string, onError: (message: string) => void) {
  const [files, setFiles] = useState<FileItem[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  // The address that the files on screen answer, which trails `address` by a moment.
  const [shown, setShown] = useState('');
  const [at, setAt] = useState(place);
  if (at !== place) {
    setAt(place);
    setFiles([]);
    setNext(null);
    setState('loading');
    setShown('');
  }
  const end = useRef<HTMLDivElement>(null);
  const turn = useRef(0);

  const page = useCallback(
    (before: string) => api<FilePage>('GET', `${address}${address.includes('?') ? '&' : '?'}before=${before}`),
    [address]
  );
  const reload = useCallback(async () => {
    const mine = ++turn.current;
    setState((old) => (old === 'failed' ? 'loading' : old));
    try {
      const first = await page('');
      // A slower answer to an earlier question is out of date.
      if (turn.current !== mine) return;
      setFiles(first.files);
      setNext(first.next);
      setShown(address);
      setState('ready');
    } catch (error) {
      if (turn.current !== mine) return;
      setState((old) => (old === 'ready' ? old : 'failed'));
      onError((error as Error).message);
    }
  }, [page, address, onError]);
  useEffect(() => void reload(), [reload]);

  const loadMore = useCallback(async () => {
    if (!next) return;
    const mine = turn.current;
    try {
      const more = await page(next);
      if (turn.current !== mine) return;
      setFiles((old) => {
        const known = new Set(old.map((f) => f.id));
        return [...old, ...more.files.filter((f) => !known.has(f.id))];
      });
      setNext(more.next);
    } catch (error) {
      onError((error as Error).message);
    }
  }, [next, page, onError]);
  useEffect(() => {
    if (!next) return;
    const seen = new IntersectionObserver(([entry]) => entry!.isIntersecting && void loadMore(), { rootMargin: '600px' });
    seen.observe(end.current!);
    return () => seen.disconnect();
  }, [next, loadMore]);

  /** Loads every page that is left, and returns all the files. */
  const loadAll = async (): Promise<FileItem[]> => {
    const mine = turn.current;
    const all = new Map(files.map((f) => [f.id, f]));
    for (let before = next; before; ) {
      const more = await page(before);
      if (turn.current !== mine) return [];
      for (const file of more.files) all.set(file.id, file);
      before = more.next;
    }
    setFiles([...all.values()]);
    setNext(null);
    return [...all.values()];
  };

  return { files, setFiles, state, shown, end, reload, loadMore, loadAll };
}
