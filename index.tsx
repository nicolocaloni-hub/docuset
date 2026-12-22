import React, { Suspense, lazy } from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';

// Link personale del modulo: /m/<token di 24 caratteri>, aperto senza login.
// Chi compila dal telefono scarica solo il modulo, non tutta l'app.
const formToken = window.location.pathname.match(/^\/m\/([A-Za-z0-9_-]{24})\/?$/)?.[1];
const App = lazy(() => import('./App'));
const PublicForm = lazy(() => import('./views/PublicForm'));

// Dopo una pubblicazione i file vecchi non esistono più: ricarica una volta sola.
window.addEventListener('vite:preloadError', event => {
  if (Date.now() - Number(sessionStorage.getItem('docuset_reload') || 0) < 30_000) return;
  sessionStorage.setItem('docuset_reload', String(Date.now()));
  event.preventDefault();
  window.location.reload();
});

class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: unknown) { console.error('DocuSet', error); }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main role="alert" className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 px-5">
        <h1 className="font-display text-3xl">Qualcosa si è rotto</h1>
        <p className="text-ink-soft">I dati già salvati non sono stati toccati. Controlla la connessione e ricarica la pagina.</p>
        <button type="button" onClick={() => window.location.reload()} className="min-h-11 rounded-[3px] bg-ink px-4 text-paper">Ricarica</button>
      </main>
    );
  }
}

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Could not find root element to mount to');

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <ErrorBoundary>
      <Suspense fallback={<p role="status" className="flex min-h-dvh items-center justify-center text-ink-soft">Caricamento…</p>}>
        {formToken ? <PublicForm token={formToken} /> : <App />}
      </Suspense>
    </ErrorBoundary>
  </React.StrictMode>,
);
