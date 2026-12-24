import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { useState } from 'react';
import { api } from './api';

const inviteCode = () => new URLSearchParams(location.hash.slice(1)).get('invite');
const dropInvite = () => history.replaceState(null, '', location.pathname + location.search);

function explain(error: unknown): string {
  if (!(error instanceof Error)) return 'something went wrong';
  if (error.name === 'InvalidStateError') return 'this device already has a passkey, just sign in';
  if (error.name === 'NotAllowedError') return 'cancelled, try again';
  return error.message;
}

export function SignIn({ onDone }: { onDone: () => void }) {
  const [invite, setInvite] = useState(inviteCode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function attempt(work: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await work();
      dropInvite();
      onDone();
    } catch (e) {
      if (e instanceof Error && e.name === 'InvalidStateError') {
        dropInvite();
        setInvite(null);
      }
      setError(explain(e));
      setBusy(false);
    }
  }
  const signIn = () =>
    attempt(async () => {
      const optionsJSON = await api<Parameters<typeof startAuthentication>[0]['optionsJSON']>(
        'POST',
        '/auth/login/options'
      );
      await api('POST', '/auth/login', { response: await startAuthentication({ optionsJSON }) });
    });
  const register = () =>
    attempt(async () => {
      const optionsJSON = await api<Parameters<typeof startRegistration>[0]['optionsJSON']>(
        'POST',
        '/auth/register/options',
        { invite }
      );
      await api('POST', '/auth/register', { invite, response: await startRegistration({ optionsJSON }) });
    });

  return (
    <main className="signin">
      <img src="/icon.svg" alt="" width="72" height="72" />
      <h1>
        <span className="quiet">~/</span>drop
      </h1>
      {invite && <p className="quiet">set up this device with face id, a fingerprint, or its lock code.</p>}
      <button className="solid" disabled={busy} onClick={invite ? register : signIn}>
        {invite ? 'create passkey' : 'sign in'}
      </button>
      {invite && (
        <button className="btn" disabled={busy} onClick={signIn}>
          i already have one
        </button>
      )}
      <p className="error" role="alert">
        {error}
      </p>
    </main>
  );
}
