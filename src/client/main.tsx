import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { ToastProvider } from './components/Toast';
import { initI18n } from './lib/i18n';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/layout.css';
import './styles/login.css';
import './styles/chat.css';
import './styles/pages.css';

async function bootstrap(): Promise<void> {
  await initI18n();
  const container = document.getElementById('root');
  if (!container) throw new Error('Root element not found');
  createRoot(container).render(
    <StrictMode>
      <ToastProvider>
        <App />
      </ToastProvider>
    </StrictMode>,
  );
}

void bootstrap().catch((error: unknown) => {
  console.error('Failed to start LoomWork:', error);
  const container = document.getElementById('root');
  if (container) {
    container.textContent = 'LoomWork could not start. Check the console for details.';
  }
});
