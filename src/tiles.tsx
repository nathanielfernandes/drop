import { Check, Link, Play, RotateCw, X } from 'lucide-react';
import type { MouseEvent } from 'react';
import type { FileItem } from '../shared/api';
import { useHold } from './hooks';
import { KindIcon } from './kind';
import { CopyButton, formatSize } from './ui';
import * as uploader from './uploads';

export function Tile({ file, selected, onClick, onHold = () => {} }: {
  file: FileItem;
  /** Null when files are not being selected. */
  selected: boolean | null;
  onClick: (e: MouseEvent) => void;
  onHold?: () => void;
}) {
  const hold = useHold(onHold);
  return (
    <div className="tile">
      <button
        className="face"
        aria-label={file.name}
        title={file.name}
        aria-pressed={selected ?? undefined}
        onClick={onClick}
        {...hold}
      >
        {file.thumbUrl ? (
          <img src={file.thumbUrl} alt="" loading="lazy" decoding="async" />
        ) : (
          <span className="plain">
            <KindIcon name={file.name} type={file.type} />
            <span className="name">{file.name}</span>
            <small>{formatSize(file.size)}</small>
          </span>
        )}
      </button>
      {file.thumbUrl && file.type.startsWith('video/') && <Play className="play" aria-hidden />}
      {selected !== null && <span className={selected ? 'mark on' : 'mark'}>{selected && <Check />}</span>}
      {selected === null && <CopyButton compact className="quick" text={file.url} label="copy link" icon={<Link />} />}
    </div>
  );
}

export function UploadTile({ upload, say }: { upload: uploader.Upload; say: (text: string) => void }) {
  const { id, name, size, sent, state, converted = 0, error, preview } = upload;
  const part = state === 'copying' ? 1 : state === 'converting' ? converted : size ? sent / size : 0;
  const percent = `${Math.floor(part * 100)}%`;
  const status = {
    waiting: 'waiting',
    converting: `to mp4, ${percent}`,
    sending: percent,
    copying: 'finishing',
    failed: error
  }[state];
  return (
    <div className={`tile sending ${state}`} title={name}>
      {preview ? (
        <img src={preview} alt="" />
      ) : (
        <span className="plain">
          <KindIcon name={name} type="" />
          <span className="name">{name}</span>
        </span>
      )}
      <span className="status">
        <span>{status}</span>
        {state === 'failed' && (
          <button className="btn icon" aria-label={`retry ${name}`} onClick={() => uploader.retry(id)}>
            <RotateCw />
          </button>
        )}
        <button
          className="btn icon"
          aria-label={`cancel ${name}`}
          onClick={() => uploader.cancel(id).catch((e: Error) => say(e.message))}
        >
          <X />
        </button>
      </span>
      <progress aria-label={name} max={1} value={part} />
    </div>
  );
}
