import { useEffect, useRef, useState, useSyncExternalStore, type PointerEvent, type SyntheticEvent } from 'react';
import { ID_PATTERN } from '../shared/names';
import { readDrop, type Dropped } from './incoming';

const HOLD_MS = 450;

/** The folder in the address, `#f/<id>`, so that reloading and the back button both work. */
export const useFolderId = () =>
  useSyncExternalStore(
    (changed) => {
      addEventListener('popstate', changed);
      return () => removeEventListener('popstate', changed);
    },
    () => (location.hash.startsWith('#f/') && ID_PATTERN.test(location.hash.slice(3)) ? location.hash.slice(3) : null)
  );
export function goTo(folderId: string | null) {
  history.pushState(null, '', location.pathname + (folderId ? `#f/${folderId}` : ''));
  dispatchEvent(new PopStateEvent('popstate'));
  scrollTo({ top: 0, behavior: 'instant' });
}

/** Holding a finger on something, which then does not count as a tap. */
export function useHold(onHold: () => void) {
  const timer = useRef<number>(undefined);
  const held = useRef(false);
  const stop = () => clearTimeout(timer.current);
  return {
    onPointerDown(e: PointerEvent) {
      held.current = false;
      stop();
      if (e.pointerType !== 'touch') return;
      timer.current = window.setTimeout(() => {
        held.current = true;
        onHold();
      }, HOLD_MS);
    },
    onPointerUp: stop,
    onPointerCancel: stop,
    onContextMenu(e: SyntheticEvent<Element, MouseEvent>) {
      if (held.current) e.preventDefault();
    },
    onClickCapture(e: SyntheticEvent) {
      if (!held.current) return;
      held.current = false;
      e.stopPropagation();
    }
  };
}

/** Takes files dropped or pasted anywhere on the page. Returns whether some are being dragged over it now. */
export function useDropAndPaste(onFiles: (dropped: Dropped) => void, say: (text: string) => void): boolean {
  const [dragging, setDragging] = useState(false);
  const take = useRef(onFiles);
  take.current = onFiles;
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files');
    const enter = (e: DragEvent) => {
      if (hasFiles(e) && ++depth === 1) setDragging(true);
    };
    const leave = (e: DragEvent) => {
      if (hasFiles(e) && --depth === 0) setDragging(false);
    };
    const over = (e: DragEvent) => hasFiles(e) && e.preventDefault();
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      readDrop(e.dataTransfer!).then(
        (dropped) => take.current(dropped),
        () => say('could not read those files')
      );
    };
    const paste = (e: ClipboardEvent) => {
      const pasted = [...(e.clipboardData?.files ?? [])];
      if (!pasted.length) return;
      e.preventDefault();
      const stamp = new Date().toLocaleString('sv').replace(' ', '-').replaceAll(':', '');
      // Every pasted screenshot is called image.png.
      const files = pasted.map((f) => (f.name === 'image.png' ? new File([f], `pasted-${stamp}.png`, { type: f.type }) : f));
      take.current({ files, folders: [] });
    };
    addEventListener('dragenter', enter);
    addEventListener('dragleave', leave);
    addEventListener('dragover', over);
    addEventListener('drop', drop);
    addEventListener('paste', paste);
    return () => {
      removeEventListener('dragenter', enter);
      removeEventListener('dragleave', leave);
      removeEventListener('dragover', over);
      removeEventListener('drop', drop);
      removeEventListener('paste', paste);
    };
  }, [say]);
  return dragging;
}

/** While bytes are leaving this device: asks before closing, and keeps the phone awake. */
export function useKeepAwake(sending: boolean) {
  useEffect(() => {
    if (!sending) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    let lock: WakeLockSentinel | undefined;
    let over = false;
    const stayAwake = async () => {
      if (document.visibilityState !== 'visible' || !('wakeLock' in navigator)) return;
      try {
        lock = await navigator.wakeLock.request('screen');
        if (over) await lock.release();
      } catch {
        // Refused on low battery: the upload still runs while the screen is on.
      }
    };
    void stayAwake();
    addEventListener('beforeunload', warn);
    document.addEventListener('visibilitychange', stayAwake);
    return () => {
      over = true;
      removeEventListener('beforeunload', warn);
      document.removeEventListener('visibilitychange', stayAwake);
      void lock?.release();
    };
  }, [sending]);
}
