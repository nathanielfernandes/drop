// What someone without an account sees: the files and folders behind one share link, and nothing else.
import { ChevronLeft } from 'lucide-react';
import { StrictMode, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Folder, SharedPage } from '../shared/api';
import { ApiError, api } from './api';
import { FolderCard } from './folders';
import { goTo, useFolderId } from './hooks';
import { useListing } from './listing';
import { Tile } from './tiles';
import { plural } from './ui';
import { Viewer } from './viewer';

const id = location.pathname.split('/')[2] ?? '';

function App() {
  const [page, setPage] = useState<SharedPage | null>(null);
  const [problem, setProblem] = useState('');
  const load = useCallback(() => {
    setProblem('');
    api<SharedPage>('GET', `/shared/${id}`).then(setPage, (e: ApiError) =>
      setProblem(e.status === 400 || e.status === 404 ? 'gone' : e.message)
    );
  }, []);
  useEffect(load, [load]);

  if (problem === 'gone') return <p className="note quiet">this link does not work any more.</p>;
  if (problem) {
    return (
      <div className="note">
        <p>{problem}.</p>
        <button className="solid" onClick={load}>
          try again
        </button>
      </div>
    );
  }
  return page && <Shared page={page} />;
}

function Shared({ page }: { page: SharedPage }) {
  const inside = useFolderId();
  // A single folder needs no page around it.
  const only = page.files === 0 && page.folders.length === 1 ? page.folders[0] : undefined;
  const folder: Folder | undefined = only ?? page.folders.find((f) => f.id === inside);
  const [open, setOpen] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  const list = useListing(folder?.id ?? '', `/shared/${id}/files?folder=${folder?.id ?? ''}`, setProblem);
  const { files } = list;
  const index = files.findIndex((f) => f.id === open);

  const title = page.name || only?.name || 'shared files';
  const heading = folder && !only ? folder.name : title;
  const count = folder ? folder.files : page.files + page.folders.reduce((n, f) => n + f.files, 0);
  return (
    <>
      <main className="library shared">
        <header className="place">
          {folder && !only && (
            <button className="btn icon" aria-label={`back to ${title}`} onClick={() => goTo(null)}>
              <ChevronLeft />
            </button>
          )}
          <div>
            <h1>{heading}</h1>
            <p className="quiet">{plural(count, 'file')}</p>
          </div>
        </header>
        {!folder && page.folders.length > 0 && (
          <div className="cards">
            {page.folders.map((f) => (
              <FolderCard key={f.id} folder={f} onClick={() => goTo(f.id)} />
            ))}
          </div>
        )}
        {list.state === 'failed' && (
          <div className="note">
            <p>{problem}.</p>
            <button className="solid" onClick={() => void list.reload()}>
              try again
            </button>
          </div>
        )}
        {list.state === 'ready' && count === 0 && <p className="note quiet">nothing here right now.</p>}
        <div className="grid">
          {files.map((f) => (
            <Tile key={f.id} file={f} selected={null} onClick={() => setOpen(f.id)} />
          ))}
        </div>
        <div ref={list.end} />
      </main>
      {index >= 0 && (
        <Viewer
          files={files}
          index={index}
          saveUrl={(file) => `/s/${id}/${file.id}`}
          status=""
          onIndex={(i) => setOpen(files[i]!.id)}
          onNearEnd={() => void list.loadMore()}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
