import { createRoot } from 'react-dom/client';
import { desktop } from './tauri';
import { App } from '../App';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { listen } from '@tauri-apps/api/event';
import { isTauri } from '@tauri-apps/api/core';
import '../style.css';
if (isTauri()) {
  const win = getCurrentWindow();
  void win.onCloseRequested((e) => {
    e.preventDefault();
    window.dispatchEvent(new CustomEvent('close-editor', { detail: () => win.destroy() }));
  });
  void listen<string>('editor-progress', (e) =>
    window.dispatchEvent(new CustomEvent('progress-editor', { detail: e.payload })),
  );
}
createRoot(document.getElementById('app')!).render(<App api={desktop} />);
