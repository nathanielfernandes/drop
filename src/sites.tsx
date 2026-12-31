import { FileArchive, FolderOpen, Globe } from 'lucide-react';
import { useRef, useState } from 'react';
import type { Site } from '../shared/api';
import { newSlug } from '../shared/sites';
import { ApiError, api } from './api';
import { NameForm, Sheet } from './folders';
import { useKeepAwake } from './hooks';
import { Publishing, siteInFolder, siteInZip, type FoundSite } from './publish';
import { LinkReady } from './sharing';
import { Ask, formatDate, formatSize, plural } from './ui';

export function SiteCard({ site, disabled, onClick }: { site: Site; disabled: boolean; onClick: () => void }) {
  return (
    <button className="card" title={site.slug} disabled={disabled} onClick={onClick}>
      <span className="cover">
        <Globe aria-hidden />
      </span>
      <span>
        <strong>{site.slug}</strong>
        <small>website</small>
      </span>
    </button>
  );
}

/** Two ways to hand over a website. */
function Sources({ onFound, say }: { onFound: (found: FoundSite) => void; say: (text: string) => void }) {
  const zip = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const look = async (search: () => FoundSite | null | Promise<FoundSite | null>) => {
    try {
      const found = await search();
      if (found) onFound(found);
      else say('there is no index.html in there');
    } catch {
      say('could not read that');
    }
  };
  return (
    <div className="pair">
      <button className="wide" onClick={() => zip.current!.click()}>
        <FileArchive />
        choose a zip
      </button>
      {/* Phones cannot pick folders. */}
      <button className="wide mouse" onClick={() => folder.current!.click()}>
        <FolderOpen />
        choose a folder
      </button>
      <input
        ref={zip}
        type="file"
        accept=".zip,application/zip"
        hidden
        onChange={(e) => {
          const file = e.target.files![0];
          e.target.value = '';
          if (file) void look(() => siteInZip(file));
        }}
      />
      <input
        ref={folder}
        type="file"
        webkitdirectory=""
        hidden
        onChange={(e) => {
          const files = [...e.target.files!];
          e.target.value = '';
          if (files.length) void look(() => siteInFolder(files));
        }}
      />
    </div>
  );
}

export function NewSiteSheet({ status, onFound, onClose, say }: {
  status: string;
  onFound: (found: FoundSite) => void;
  onClose: () => void;
  say: (text: string) => void;
}) {
  return (
    <Sheet title="new website" note="a zip or folder with an index.html in it" status={status} onClose={onClose}>
      <section>
        <Sources onFound={onFound} say={say} />
      </section>
    </Sheet>
  );
}

export function PublishSheet({ found, replaces, address, status, onPublished, onInstead, onClose, say }: {
  found: FoundSite;
  /** The website that this is a new version of. */
  replaces?: Site;
  /** Every website's address, with a star for its name. */
  address: string;
  status: string;
  onPublished: (site: Site) => void;
  /** Uploads it as plain files, when that is what was asked for. */
  onInstead?: () => void;
  onClose: () => void;
  say: (text: string) => void;
}) {
  const [job] = useState(() => new Publishing(found.files, replaces?.id));
  const [slug, setSlug] = useState(() => newSlug(found.name));
  /** From 0 to 1, or null when nothing is on its way. */
  const [part, setPart] = useState<number | null>(null);
  const [error, setError] = useState('');
  const began = useRef(false);
  const cancelled = useRef(false);
  const busy = part !== null;
  useKeepAwake(busy);

  const go = async (name?: string) => {
    began.current = true;
    setError('');
    setPart(0);
    try {
      onPublished(await job.run(name?.toLowerCase(), setPart));
    } catch (failure) {
      if (cancelled.current) return;
      setPart(null);
      setError(failure instanceof ApiError ? failure.message : 'could not read those files');
    }
  };
  const close = () => {
    cancelled.current = true;
    if (began.current) job.cancel().catch((e: Error) => say(e.message));
    onClose();
  };
  const percent = `${Math.floor((part ?? 0) * 100)}%`;
  return (
    <Sheet
      title={replaces ? `replace ${replaces.slug}` : 'publish as a website'}
      note={`${plural(found.files.length, 'file')}, ${formatSize(job.bytes)}`}
      status={status}
      // A stray tap must not stop an upload; its own button does.
      onClose={busy ? null : close}
    >
      <section>
        {found.source && !busy && (
          <p className="warning">
            this looks like a project that is not built yet. if the page comes out blank, build it and use the folder that
            makes, often called dist.
          </p>
        )}
        {busy ? (
          <div className="line">
            <span>
              uploading
              <small>{percent}</small>
            </span>
            <button className="btn" onClick={close}>
              cancel
            </button>
            <progress aria-label="website upload" max={1} value={part} />
          </div>
        ) : replaces ? (
          <button className="solid full" onClick={() => void go()}>
            replace
          </button>
        ) : (
          <NameForm
            label="address"
            initial={slug}
            action="publish"
            hint={(s) => shown(address, s)}
            onSave={(name) => {
              // Kept for when it fails and the field comes back.
              setSlug(name);
              return go(name);
            }}
          />
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {!busy && !replaces && <small>anyone with the address can see it.</small>}
      </section>
      {onInstead && !busy && (
        <section>
          <button className="wide" onClick={onInstead}>
            upload as plain files instead
          </button>
        </section>
      )}
    </Sheet>
  );
}

const shown = (address: string, slug: string) => address.replace('*', slug.trim().toLowerCase() || '…').replace(/^https?:\/\//, '');

export function SiteSheet({ site, address, status, onChanged, onFound, onClose, say }: {
  site: Site;
  address: string;
  status: string;
  /** Renamed, or deleted when null. */
  onChanged: (site: Site | null) => Promise<void>;
  onFound: (found: FoundSite) => void;
  onClose: () => void;
  say: (text: string) => void;
}) {
  const [asking, setAsking] = useState(false);
  return (
    <Sheet
      title={site.slug}
      note={`${plural(site.files, 'file')}, ${formatSize(site.bytes)}, updated ${formatDate(site.updatedAt)}`}
      status={status}
      onClose={onClose}
    >
      <LinkReady url={site.url} />
      <section>
        <h3>new version</h3>
        <Sources onFound={onFound} say={say} />
      </section>
      <section>
        <h3>change address</h3>
        <NameForm
          key={site.slug}
          label="address"
          initial={site.slug}
          action="save"
          hint={(s) => shown(address, s)}
          onSave={async (slug) => {
            const name = slug.toLowerCase();
            if (name === site.slug) return;
            await onChanged(await api<Site>('PATCH', `/sites/${site.id}`, { slug: name }));
            say('address changed');
          }}
        />
        <small>the one it has now stops working.</small>
      </section>
      <section>
        {asking ? (
          <Ask
            question="delete this website? its address stops working."
            yes="delete"
            onYes={async () => {
              try {
                await api('DELETE', `/sites/${site.id}`);
                await onChanged(null);
                say('website deleted');
              } catch (error) {
                say((error as Error).message);
              }
            }}
            onNo={() => setAsking(false)}
          />
        ) : (
          <button className="wide danger" onClick={() => setAsking(true)}>
            delete website
          </button>
        )}
      </section>
    </Sheet>
  );
}
