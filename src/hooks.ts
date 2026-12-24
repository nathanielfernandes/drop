import { useEffect, useState } from 'react';
import { droppedFiles } from './incoming';
import * as uploader from './uploads';

/** Uploads files dropped or pasted anywhere on the page. Returns whether some are being dragged over it now. */
export function useDropAndPaste(say: (text: string) => void): boolean {
  const [dragging, setDragging] = useState(false);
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
      droppedFiles(e.dataTransfer!).then(uploader.add, () => say('could not read those files'));
    };
    const paste = (e: ClipboardEvent) => {
      const pasted = [...(e.clipboardData?.files ?? [])];
      if (!pasted.length) return;
      e.preventDefault();
      const stamp = new Date().toLocaleString('sv').replace(' ', '-').replaceAll(':', '');
      // Every pasted screenshot is called image.png.
      uploader.add(
        pasted.map((f) => (f.name === 'image.png' ? new File([f], `pasted-${stamp}.png`, { type: f.type }) : f))
      );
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
