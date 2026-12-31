import { Check, ChevronLeft, Folder as FolderIcon, FolderInput, Pencil, Share, Trash2, X } from 'lucide-react';
import { useState, type MouseEvent, type ReactNode } from 'react';
import type { FileItem, Folder } from '../shared/api';
import { newId } from '../shared/names';
import { api } from './api';
import { goTo, useHold } from './hooks';
import { Ask, Dialog, formatSize, plural } from './ui';

export async function saveFolder(id: string, name: string) {
  await api('PUT', `/folders/${id}`, { name });
}
export async function makeFolder(name: string): Promise<string> {
  const id = newId();
  await saveFolder(id, name);
  return id;
}

export function FolderCard({ folder, selected = null, onClick, onHold = () => {} }: {
  folder: Folder;
  /** Null when nothing is being selected. */
  selected?: boolean | null;
  onClick: (e: MouseEvent) => void;
  onHold?: () => void;
}) {
  const hold = useHold(onHold);
  return (
    <button className="card" title={folder.name} aria-pressed={selected ?? undefined} onClick={onClick} {...hold}>
      <span className="cover">
        {folder.coverUrl ? <img src={folder.coverUrl} alt="" loading="lazy" draggable={false} /> : <FolderIcon aria-hidden />}
      </span>
      <span>
        <strong>{folder.name}</strong>
        <small>{folder.files ? plural(folder.files, 'file') : 'empty'}</small>
      </span>
      {selected !== null && <span className={selected ? 'mark on' : 'mark'}>{selected && <Check />}</span>}
    </button>
  );
}

export function FolderHeader({ folder, onShare, onRename, remove }: {
  folder: Folder;
  onShare: () => void;
  onRename: () => void;
  remove: () => Promise<void>;
}) {
  const [asking, setAsking] = useState(false);
  return (
    <header className="place">
      <button className="btn icon" aria-label="back to all files" onClick={() => goTo(null)}>
        <ChevronLeft />
      </button>
      {asking ? (
        <Ask
          question="delete this folder? its files move back to the library."
          yes="delete"
          onYes={remove}
          onNo={() => setAsking(false)}
        />
      ) : (
        <>
          <div>
            <h1>{folder.name}</h1>
            <p className="quiet">
              {folder.files ? `${plural(folder.files, 'file')}, ${formatSize(folder.bytes)}` : 'empty'}
            </p>
          </div>
          <span className="tools">
            <button className="btn" onClick={onShare}>
              <Share />
              share
            </button>
            <button className="btn icon" aria-label="rename folder" title="rename" onClick={onRename}>
              <Pencil />
            </button>
            <button className="btn icon" aria-label="delete folder" title="delete" onClick={() => setAsking(true)}>
              <Trash2 />
            </button>
          </span>
        </>
      )}
    </header>
  );
}

/** One field and one button. Stays open, and says why, when saving fails. */
export function NameForm({ label, initial = '', optional, action, hint, onSave }: {
  label: string;
  initial?: string;
  optional?: boolean;
  action: string;
  /** A line under the field that follows what is typed. */
  hint?: (name: string) => string;
  onSave: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <form
      className="field"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError('');
        try {
          await onSave(name.trim());
        } catch (failure) {
          setError((failure as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <input
        aria-label={label}
        placeholder={label}
        value={name}
        maxLength={200}
        readOnly={busy}
        autoComplete="off"
        autoCapitalize={hint ? 'off' : undefined}
        spellCheck={hint ? false : undefined}
        enterKeyHint="done"
        onChange={(e) => setName(e.target.value)}
      />
      <button className="solid" disabled={busy || (!optional && !name.trim())}>
        {action}
      </button>
      {hint && <p className="hint">{hint(name)}</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

/** A dialog with a heading and a way out, unless `onClose` is null. */
export function Sheet({ title, note, status, onClose, children }: {
  title: string;
  note?: string;
  status: string;
  onClose: (() => void) | null;
  children: ReactNode;
}) {
  return (
    <Dialog label={title} className="sheet" status={status} onClose={onClose ?? (() => {})}>
      <header>
        <div>
          <h2>{title}</h2>
          {note && <p className="quiet">{note}</p>}
        </div>
        {onClose && (
          <button className="btn icon" aria-label="close" onClick={onClose}>
            <X />
          </button>
        )}
      </header>
      {children}
    </Dialog>
  );
}

export function MoveSheet({ files, folders, status, onMoved, onClose, say }: {
  files: FileItem[];
  folders: Folder[];
  status: string;
  onMoved: (folderId: string | null, name: string) => void;
  onClose: () => void;
  say: (text: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const move = async (folderId: string | null, name: string) => {
    await api('POST', '/move', { files: files.map((f) => f.id), folder: folderId });
    onMoved(folderId, name);
  };
  const pick = async (folderId: string | null, name: string) => {
    setBusy(true);
    try {
      await move(folderId, name);
    } catch (error) {
      say((error as Error).message);
      setBusy(false);
    }
  };
  // Not offered where every one of them already is.
  const elsewhere = folders.filter((f) => files.some((file) => file.folderId !== f.id));
  return (
    <Sheet title={`move ${plural(files.length, 'file')}`} status={status} onClose={onClose}>
      <section>
        <NameForm label="new folder" action="create" onSave={async (name) => move(await makeFolder(name), name)} />
        <ul className="places">
          {files.some((f) => f.folderId) && (
            <li>
              <button disabled={busy} onClick={() => pick(null, 'the library')}>
                <FolderInput aria-hidden />
                <span>out of folders</span>
              </button>
            </li>
          )}
          {elsewhere.map((f) => (
            <li key={f.id}>
              <button disabled={busy} onClick={() => pick(f.id, f.name)}>
                <FolderIcon aria-hidden />
                <span>{f.name}</span>
                <small>{f.files}</small>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </Sheet>
  );
}
