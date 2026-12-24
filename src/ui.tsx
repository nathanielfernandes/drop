import { Check } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

const COPIED_MS = 1600;
const UNITS = ['B', 'kB', 'MB', 'GB', 'TB'];

export const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export function formatSize(bytes: number): string {
  let i = 0;
  while (bytes >= 999.5 && i < UNITS.length - 1) {
    bytes /= 1000;
    i++;
  }
  return `${i && bytes < 9.95 ? bytes.toFixed(1) : Math.round(bytes)} ${UNITS[i]}`;
}

function daysAgo(date: Date): number {
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  return Math.round((midnight(new Date()) - midnight(date)) / 86_400_000);
}
const thisYear = (date: Date) => date.getFullYear() === new Date().getFullYear();

export function formatDate(time: number): string {
  const date = new Date(time);
  if (daysAgo(date) === 0) return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).toLowerCase();
  return date
    .toLocaleDateString([], { month: 'short', day: 'numeric', year: thisYear(date) ? undefined : 'numeric' })
    .toLowerCase();
}

/** The heading a file is listed under: today, yesterday, then by month. */
export function dayGroup(time: number): string {
  const date = new Date(time);
  const days = daysAgo(date);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  return date
    .toLocaleDateString([], { month: 'long', year: thisYear(date) ? undefined : 'numeric' })
    .toLowerCase();
}

export function Dialog({ label, className, status, onClose, children }: {
  label: string;
  className: string;
  /** The page's latest message, which a screen reader cannot reach while a dialog is open. */
  status: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const opened = useRef(false);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  useLayoutEffect(() => {
    // At first, or the browser picks a button. Later, when whatever had the focus is gone.
    if (!opened.current || !ref.current!.contains(document.activeElement)) ref.current!.focus();
    opened.current = true;
  });
  return (
    <dialog
      ref={ref}
      tabIndex={-1}
      className={className}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target !== ref.current) return;
        // The padding counts as the dialog too; only a click beyond its edges closes it.
        const r = ref.current.getBoundingClientRect();
        const inside = e.clientX >= r.left && e.clientX < r.right && e.clientY >= r.top && e.clientY < r.bottom;
        if (!inside) onClose();
      }}
    >
      {children}
      <p className="unseen" role="status">
        {status}
      </p>
    </dialog>
  );
}

/** Copies, and says so in place of its own label. */
export function CopyButton({ text, label, icon, className, compact }: {
  text: string;
  label: string;
  icon: ReactNode;
  className: string;
  /** Shows only the icon. */
  compact?: boolean;
}) {
  const [result, setResult] = useState('');
  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => setResult(''), COPIED_MS);
    return () => clearTimeout(timer);
  }, [result]);
  const copy = () =>
    void navigator.clipboard.writeText(text).then(
      () => setResult('copied'),
      () => setResult('not copied')
    );
  return (
    <button className={className} onClick={copy} aria-label={compact ? label : undefined} title={compact ? label : undefined}>
      {result === 'copied' ? <Check /> : icon}
      {!compact && <span aria-live="polite">{result || label}</span>}
    </button>
  );
}

/** Takes the place of the buttons it was opened from. */
export function Ask({ question, yes, onYes, onNo }: {
  question: string;
  yes: string;
  onYes: () => Promise<void>;
  onNo: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current!.focus(), []);
  return (
    <div ref={box} tabIndex={-1} className="ask" role="group" aria-label={question}>
      <p>{question}</p>
      <div>
        <button className="btn" disabled={busy} onClick={onNo}>
          keep
        </button>
        <button
          className="solid danger"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await onYes();
            onNo();
          }}
        >
          {busy ? 'one moment' : yes}
        </button>
      </div>
    </div>
  );
}
