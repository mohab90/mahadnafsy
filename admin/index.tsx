import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import App from './App';
import { installMobileTables } from './lib/mobileTables';
import { capturePreviewFromUrl, installPreviewFetch } from './lib/previewMode';
import { installStaleChunkRecovery } from '../shared/staleChunkRecovery';

// A preview tab (the owner reading the panel as an employee) arrives with ?preview=<staff id>: take it before the next lines strip the query.
capturePreviewFromUrl();
installPreviewFetch();

// Fix malformed URLs like /?#/dashboard → /#/dashboard
// These can appear when Apache redirects clean up empty query strings
if (window.location.search && window.location.hash) {
  window.location.replace(window.location.origin + window.location.pathname + window.location.hash);
}

// Reload once when a lazy chunk is gone after a new deploy (shared/staleChunkRecovery.ts).
installStaleChunkRecovery();

installMobileTables();
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
