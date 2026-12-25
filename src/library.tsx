import { CheckCheck, Link, Pencil, Search, Settings2, Trash2, Upload, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { FileItem, FilePage, PendingUpload, Settings } from '../shared/api';
import { api } from './api';
import { useDropAndPaste, useKeepAwake } from './hooks';
import { sharedFiles } from './incoming';
import { SettingsDialog } from './settings';
import { Tile, UploadTile } from './tiles';
import { Ask, CopyButton, dayGroup, formatSize, plural } from './ui';
import * as uploader from './uploads';
import { Viewer } from './viewer';

const SEARCH_WAIT_MS = 200;
const TOAST_MS = 3000;
/** The viewer asks for more files when this close to the last one loaded. */
const AHEAD = 5;

/** A popover, so that it also shows above an open dialog. */
function Toast({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => ref.current!.showPopover(), []);
  return (
    <p ref={ref} popover="manual" className="toast" role="status">
      {text}
    </p>
  );
}

function groupByDay(files: FileItem[], uploading: boolean): [string, FileItem[]][] {
  const groups: [string, FileItem[]][] = uploading ? [['today', []]] : [];
  for (const file of files) {
    const label = dayGroup(file.createdAt);
    if (groups.at(-1)?.[0] !== label) groups.push([label, []]);
    groups.at(-1)![1].push(file);
  }
  return groups;
}

export function Library({ onSignedOut }: { onSignedOut: () => void }) {
  const [files, setFiles] = useState<FileItem[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [query, setQuery] = useState('');
  // The search that the files on screen answer, which trails `query` by a moment.
  const [listed, setListed] = useState('');
  const [settings, setSettings] = useState<Settings | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [open, setOpen] = useState<{ id: string; naming: boolean } | null>(null);
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const [asking, setAsking] = useState(false);
  const [fresh, setFresh] = useState<FileItem[]>([]);
  const [shared, setShared] = useState<File[]>([]);
  const [toast, setToast] = useState<{ text: string; key: number } | null>(null);
  const uploads = useSyncExternalStore(uploader.subscribe, uploader.getUploads);
  const input = useRef<HTMLInputElement>(null);
  const more = useRef<HTMLDivElement>(null);
  const latest = useRef(query);
  latest.current = query;
  const listing = useRef(0);

  const say = useCallback((text: string) => setToast((old) => ({ text, key: (old?.key ?? 0) + 1 })), []);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  const load = useCallback(async (q: string, before: string | null) => {
    const mine = before ? listing.current : ++listing.current;
    const page = await api<FilePage>('GET', `/files?${new URLSearchParams({ q, before: before ?? '' })}`);
    // A slower answer to an earlier search, or a page of an earlier list, is out of date.
    if (latest.current !== q || listing.current !== mine) return;
    setFiles((old) => {
      if (!before) return page.files;
      const known = new Set(old.map((f) => f.id));
      return [...old, ...page.files.filter((f) => !known.has(f.id))];
    });
    setNext(page.next);
    setListed(q);
    if (!before) setOpen((now) => (now && page.files.some((f) => f.id === now.id) ? now : null));
    setState('ready');
  }, []);
  const loadSettings = useCallback(async () => setSettings(await api<Settings>('GET', '/settings')), []);
  const loadMore = useCallback(() => {
    if (next) load(latest.current, next).catch((e: Error) => say(e.message));
  }, [next, load, say]);

  const first = useCallback(async () => {
    setState('loading');
    try {
      const [, , pending] = await Promise.all([
        load(latest.current, null),
        loadSettings(),
        api<PendingUpload[]>('GET', '/uploads')
      ]);
      uploader.resume(pending);
      // Only now, signed in for sure: reading the shared files also clears them.
      if (location.search === '?shared') {
        history.replaceState(null, '', '/');
        setShared(await sharedFiles());
      }
    } catch {
      setState('failed');
    }
  }, [load, loadSettings]);

  useEffect(() => {
    uploader.onFinished((file, unconverted) => {
      if (unconverted) say(`could not convert ${file.name}, so it stayed a mov`);
      if (file.name.toLowerCase().includes(latest.current.toLowerCase())) {
        setFiles((old) =>
          [file, ...old.filter((f) => f.id !== file.id)].sort(
            (a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1)
          )
        );
      }
      setFresh((old) => [...old, file]);
    });
    void first();
  }, [first, say]);

  const searched = useRef(false);
  useEffect(() => {
    if (!searched.current) {
      searched.current = true;
      return;
    }
    const timer = setTimeout(() => load(query, null).catch((e: Error) => say(e.message)), SEARCH_WAIT_MS);
    return () => clearTimeout(timer);
  }, [query, load, say]);

  useEffect(() => {
    if (!next) return;
    const seen = new IntersectionObserver(([entry]) => entry!.isIntersecting && loadMore(), { rootMargin: '600px' });
    seen.observe(more.current!);
    return () => seen.disconnect();
  }, [next, loadMore]);

  const dragging = useDropAndPaste(say);
  const sending = uploads.some((u) => u.state === 'waiting' || u.state === 'converting' || u.state === 'sending');
  useKeepAwake(sending);

  const active = uploads.filter((u) => u.state !== 'failed');
  // Converting is only worth its own progress when nothing is uploading meanwhile.
  const converting = active.length > 0 && active.every((u) => u.state === 'converting');
  const total = converting ? active.length : active.reduce((n, u) => n + u.size, 0);
  const progress = total ? active.reduce((n, u) => n + (converting ? (u.converted ?? 0) : u.sent), 0) / total : 0;
  const percent = `${Math.floor(progress * 100)}%`;
  useEffect(() => {
    document.title = sending ? `${percent} · drop` : 'drop';
  }, [sending, percent]);

  const forget = (ids: Set<string>) => {
    setFiles((old) => old.filter((f) => !ids.has(f.id)));
    setFresh((old) => old.filter((f) => !ids.has(f.id)));
  };
  const renamed = (file: FileItem) => {
    const swap = (old: FileItem[]) => old.map((f) => (f.id === file.id ? file : f));
    setFiles(swap);
    setFresh(swap);
  };
  const remove = async (file: FileItem) => {
    try {
      await api('DELETE', `/files/${file.id}`);
      // On to its neighbour, or back to the list after the last one.
      const at = files.findIndex((f) => f.id === file.id);
      const neighbour = files[at + 1] ?? files[at - 1];
      setOpen((now) => (now?.id !== file.id ? now : neighbour ? { id: neighbour.id, naming: false } : null));
      forget(new Set([file.id]));
      say('deleted');
    } catch (error) {
      say((error as Error).message);
    }
  };
  const chosen = selected ? files.filter((f) => selected.has(f.id)) : [];
  const stopSelecting = () => {
    setSelected(null);
    setAsking(false);
  };
  const removeChosen = async () => {
    const gone = new Set<string>();
    let problem = '';
    for (const file of chosen) {
      try {
        await api('DELETE', `/files/${file.id}`);
        gone.add(file.id);
      } catch (error) {
        problem = (error as Error).message;
        break;
      }
    }
    forget(gone);
    stopSelecting();
    say(problem || `${plural(gone.size, 'file')} deleted`);
  };
  const toggle = (id: string) =>
    setSelected((old) => {
      const now = new Set(old);
      if (!now.delete(id)) now.add(id);
      return now;
    });

  const openIndex = open ? files.findIndex((f) => f.id === open.id) : -1;
  const nothing = !files.length && !uploads.length;
  const empty = state === 'ready' && nothing && !query && !listed;
  const purges = settings?.purges ?? false;
  const pick = () => input.current!.click();

  // One bar at a time, whatever matters most now.
  let bar: ReactNode = null;
  if (selected) {
    bar = asking ? (
      <Ask
        question={
          purges
            ? `delete ${plural(chosen.length, 'file')}? the links stop working.`
            : `delete ${plural(chosen.length, 'file')}? people who opened them may still see them for up to 30 days.`
        }
        yes="delete"
        onYes={removeChosen}
        onNo={() => setAsking(false)}
      />
    ) : (
      <>
        <span className="says">
          {chosen.length ? `${plural(chosen.length, 'file')}, ${formatSize(chosen.reduce((n, f) => n + f.size, 0))}` : 'tap files to select them'}
        </span>
        {chosen.length > 0 && (
          <span className="tools">
            <CopyButton
              className="btn"
              text={chosen.map((f) => f.url).join('\n')}
              label={chosen.length === 1 ? 'copy link' : 'copy links'}
              icon={<Link />}
            />
            <button className="btn danger" onClick={() => setAsking(true)}>
              <Trash2 />
              delete
            </button>
          </span>
        )}
      </>
    );
  } else if (shared.length > 0) {
    // Asked first, because any website can post files to the share address.
    bar = (
      <>
        <span className="says">upload {shared.length === 1 ? shared[0]!.name : plural(shared.length, 'shared file')}?</span>
        <span className="tools">
          <button className="btn" onClick={() => setShared([])}>
            no
          </button>
          <button
            className="solid"
            onClick={() => {
              uploader.add(shared);
              setShared([]);
            }}
          >
            upload
          </button>
        </span>
      </>
    );
  } else if (active.length > 0) {
    bar = (
      <>
        <span className="says">
          {converting
            ? `converting ${plural(active.length, 'video')} to mp4`
            : sending
              ? `uploading ${plural(active.length, 'file')}`
              : 'finishing, you can close this'}
        </span>
        {sending && <span className="tools quiet">{percent}</span>}
        <progress aria-label="all uploads" max={1} value={progress} />
      </>
    );
  } else if (fresh.length > 0) {
    bar = (
      <>
        <span className="says">{fresh.length === 1 ? fresh[0]!.name : `${plural(fresh.length, 'file')} uploaded`}</span>
        <span className="tools">
          <CopyButton
            className="btn"
            text={fresh.map((f) => f.url).join('\n')}
            label={fresh.length === 1 ? 'copy link' : 'copy links'}
            icon={<Link />}
          />
          {fresh.length === 1 && files.some((f) => f.id === fresh[0]!.id) && (
            <button className="btn" onClick={() => setOpen({ id: fresh[0]!.id, naming: true })}>
              <Pencil />
              rename
            </button>
          )}
          <button className="btn icon" aria-label="dismiss" onClick={() => setFresh([])}>
            <X />
          </button>
        </span>
      </>
    );
  }

  return (
    <>
      <header className="top">
        <div>
          <h1>
            <span className="quiet">~/</span>drop
          </h1>
          {(files.length > 0 || query || listed) && (
            <label className="search">
              <Search aria-hidden />
              <input
                type="search"
                placeholder="search"
                aria-label="search by name"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {query && (
                <button className="btn icon" aria-label="clear search" onClick={() => setQuery('')}>
                  <X />
                </button>
              )}
            </label>
          )}
          <nav>
            {selected ? (
              <button className="btn done" onClick={stopSelecting}>
                done
              </button>
            ) : (
              <>
                {files.length > 0 && (
                  <button className="btn icon" aria-label="select files" title="select" onClick={() => setSelected(new Set())}>
                    <CheckCheck />
                  </button>
                )}
                <button
                  className="btn icon"
                  aria-label="settings"
                  title="settings"
                  disabled={!settings}
                  onClick={() => {
                    setShowSettings(true);
                    void loadSettings().catch(() => {});
                  }}
                >
                  <Settings2 />
                </button>
              </>
            )}
          </nav>
          {!selected && !empty && (
            <button className="solid upload" onClick={pick}>
              <Upload />
              upload
            </button>
          )}
          <input
            ref={input}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              uploader.add([...e.target.files!]);
              e.target.value = '';
            }}
          />
        </div>
      </header>

      <main className="library">
        {state === 'failed' && (
          <div className="note">
            <p>could not load your files.</p>
            <button className="solid" onClick={() => void first()}>
              try again
            </button>
          </div>
        )}
        {state === 'loading' && nothing && (
          <div className="grid skeleton" aria-label="loading">
            {Array.from({ length: 12 }, (_, i) => (
              <div key={i} className="tile" />
            ))}
          </div>
        )}
        {state === 'ready' && nothing && query && <p className="note quiet">nothing called "{query}"</p>}
        {empty && (
          <button className="first" onClick={pick}>
            <Upload strokeWidth={1.25} />
            <strong>
              <span className="touch">tap to choose files</span>
              <span className="mouse">drop files here, or click to choose</span>
            </strong>
            <span className="quiet">
              <span className="touch">photos, videos, anything</span>
              <span className="mouse">pasting a screenshot works too</span>
            </span>
          </button>
        )}
        {groupByDay(files, uploads.length > 0).map(([label, items], i) => (
          <section key={label}>
            <h2>{label}</h2>
            <div className="grid">
              {i === 0 && uploads.map((u) => <UploadTile key={u.id} upload={u} say={say} />)}
              {items.map((f) => (
                <Tile
                  key={f.id}
                  file={f}
                  selected={selected && selected.has(f.id)}
                  onClick={() => (selected ? toggle(f.id) : setOpen({ id: f.id, naming: false }))}
                />
              ))}
            </div>
          </section>
        ))}
        <div ref={more} />
      </main>

      {bar && <div className={selected ? 'bar low' : 'bar'}>{bar}</div>}

      {openIndex >= 0 && (
        <Viewer
          files={files}
          index={openIndex}
          purges={purges}
          startNaming={open!.naming}
          status={toast?.text ?? ''}
          say={say}
          onIndex={(i) => {
            setOpen({ id: files[i]!.id, naming: false });
            if (i >= files.length - AHEAD) loadMore();
          }}
          onRenamed={renamed}
          remove={remove}
          onClose={() => setOpen(null)}
        />
      )}
      {showSettings && settings && (
        <SettingsDialog
          settings={settings}
          status={toast?.text ?? ''}
          reload={loadSettings}
          say={say}
          onClose={() => setShowSettings(false)}
          onSignedOut={onSignedOut}
        />
      )}
      {toast && <Toast key={toast.key} text={toast.text} />}
      {dragging && (
        <div className="dropping">
          <strong>drop to upload</strong>
        </div>
      )}
    </>
  );
}
