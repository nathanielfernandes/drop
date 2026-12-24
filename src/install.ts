type InstallPrompt = Event & { prompt(): Promise<unknown> };

let prompt: InstallPrompt | null = null;
// Chrome and Android offer this once, early; settings shows the button later.
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  prompt = event as InstallPrompt;
});
window.addEventListener('appinstalled', () => (prompt = null));

export const canInstall = () => prompt !== null;
export async function install() {
  await prompt?.prompt();
  prompt = null;
}

/** iPhones have no install button, only Safari's share menu. */
export const needsHomeScreenHint =
  /iPhone|iPad/.test(navigator.userAgent) && !matchMedia('(display-mode: standalone)').matches;
