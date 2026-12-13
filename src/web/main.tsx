import { createRoot } from 'react-dom/client';
import { App } from '../App';
import '../style.css';
import { browser } from './browser';
import { DropZone } from './DropZone';

createRoot(document.getElementById('app')!).render(
  <App api={browser} Landing={window.showDirectoryPicker ? undefined : DropZone} />,
);
