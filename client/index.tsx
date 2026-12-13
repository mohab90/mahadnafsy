import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import App from './App';
import { captureAttribution } from './lib/attribution';
import { installStaleChunkRecovery } from '../shared/staleChunkRecovery';

// The ad parameters of the page the visit landed on, before any route drops them (lib/attribution.ts).
captureAttribution();

// Reload once when a lazy chunk is gone after a new deploy (shared/staleChunkRecovery.ts).
installStaleChunkRecovery();

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {/* SW optional */});
  });
} else if (import.meta.env.DEV && 'serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations()
    .then((registrations) => registrations.forEach((registration) => registration.unregister()))
    .catch(() => {/* SW cleanup optional in dev */});
}

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
