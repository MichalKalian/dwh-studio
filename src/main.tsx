import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App.tsx';
import { ErrorBoundary } from './ui/ErrorBoundary.tsx';
import { applyLanguage, applyTheme } from './ui/prefs.ts';
import './ui/styles.css';

// Before the first render, so the page does not flash in the wrong theme.
applyTheme();
applyLanguage();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
