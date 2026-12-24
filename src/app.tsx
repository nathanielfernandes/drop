import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { onSignedOut } from './api';
import { Library } from './library';
import { SignIn } from './signin';
import './style.css';

function App() {
  // A setup link asks for a passkey even where someone is signed in already.
  const [signedIn, setSignedIn] = useState(() => !location.hash.startsWith('#invite='));
  useEffect(() => onSignedOut(() => setSignedIn(false)), []);
  return signedIn ? <Library onSignedOut={() => setSignedIn(false)} /> : <SignIn onDone={() => setSignedIn(true)} />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
if ('serviceWorker' in navigator) void navigator.serviceWorker.register('/sw.js');
