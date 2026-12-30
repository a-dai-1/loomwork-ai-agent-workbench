import { useEffect } from 'react';
import { AppHeader } from '@/components/AppHeader';
import ChatPage from '@/pages/ChatPage';

export default function App() {
  useEffect(() => {
    document.title = 'LoomWork';
  }, []);

  return (
    <div className="app-shell">
      <AppHeader />
      <main className="app-main">
        <ChatPage />
      </main>
    </div>
  );
}
