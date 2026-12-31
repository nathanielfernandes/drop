import { CheckCheck, FolderInput, FolderPlus, Globe, Link, Pencil, Search, Settings2, Share as ShareIcon, Trash2, Upload, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from 'react';
import type { FileItem, Folder, PendingUpload, Settings, Share, Site } from '../shared/api';
import { api } from './api';
import { FolderCard, FolderHeader, MoveSheet, NameForm, Sheet, makeFolder, saveFolder } from './folders';
import { goTo, useDropAndPaste, useFolderId, useKeepAwake } from './hooks';
import { sharedFiles, type Dropped } from './incoming';
import { useListing } from './listing';
import { isZip, siteInZip, type FoundSite } from './publish';
import { SettingsDialog } from './settings';
import { ShareSheet, SharesSheet, contents, type Picked } from './sharing';
import { NewSiteSheet, PublishSheet, SiteCard, SiteSheet } from './sites';
import { Tile, UploadTile } from './tiles';
import { Ask, CopyButton, dayGroup, formatSize, plural } from './ui';
import * as uploader from './uploads';
import { Viewer } from './viewer';

const SEARCH_WAIT_MS = 200;
const TOAST_MS = 3000;

/** What is picked. Files are kept whole, because picking goes on across folders and searches. */
type Selection = { files: Map<string, FileItem>; folders: Set<string> };
type OpenSheet =
  | { kind: 'settings' | 'shares' | 'move' | 'new site' }
  | { kind: 'site'; id: string }
  | { kind: 'publish'; found: FoundSite; replaces?: Site; instead?: Dropped }
  | { kind: 'folder'; folder?: Folder }
  | { kind: 'share'; picked: Picked };

const matches = (name: string, query: string) => name.toLowerCase().includes(query.toLowerCase());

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
  const folderId = useFolderId();
  const [query, setQuery] = useState('');
  // Trails `query` by a moment, so that typing does not ask the server for every letter.
  const [searched, setSearched] = useState('');
  const [folders, setFolders] = useState<Folder[] | null>(null);
  const [shares, setShares] = useState<Share[]>([]);
  const [sites, setSites] = useState<Site[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [failed, setFailed] = useState(false);
  const [sheet, setSheet] = useState<OpenSheet | null>(null);
  const [open, setOpen] = useState<{ id: string; naming: boolean } | null>(null);
  const [selected, setSelected] = useState<Selection | null>(null);
  const [asking, setAsking] = useState(false);
  const [fresh, setFresh] = useState<FileItem[]>([]);
  const [shared, setShared] = useState<File[]>([]);
  const [toast, setToast] = useState<{ text: string; key: number } | null>(null);
  const uploads = useSyncExternalStore(uploader.subscribe, uploader.getUploads);
  const input = useRef<HTMLInputElement>(null);

  const say = useCallback((text: string) => setToast((old) => ({ text, key: (old?.key ?? 0) + 1 })), []);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  const address = `/files?${new URLSearchParams({ q: searched, folder: folderId ?? '' })}`;
  const list = useListing(folderId ?? '', address, say);
  const { files, setFiles } = list;
  const folder = folders?.find((f) => f.id === folderId);

  const loadSettings = useCallback(async () => setSettings(await api<Settings>('GET', '/settings')), []);
  const loadShares = useCallback(async () => setShares(await api<Share[]>('GET', '/shares')), []);
  const loadSites = useCallback(async () => setSites(await api<Site[]>('GET', '/sites')), []);
  const loadFolders = useCallback(async () => setFolders(await api<Folder[]>('GET', '/folders')), []);
  /** After files came, went or moved. Only the counts and covers are at stake, so a failure can wait. */
  const recount = useCallback(() => void loadFolders().catch(() => {}), [loadFolders]);

  const first = useCallback(async () => {
    setFailed(false);
    try {
      const [pending] = await Promise.all([
        api<PendingUpload[]>('GET', '/uploads'),
        loadSettings(),
        loadShares(),
        loadSites(),
        loadFolders()
      ]);
      uploader.resume(pending);
      // Only now, signed in for sure: reading the shared files also clears them.
      if (location.search === '?shared') {
        history.replaceState(null, '', '/');
        setShared(await sharedFiles());
      }
    } catch {
      setFailed(true);
    }
  }, [loadSettings, loadShares, loadSites, loadFolders]);
  useEffect(() => void first(), [first]);

  const onFinished = (file: FileItem, unconverted?: boolean) => {
    if (unconverted) say(`could not convert ${file.name}, so it stayed a mov`);
    // Outside a folder, a search looks in all of them.
    const here = searched && !folderId ? true : file.folderId === folderId;
    if (here && matches(file.name, searched)) {
      setFiles((old) =>
        [file, ...old.filter((f) => f.id !== file.id)].sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1))
      );
    }
    setFresh((old) => [...old, file]);
    if (file.folderId) recount();
  };
  // The uploader keeps one listener, while this one changes with what is on screen.
  const finished = useRef(onFinished);
  finished.current = onFinished;
  useEffect(() => {
    uploader.onFinished((file, unconverted) => finished.current(file, unconverted));
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => setSearched(query), SEARCH_WAIT_MS);
    return () => clearTimeout(timer);
  }, [query]);
  useEffect(() => {
    setQuery('');
    setSearched('');
    setOpen(null);
  }, [folderId]);
  // Deleted, perhaps on another device.
  useEffect(() => {
    if (folders && folderId && !folder) goTo(null);
  }, [folders, folderId, folder]);

  const take = async ({ files: loose, folders: dropped }: Dropped) => {
    if (loose.length) uploader.add(loose, folderId);
    for (const { name, files } of dropped) {
      // Folders do not go inside one another.
      if (folderId) uploader.add(files, folderId);
      else {
        try {
          uploader.add(files, await makeFolder(name));
          await loadFolders();
        } catch (error) {
          say((error as Error).message);
        }
      }
    }
  };
  /** Asks first when it is a website, alone in its folder or zip. */
  const receive = async (dropped: Dropped) => {
    // Something is being published: that has to end first.
    if (sheet?.kind === 'publish') return;
    const [file] = dropped.files;
    const zip = file && dropped.files.length === 1 && !dropped.folders.length && isZip(file) ? file : null;
    // A zip that cannot be read is still a file to keep.
    const found = dropped.site ?? (zip && (await siteInZip(zip).catch(() => null)));
    if (!found) return take(dropped);
    const replaces = sheet?.kind === 'site' ? sites.find((s) => s.id === sheet.id) : undefined;
    setSheet({ kind: 'publish', found, replaces, instead: replaces ? undefined : dropped });
  };
  const dragging = useDropAndPaste((dropped) => void receive(dropped), say);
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
    const stays = (f: FileItem) => !ids.has(f.id);
    setFiles((old) => old.filter(stays));
    setFresh((old) => old.filter(stays));
    recount();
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
  const chosen = selected ? [...selected.files.values()] : [];
  const chosenFolders = selected ? [...selected.folders] : [];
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
  const moved = (to: string | null, name: string) => {
    const ids = new Set(chosen.map((f) => f.id));
    setFiles((old) =>
      old
        .map((f) => (ids.has(f.id) ? { ...f, folderId: to } : f))
        .filter((f) => (searched && !folderId) || f.folderId === folderId)
    );
    // Some may have come from elsewhere.
    if (to === folderId) void list.reload();
    recount();
    setSheet(null);
    stopSelecting();
    say(`moved to ${name}`);
  };
  const removeFolder = async (id: string) => {
    try {
      await api('DELETE', `/folders/${id}`);
      goTo(null);
      recount();
      void loadShares().catch(() => {});
      say('folder deleted');
    } catch (error) {
      say((error as Error).message);
    }
  };

  // Where a shift-click counts from.
  const anchor = useRef('');
  const toggle = (picked: FileItem[], on?: boolean) =>
    setSelected((old) => {
      const now = new Map(old?.files);
      for (const f of picked) {
        if (on ?? !now.has(f.id)) now.set(f.id, f);
        else now.delete(f.id);
      }
      return { files: now, folders: old?.folders ?? new Set() };
    });
  const toggleFolder = (id: string) =>
    setSelected((old) => {
      const now = new Set(old?.folders);
      if (!now.delete(id)) now.add(id);
      return { files: old?.files ?? new Map(), folders: now };
    });
  const clickFile = (file: FileItem, e: MouseEvent) => {
    const from = files.findIndex((f) => f.id === anchor.current);
    if (selected && e.shiftKey && from >= 0) {
      const to = files.indexOf(file);
      toggle(files.slice(Math.min(from, to), Math.max(from, to) + 1), true);
    } else if (selected || e.shiftKey || e.metaKey || e.ctrlKey) toggle([file]);
    else return setOpen({ id: file.id, naming: false });
    anchor.current = file.id;
  };
  const selectAll = async () => {
    try {
      toggle(await list.loadAll(), true);
    } catch (error) {
      say((error as Error).message);
    }
  };

  const openIndex = open ? files.findIndex((f) => f.id === open.id) : -1;
  const sentHere = uploads.filter((u) => u.folderId === folderId);
  const cards = folderId ? [] : (folders ?? []).filter((f) => matches(f.name, query));
  const siteCards = folderId ? [] : sites.filter((s) => matches(s.slug, query));
  const nothing = !files.length && !sentHere.length;
  const settled = list.state === 'ready' && list.shown === address;
  const empty = settled && nothing && !query && !searched && (folderId ? !!folder : folders?.length === 0 && !sites.length);
  const purges = settings?.purges ?? false;
  const pick = () => input.current!.click();
  const status = toast?.text ?? '';
  const closeSheet = () => setSheet(null);
  const openSite = sheet?.kind === 'site' ? sites.find((s) => s.id === sheet.id) : undefined;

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
          {chosenFolders.length
            ? contents(chosen.length, chosenFolders.length)
            : chosen.length
              ? `${plural(chosen.length, 'file')}, ${formatSize(chosen.reduce((n, f) => n + f.size, 0))}`
              : `tap files${cards.length ? ' or folders' : ''} to select them`}
        </span>
        {chosen.length + chosenFolders.length > 0 && (
          <span className="tools">
            <button
              className="btn"
              onClick={() => {
                const only = chosen.length === 0 && chosenFolders.length === 1;
                const name = only ? (folders?.find((f) => f.id === chosenFolders[0])?.name ?? '') : '';
                setSheet({ kind: 'share', picked: { name, files: chosen.map((f) => f.id), folders: chosenFolders } });
              }}
            >
              <ShareIcon />
              share
            </button>
            {/* The rest is for files; a folder has its own buttons inside. */}
            {!chosenFolders.length && (
              <>
                <button className="btn" onClick={() => setSheet({ kind: 'move' })}>
                  <FolderInput />
                  move
                </button>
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
              </>
            )}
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
              void receive({ files: shared, folders: [] });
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
          {(files.length > 0 || query || searched || (!folderId && !!folders?.length) || siteCards.length > 0) && (
            <label className="search">
              <Search aria-hidden />
              <input
                type="search"
                placeholder={folderId ? 'search this folder' : 'search'}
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
              <>
                {files.length > 0 && (
                  <button className="btn" onClick={() => void selectAll()}>
                    all
                  </button>
                )}
                <button className="btn done" onClick={stopSelecting}>
                  done
                </button>
              </>
            ) : (
              <>
                {!folderId && folders && !empty && (
                  <button className="btn icon" aria-label="new folder" title="new folder" onClick={() => setSheet({ kind: 'folder' })}>
                    <FolderPlus />
                  </button>
                )}
                {!folderId && settings && (
                  <button className="btn icon" aria-label="new website" title="new website" onClick={() => setSheet({ kind: 'new site' })}>
                    <Globe />
                  </button>
                )}
                {(files.length > 0 || cards.length > 0) && (
                  <button
                    className="btn icon"
                    aria-label="select files"
                    title="select"
                    onClick={() => setSelected({ files: new Map(), folders: new Set() })}
                  >
                    <CheckCheck />
                  </button>
                )}
                <button
                  className="btn icon"
                  aria-label="settings"
                  title="settings"
                  disabled={!settings}
                  onClick={() => {
                    setSheet({ kind: 'settings' });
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
              void receive({ files: [...e.target.files!], folders: [] });
              e.target.value = '';
            }}
          />
        </div>
      </header>

      <main className="library">
        {(failed || list.state === 'failed') && (
          <div className="note">
            <p>could not load your files.</p>
            <button
              className="solid"
              onClick={() => {
                void first();
                void list.reload();
              }}
            >
              try again
            </button>
          </div>
        )}
        {folder && (
          <FolderHeader
            key={folder.id}
            folder={folder}
            onShare={() => setSheet({ kind: 'share', picked: { name: folder.name, files: [], folders: [folder.id] } })}
            onRename={() => setSheet({ kind: 'folder', folder })}
            remove={() => removeFolder(folder.id)}
          />
        )}
        {cards.length + siteCards.length > 0 && (
          <div className="cards">
            {siteCards.map((s) => (
              <SiteCard key={s.id} site={s} disabled={!!selected} onClick={() => setSheet({ kind: 'site', id: s.id })} />
            ))}
            {cards.map((f) => (
              <FolderCard
                key={f.id}
                folder={f}
                selected={selected && selected.folders.has(f.id)}
                onClick={(e) => (selected || e.shiftKey || e.metaKey || e.ctrlKey ? toggleFolder(f.id) : goTo(f.id))}
                onHold={() => toggleFolder(f.id)}
              />
            ))}
          </div>
        )}
        {list.state === 'loading' && nothing && (
          <div className="grid skeleton" aria-label="loading">
            {Array.from({ length: 12 }, (_, i) => (
              <div key={i} className="tile" />
            ))}
          </div>
        )}
        {list.state === 'ready' && nothing && !cards.length && !siteCards.length && query && searched && <p className="note quiet">nothing called "{query}"</p>}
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
        {groupByDay(files, sentHere.length > 0).map(([label, items], i) => (
          <section key={label}>
            <h2>{label}</h2>
            <div className="grid">
              {i === 0 && sentHere.map((u) => <UploadTile key={u.id} upload={u} say={say} />)}
              {items.map((f) => (
                <Tile
                  key={f.id}
                  file={f}
                  selected={selected && selected.files.has(f.id)}
                  onClick={(e) => clickFile(f, e)}
                  onHold={() => {
                    anchor.current = f.id;
                    toggle([f]);
                  }}
                />
              ))}
            </div>
          </section>
        ))}
        <div ref={list.end} />
      </main>

      {bar && <div className={selected ? 'bar low' : 'bar'}>{bar}</div>}

      {openIndex >= 0 && (
        <Viewer
          files={files}
          index={openIndex}
          owner={{ purges, startNaming: open!.naming, say, onRenamed: renamed, remove }}
          status={status}
          onIndex={(i) => setOpen({ id: files[i]!.id, naming: false })}
          onNearEnd={() => void list.loadMore()}
          onClose={() => setOpen(null)}
        />
      )}
      {sheet?.kind === 'settings' && settings && (
        <SettingsDialog
          settings={settings}
          shares={shares.length}
          status={status}
          reload={loadSettings}
          say={say}
          onShares={() => setSheet({ kind: 'shares' })}
          onClose={closeSheet}
          onSignedOut={onSignedOut}
        />
      )}
      {sheet?.kind === 'shares' && (
        <SharesSheet shares={shares} status={status} reload={loadShares} say={say} onClose={closeSheet} />
      )}
      {sheet?.kind === 'move' && (
        <MoveSheet files={chosen} folders={folders ?? []} status={status} onMoved={moved} onClose={closeSheet} say={say} />
      )}
      {sheet?.kind === 'new site' && (
        <NewSiteSheet
          status={status}
          onFound={(found) => setSheet({ kind: 'publish', found })}
          onClose={closeSheet}
          say={say}
        />
      )}
      {sheet?.kind === 'publish' && settings && (
        <PublishSheet
          found={sheet.found}
          replaces={sheet.replaces}
          address={settings.sites}
          status={status}
          onPublished={(site) => {
            setSites((old) => [...old.filter((s) => s.id !== site.id), site].sort((a, b) => (a.slug < b.slug ? -1 : 1)));
            setSheet({ kind: 'site', id: site.id });
            say('published');
          }}
          onInstead={
            sheet.instead &&
            (() => {
              closeSheet();
              void take(sheet.instead!);
            })
          }
          onClose={closeSheet}
          say={say}
        />
      )}
      {openSite && settings && (
        <SiteSheet
          key={openSite.id}
          site={openSite}
          address={settings.sites}
          status={status}
          onChanged={async (site) => {
            if (!site) closeSheet();
            await loadSites();
          }}
          onFound={(found) => setSheet({ kind: 'publish', found, replaces: openSite })}
          onClose={closeSheet}
          say={say}
        />
      )}
      {sheet?.kind === 'folder' && (
        <Sheet title={sheet.folder ? 'rename folder' : 'new folder'} status={status} onClose={closeSheet}>
          <section>
            <NameForm
              label="name"
              initial={sheet.folder?.name}
              action={sheet.folder ? 'save' : 'create'}
              onSave={async (name) => {
                if (sheet.folder) await saveFolder(sheet.folder.id, name);
                const made = sheet.folder ? null : await makeFolder(name);
                await loadFolders();
                closeSheet();
                if (made) goTo(made);
              }}
            />
          </section>
        </Sheet>
      )}
      {sheet?.kind === 'share' && (
        <ShareSheet
          picked={sheet.picked}
          status={status}
          onShared={() => {
            stopSelecting();
            void loadShares().catch(() => {});
          }}
          onClose={closeSheet}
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
