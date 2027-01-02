import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { LoadErrorBoundary } from './components/LoadError';
import './styles.css';
import './shell.css';
import './summary.css';
import './report.css';
import './review.css';
import './sections.css';
import './touch.css';
import { watchTableCards } from './tableCards';
import { initTheme } from './theme';

initTheme();
// The start-up check in index.html stops watching once the app's main file has run.
(window as Window & { arzuStarted?: boolean }).arzuStarted = true;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LoadErrorBoundary>
      <App />
    </LoadErrorBoundary>
  </StrictMode>,
);

watchTableCards();

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => { void navigator.serviceWorker.register('/sw.js'); });
}
