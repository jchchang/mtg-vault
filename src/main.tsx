import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import './styles.css';

// Offline support + "Add to Home Screen". With registerType 'autoUpdate', a new version downloads in the background
// and the page reloads itself once it takes over. A hash-routed app never navigates, so the browser would otherwise
// only look for updates on a full reload: check whenever the app is opened or brought back to the foreground,
// and hourly while it stays open.
registerSW({
  immediate: true,
  onRegisteredSW(_url, registration) {
    if (!registration) return;
    const check = () => {
      if (navigator.onLine) registration.update().catch(() => undefined);
    };
    // a cold start from the home screen fires no visibilitychange: check right away too
    check();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') check();
    });
    setInterval(check, 60 * 60 * 1000);
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
