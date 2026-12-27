import { Link, X } from 'lucide-react';
import { useState } from 'react';
import { encode } from 'uqr';
import type { Settings } from '../shared/api';
import { api } from './api';
import { canConvert } from './convert';
import { canInstall, install, needsHomeScreenHint } from './install';
import { QUALITIES, keepsLocation, keepsMov, mp4Quality, type Quality } from './prefs';
import { Ask, CopyButton, Dialog, formatDate, formatSize, plural } from './ui';

function Qr({ text }: { text: string }) {
  const { data, size } = encode(text, { border: 3 });
  const path = data.flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : ''))).join('');
  return (
    <svg className="qr" viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" role="img" aria-label="QR code">
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}

export function SettingsDialog({ settings, shares, status, reload, say, onShares, onClose, onSignedOut }: {
  settings: Settings;
  /** How many links are live. */
  shares: number;
  status: string;
  reload: () => Promise<void>;
  say: (text: string) => void;
  onShares: () => void;
  onClose: () => void;
  onSignedOut: () => void;
}) {
  const [strip, setStrip] = useState(() => !keepsLocation.get());
  const [convert, setConvert] = useState(() => !keepsMov.get());
  const [quality, setQuality] = useState(mp4Quality.get);
  const [invite, setInvite] = useState('');
  const [removing, setRemoving] = useState('');
  const attempt = async (work: () => Promise<void>) => {
    try {
      await work();
    } catch (error) {
      say((error as Error).message);
    }
  };

  return (
    <Dialog label="settings" className="sheet" status={status} onClose={onClose}>
      <header>
        <div>
          <h2>settings</h2>
          <p className="quiet">
            {plural(settings.files, 'file')}, {formatSize(settings.bytes)}
          </p>
        </div>
        <button className="btn icon" aria-label="close" onClick={onClose}>
          <X />
        </button>
      </header>

      <section>
        <button className="wide" onClick={onShares}>
          {shares ? plural(shares, 'shared link') : 'shared links'}
        </button>
      </section>

      <section>
        <label className="line">
          <span>
            remove location from photos
            <small>jpeg and heic, before they upload. videos keep theirs.</small>
          </span>
          <input
            type="checkbox"
            role="switch"
            checked={strip}
            onChange={(e) => {
              setStrip(e.target.checked);
              keepsLocation.set(!e.target.checked);
            }}
          />
        </label>
      </section>

      {canConvert && (
        <section>
          <label className="line">
            <span>
              convert mov to mp4
              <small>before they upload, so they play anywhere. this removes their location too.</small>
            </span>
            <input
              type="checkbox"
              role="switch"
              checked={convert}
              onChange={(e) => {
                setConvert(e.target.checked);
                keepsMov.set(!e.target.checked);
              }}
            />
          </label>
          {convert && (
            <div className="choices" role="radiogroup" aria-label="mp4 quality">
              {(Object.keys(QUALITIES) as Quality[]).map((q) => (
                <label key={q}>
                  <input
                    type="radio"
                    name="quality"
                    checked={quality === q}
                    onChange={() => {
                      setQuality(q);
                      mp4Quality.set(q);
                    }}
                  />
                  <span>
                    {q}
                    <small>{QUALITIES[q]}</small>
                  </span>
                </label>
              ))}
            </div>
          )}
        </section>
      )}

      <section>
        <h3>devices</h3>
        <ul>
          {settings.devices.map((d) => (
            <li key={d.id} className="line">
              {removing === d.id ? (
                <Ask
                  question={`remove ${d.label}? it gets signed out.`}
                  yes="remove"
                  onYes={() =>
                    attempt(async () => {
                      await api('DELETE', `/devices/${encodeURIComponent(d.id)}`);
                      // The server cancels open invites along with the device.
                      setInvite('');
                      await reload();
                    })
                  }
                  onNo={() => setRemoving('')}
                />
              ) : (
                <>
                  <span>
                    {d.label}
                    <small>{d.current ? 'this passkey is in use here' : `last used ${formatDate(d.usedAt)}`}</small>
                  </span>
                  {!d.current && (
                    <button className="btn" onClick={() => setRemoving(d.id)}>
                      remove
                    </button>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
        {invite ? (
          <div className="invite">
            <Qr text={invite} />
            <p>scan this with the other device.</p>
            <small>works once, for 10 minutes.</small>
            <CopyButton className="btn" text={invite} label="copy link instead" icon={<Link />} />
          </div>
        ) : (
          <button
            className="wide"
            onClick={() => attempt(async () => setInvite((await api<{ url: string }>('POST', '/invites')).url))}
          >
            add a device
          </button>
        )}
      </section>

      {canInstall() && (
        <section>
          <button className="wide" onClick={() => void install()}>
            install as an app
          </button>
        </section>
      )}
      {!canInstall() && needsHomeScreenHint && (
        <section>
          <h3>install</h3>
          <p>in safari, tap share, then "add to home screen".</p>
        </section>
      )}

      <section className="pair">
        <button className="wide" onClick={() => attempt(async () => api('POST', '/logout').then(onSignedOut))}>
          sign out
        </button>
        <button
          className="wide"
          onClick={() =>
            attempt(async () => {
              await api('POST', '/logout-others');
              setInvite('');
              say('signed out everywhere else');
            })
          }
        >
          sign out others
        </button>
      </section>
    </Dialog>
  );
}
