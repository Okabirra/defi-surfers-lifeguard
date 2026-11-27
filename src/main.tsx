import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { AppProvider } from './state';
import { SolanaProvider } from './solState';
import './styles/global.css';

// Proteção contra clickjacking: se a app for carregada dentro de um iframe, recusa-se a funcionar.
if (window.top !== window.self) {
  document.body.textContent = 'Por segurança, a DeFi Surfers Lifeguard não funciona dentro de iframes.';
} else {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <AppProvider>
        <SolanaProvider>
          <App />
        </SolanaProvider>
      </AppProvider>
    </StrictMode>,
  );
}
