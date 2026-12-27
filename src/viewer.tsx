import { ChevronLeft, ChevronRight, Download, ExternalLink, Hash, Link, Pencil, Share, Trash2, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import type { FileItem, RenameResult, RenameStatus } from '../shared/api';
import { linkName, splitName } from '../shared/names';
import { ApiError, api } from './api';
import { KindIcon } from './kind';
import { Ask, CopyButton, Dialog, formatDate, formatSize } from './ui';
import { steady } from './uploads';

const RENAME_POLL_MS = 1500;
/** About how long the browser takes to slide to the next file. */
const SLIDE_MS = 500;
/** More files are asked for when this close to the last one loaded. */
const AHEAD = 5;

const markdown = (file: FileItem) => `![${splitName(file.name)[0].replace(/[[\]\\]/g, '\\$&')}](${file.url})`;

async function rename(file: FileItem, name: string): Promise<FileItem> {
  const result = await api<RenameResult>('PATCH', `/files/${file.id}`, { name });
  if ('file' in result) return result.file;
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, RENAME_POLL_MS));
    const status = await steady(new AbortController().signal, () =>
      api<RenameStatus>('GET', `/files/${file.id}/rename/${result.job}`)
    );
    if (status.state === 'done') return status.file;
    if (status.state === 'failed') throw new ApiError(502, 'could not rename it, try again');
  }
}

const details = (file: FileItem) =>
  [formatSize(file.size), file.width && file.height ? `${file.width}×${file.height}` : '', formatDate(file.createdAt)]
    .filter(Boolean)
    .join(' · ');

/** The file's name, which turns into a field when tapped. The extension stays: the link's type depends on it. */
function Title({ file, naming, setNaming, onRenamed, say }: {
  file: FileItem;
  naming: boolean;
  setNaming: (on: boolean) => void;
  onRenamed: (file: FileItem) => void;
  say: (text: string) => void;
}) {
  const [oldStem, ext] = splitName(file.name);
  const [stem, setStem] = useState(oldStem);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (naming) input.current!.select();
  }, [naming]);

  const stop = () => {
    setStem(oldStem);
    setError('');
    setNaming(false);
  };
  const save = async () => {
    const name = stem.trim() + ext;
    if (!stem.trim() || name === file.name) return stop();
    setBusy(true);
    setError('');
    try {
      onRenamed(await rename(file, name));
      setNaming(false);
    } catch (e) {
      const message = (e as Error).message;
      // The viewer may have moved on, or closed, while it was saving.
      if (input.current) setError(message);
      else say(`${file.name}: ${message}`);
    } finally {
      setBusy(false);
    }
  };

  const folder = file.url.slice(file.url.indexOf('//') + 2, file.url.lastIndexOf('/') + 1);
  if (!naming) {
    return (
      <div className="title">
        <button className="rename" onClick={() => setNaming(true)} title="rename">
          <h2>{file.name}</h2>
          <Pencil aria-label="rename" />
        </button>
        <p className="quiet">{details(file)}</p>
      </div>
    );
  }
  return (
    <form
      className="title naming"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div>
        <label>
          <input
            ref={input}
            aria-label="file name"
            value={stem}
            maxLength={200}
            readOnly={busy}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="done"
            onChange={(e) => setStem(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Escape') return;
              // Leaves the field, not the whole viewer.
              e.preventDefault();
              if (!busy) stop();
            }}
          />
          <span className="quiet">{ext}</span>
        </label>
        <button className="solid" disabled={busy}>
          {busy ? 'saving' : 'save'}
        </button>
      </div>
      <p className={error ? 'error' : 'quiet'} role={error ? 'alert' : undefined}>
        {error || (
          <>
            <span className="folder">{folder}</span>
            <span className="last">{linkName((stem.trim() || oldStem) + ext)}</span>
          </>
        )}
      </p>
    </form>
  );
}

function Media({ file, current }: { file: FileItem; current: boolean }) {
  // A rename changes the link but not the file: keeping the first one keeps a video playing.
  const [src] = useState(file.url);
  const [state, setState] = useState<'loading' | 'ready' | 'broken'>('loading');
  const { width, height } = file;
  // Takes its final size before it loads, so nothing jumps.
  const box: CSSProperties | undefined =
    width && height
      ? { aspectRatio: `${width} / ${height}`, width: `min(100cqw, ${width}px, 100cqh * ${width / height})` }
      : undefined;
  const events = { onError: () => setState('broken') };

  if (state !== 'broken') {
    if (file.type.startsWith('image/')) {
      return <img className={state} style={box} src={src} alt={file.name} onLoad={() => setState('ready')} {...events} />;
    }
    if (file.type.startsWith('video/')) {
      return current ? (
        <video style={box} src={src} controls playsInline preload="metadata" {...events} />
      ) : (
        <span className="blank" style={box} />
      );
    }
    if (file.type.startsWith('audio/')) {
      return (
        <div className="nothing">
          <KindIcon name={file.name} type={file.type} />
          {current && <audio src={src} controls preload="metadata" {...events} />}
        </div>
      );
    }
  }
  return (
    <div className="nothing">
      <KindIcon name={file.name} type={file.type} />
      <p className="quiet">no preview for this one</p>
    </div>
  );
}

/** What only the owner can do with a file. */
type Owner = {
  purges: boolean;
  startNaming: boolean;
  say: (text: string) => void;
  onRenamed: (file: FileItem) => void;
  remove: (file: FileItem) => Promise<void>;
};

export function Viewer({ files, index, owner, saveUrl, status, onIndex, onNearEnd, onClose }: {
  files: FileItem[];
  index: number;
  owner?: Owner;
  /** The address that downloads a file, for visitors. */
  saveUrl?: (file: FileItem) => string;
  status: string;
  onIndex: (index: number) => void;
  onNearEnd: () => void;
  onClose: () => void;
}) {
  const file = files[index]!;
  // Both belong to one file, and end when another is shown.
  const [naming, setNaming] = useState<string | null>(owner?.startNaming ? file.id : null);
  const [asking, setAsking] = useState<string | null>(null);
  const strip = useRef<HTMLDivElement>(null);
  const shown = () => Math.round(strip.current!.scrollLeft / strip.current!.clientWidth);

  // The strip is what moves; this only catches up when the list itself changed under it.
  useLayoutEffect(() => {
    if (shown() !== index) strip.current!.scrollTo({ left: index * strip.current!.clientWidth, behavior: 'instant' });
  }, [index, files]);

  // Turning the phone or resizing the window changes the width, and with it where every file sits.
  const width = useRef(0);
  const at = useRef(index);
  at.current = index;
  useEffect(() => {
    const el = strip.current!;
    const keep = new ResizeObserver(() => {
      width.current = el.clientWidth;
      el.scrollTo({ left: at.current * el.clientWidth, behavior: 'instant' });
    });
    keep.observe(el);
    return () => keep.disconnect();
  }, []);

  const last = useRef({ to: 0, time: -SLIDE_MS });
  const step = (by: number) => {
    // Pressed again mid-slide, it counts from where that slide will end.
    const sliding = performance.now() - last.current.time < SLIDE_MS;
    const to = (sliding ? last.current.to : index) + by;
    if (!files[to]) return;
    last.current = { to, time: performance.now() };
    strip.current!.scrollTo({ left: to * strip.current!.clientWidth });
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLMediaElement || e.target instanceof HTMLInputElement) return;
      const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!by) return;
      // The browser would scroll the strip by a few pixels as well.
      e.preventDefault();
      step(by);
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  });

  return (
    <Dialog label={file.name} className="viewer" status={status} onClose={onClose}>
      <header>
        {owner ? (
          <Title
            key={file.id}
            file={file}
            naming={naming === file.id}
            setNaming={(on) => setNaming((now) => (on ? file.id : now === file.id ? null : now))}
            onRenamed={owner.onRenamed}
            say={owner.say}
          />
        ) : (
          <div className="title">
            <h2>{file.name}</h2>
            <p className="quiet">{details(file)}</p>
          </div>
        )}
        <button className="btn icon" aria-label="close" onClick={onClose}>
          <X />
        </button>
      </header>

      <div className="stage">
        <button className="btn icon side" aria-label="previous" disabled={index === 0} onClick={() => step(-1)}>
          <ChevronLeft />
        </button>
        <div
          ref={strip}
          className="strip"
          onScroll={() => {
            // Mid-resize the position means nothing yet.
            if (strip.current!.clientWidth !== width.current) return;
            const now = shown();
            if (now === index || !files[now]) return;
            setNaming(null);
            setAsking(null);
            onIndex(now);
            if (now >= files.length - AHEAD) onNearEnd();
          }}
        >
          {files.map((f, i) => (
            <div key={f.id} className="slide" aria-hidden={i !== index} onClick={(e) => e.target === e.currentTarget && onClose()}>
              {/* Its neighbours are ready before a swipe reaches them. */}
              {Math.abs(i - index) <= 1 && <Media file={f} current={i === index} />}
            </div>
          ))}
        </div>
        <button
          className="btn icon side"
          aria-label="next"
          disabled={index === files.length - 1}
          onClick={() => step(1)}
        >
          <ChevronRight />
        </button>
      </div>

      <footer>
        {owner && asking === file.id ? (
          <Ask
            question={
              owner.purges
                ? 'delete it? its links stop working.'
                : 'delete it? people who opened it may still see it for up to 30 days.'
            }
            yes="delete"
            onYes={() => owner.remove(file)}
            onNo={() => setAsking((now) => (now === file.id ? null : now))}
          />
        ) : (
          <div className="actions">
            {saveUrl && (
              <a className="solid" href={saveUrl(file)}>
                <Download />
                download
              </a>
            )}
            <CopyButton
              key={file.id}
              className={saveUrl ? 'btn' : 'solid'}
              text={file.url}
              label="copy link"
              icon={<Link />}
            />
            {'share' in navigator && (
              <button className="btn" onClick={() => navigator.share({ url: file.url }).catch(() => {})}>
                <Share />
                share
              </button>
            )}
            {owner && file.type.startsWith('image/') && (
              <CopyButton key={`md-${file.id}`} className="btn" text={markdown(file)} label="markdown" icon={<Hash />} />
            )}
            <a className="btn" href={file.url} target="_blank" rel="noreferrer">
              <ExternalLink />
              open
            </a>
            {owner && (
              <button className="btn danger" onClick={() => setAsking(file.id)}>
                <Trash2 />
                delete
              </button>
            )}
          </div>
        )}
      </footer>
    </Dialog>
  );
}
