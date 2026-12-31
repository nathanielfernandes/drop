import { ExternalLink, Link, Share as ShareIcon } from 'lucide-react';
import { useState } from 'react';
import type { Share } from '../shared/api';
import { newId } from '../shared/names';
import { api } from './api';
import { NameForm, Sheet } from './folders';
import { Ask, CopyButton, formatDate, plural } from './ui';

const shareUrl = (id: string) => `${location.origin}/s/${id}`;

/** "3 files and 1 folder" */
export const contents = (files: number, folders: number) =>
  [files && plural(files, 'file'), folders && plural(folders, 'folder')].filter(Boolean).join(' and ') || 'nothing';

/** An address, and what to do with it. */
export function LinkReady({ url }: { url: string }) {
  return (
    <section className="ready">
      <p className="url">{url.replace(/^https?:\/\//, '')}</p>
      <CopyButton className="solid" text={url} label="copy link" icon={<Link />} />
      <div className="pair">
        {'share' in navigator && (
          <button className="wide" onClick={() => navigator.share({ url }).catch(() => {})}>
            <ShareIcon />
            send
          </button>
        )}
        <a className="wide" href={url} target="_blank" rel="noreferrer">
          <ExternalLink />
          open
        </a>
      </div>
    </section>
  );
}

export type Picked = { name: string; files: string[]; folders: string[] };

export function ShareSheet({ picked, status, onShared, onClose }: {
  picked: Picked;
  status: string;
  onShared: () => void;
  onClose: () => void;
}) {
  // Picked once, so that a second try after a lost answer does not make a second link.
  const [id] = useState(newId);
  const [made, setMade] = useState(false);
  const url = shareUrl(id);
  const { files, folders } = picked;
  if (made) {
    return (
      <Sheet title="link ready" note={contents(files.length, folders.length)} status={status} onClose={onClose}>
        <LinkReady url={url} />
      </Sheet>
    );
  }
  return (
    <Sheet title={`share ${contents(files.length, folders.length)}`} status={status} onClose={onClose}>
      <section>
        <NameForm
          label="title, if you like"
          initial={picked.name}
          optional
          action="create link"
          onSave={async (name) => {
            await api('PUT', `/shares/${id}`, { name, files, folders });
            setMade(true);
            onShared();
          }}
        />
        <small>
          anyone with the link can see and download {files.length + folders.length === 1 ? 'it' : 'them'}.
          {folders.length > 0 && ' what you add to a shared folder later shows up too.'}
        </small>
      </section>
    </Sheet>
  );
}

/** Every link that is live, and the way to end one. */
export function SharesSheet({ shares, status, reload, say, onClose }: {
  shares: Share[];
  status: string;
  reload: () => Promise<void>;
  say: (text: string) => void;
  onClose: () => void;
}) {
  const [ending, setEnding] = useState('');
  return (
    <Sheet title="shared links" status={status} onClose={onClose}>
      <section>
        {!shares.length && <p className="quiet">none right now. select some files, then share.</p>}
        <ul>
          {shares.map((s) => (
            <li key={s.id} className="line">
              {ending === s.id ? (
                <Ask
                  question="stop sharing? the page goes away. links to single files keep working."
                  yes="stop"
                  onYes={async () => {
                    try {
                      await api('DELETE', `/shares/${s.id}`);
                      await reload();
                    } catch (error) {
                      say((error as Error).message);
                    }
                  }}
                  onNo={() => setEnding('')}
                />
              ) : (
                <>
                  <span className="says">
                    <a href={shareUrl(s.id)} target="_blank" rel="noreferrer">
                      {s.name || 'untitled'}
                    </a>
                    <small>
                      {contents(s.files, s.folders)}, {formatDate(s.createdAt)}
                    </small>
                  </span>
                  <span className="tools">
                    <CopyButton compact className="btn icon" text={shareUrl(s.id)} label="copy link" icon={<Link />} />
                    <button className="btn" onClick={() => setEnding(s.id)}>
                      stop
                    </button>
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
      </section>
    </Sheet>
  );
}
