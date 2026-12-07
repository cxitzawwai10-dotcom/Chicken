import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { AppErrorBoundary } from './components/AppErrorBoundary.tsx';
import { LocalSessionProvider } from './contexts/LocalSessionContext.tsx';
import { installViewportZoomLock } from './core/viewportZoomLock.ts';
import './index.css';

installViewportZoomLock();

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary>
    <LocalSessionProvider>
      <App />
    </LocalSessionProvider>
  </AppErrorBoundary>
);
