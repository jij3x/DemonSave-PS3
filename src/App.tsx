import type { ComponentType } from 'react';
import { createPortal } from 'react-dom';
import { version } from '../package.json';
import type { Backend } from './backend/interface';
import { Icon, Modal, useTooltips } from './components/Controls';
import { Workspace } from './components/Workspace';
import { Toolbar } from './components/Toolbar';
import { useEditorDocument } from './hooks/useEditorDocument';

export interface LandingProps {
  busy: boolean;
  open(load?: Backend['openSave']): void;
}

export function App({ api, Landing }: { api: Backend; Landing?: ComponentType<LandingProps> }) {
  useTooltips();
  const { editor, open, busy, dialog, ask, status, errorCode } = useEditorDocument(api);
  return (
    <>
      <header>
        <h1>
          DemonSave PS3<span className="app-version">v{version}</span>
        </h1>
        <div className="status-container">
          <div
            id="status"
            role="status"
            className="status"
            aria-live="polite"
            data-error-code={errorCode}
            data-tooltip={status}
            data-tooltip-if-truncated="true"
          >
            {status}
          </div>
        </div>
      </header>
      {editor ? (
        <>
          <Toolbar editor={editor} busy={busy} inert={!!dialog} />
          <div id="contentArea" className="loaded" inert={busy || !!dialog}>
            <Workspace
              data={editor.data}
              model={editor.current.character}
              original={editor.original.character}
              edit={editor.edit}
              ask={ask}
              onDraft={editor.draft}
              drafting={editor.drafting}
              slotKey={editor.slotKey}
            />
          </div>
        </>
      ) : (
        <div id="landingPage" className="landing-page">
          {Landing ? (
            <Landing busy={busy} open={open} />
          ) : (
            <button id="btnOpen" disabled={busy} onClick={() => open()}>
              <Icon name="open" />
              Open
            </button>
          )}
        </div>
      )}
      {dialog &&
        createPortal(<Modal dialog={dialog} close={() => ask(undefined)} />, document.body)}
    </>
  );
}
