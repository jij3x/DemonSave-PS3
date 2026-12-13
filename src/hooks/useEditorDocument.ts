import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { Catalog, Request, View } from '../backend/generated';
import { BackendError } from '../backend/errors';
import type { Backend } from '../backend/interface';
import type { Dialog } from '../components/Controls';
import type { Draft } from '../components/Workspace';
import { loaded, type Status } from './status';
import { useEditQueue } from './useEditQueue';
import { useSaveValidation } from './useSaveValidation';

export function useEditorDocument(api: Backend) {
  const [data, setCatalog] = useState<Catalog>();
  const [baseline, setBaseline] = useState<View>();
  const [index, setIndex] = useState(0);
  const [status, message] = useState<Status>('Ready. Click "Open" to load a PS3 save folder.');
  const [dialog, ask] = useState<Dialog>();
  const [drafting, draft] = useState<Draft>();
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const queue = useEditQueue(api, index, message);
  const { view } = queue;
  const validation = useSaveValidation(view, data?.maxima.profile);
  const dirty =
    !!view &&
    (!!drafting || !!queue.pending || validation.dirty || view.slots.some((s) => s.dirty));

  function install(next?: View) {
    queue.replace(next);
    setBaseline(next);
    validation.reset(next);
    draft(undefined);
  }

  // The synchronous guard also covers two requests before React commits the
  // disabled controls, including native close requests during a write.
  async function run(task: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      await task();
    } catch (reason) {
      message(BackendError.from(reason));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  function open(load: Backend['openSave'] = () => api.openSave()) {
    void run(async () => {
      message('Select your PS3 save folder…');
      const [catalog, next] = await Promise.all([data ?? api.getEditorData(), load()]);
      setCatalog(catalog);
      if (!next) {
        message('Open cancelled.');
        return;
      }
      install(next);
      setIndex(0);
      message(
        loaded(next) + (api.canOverwrite === false ? ' Use Export to download changes.' : ''),
      );
    });
  }

  function close(quit?: () => void) {
    if (dialog) return;
    void run(async () => {
      const latest = await queue.flush({ closing: true });
      const discard = async () => {
        if (latest) await api.closeSave();
        install();
        message('Save closed. Click "Open" to load another PS3 save folder.');
        quit?.();
      };
      if (validation.dirty || latest?.slots.some((s) => s.dirty)) {
        ask({
          title: 'Discard Changes?',
          text: 'You have unsaved changes that will be lost.\n\nAre you sure you want to continue?',
          confirm: 'Discard',
          danger: true,
          action: () => void run(discard),
        });
      } else await discard();
    });
  }

  const quit = useEffectEvent((e: Event) => {
    if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
    close((e as CustomEvent<() => void>).detail);
  });
  const beforeUnload = useEffectEvent((e: BeforeUnloadEvent) => {
    if (dirty) e.preventDefault();
  });
  useEffect(() => {
    const progress = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail;
      if (detail !== 'Updating character') message(detail + '…');
    };
    window.addEventListener('progress-editor', progress);
    window.addEventListener('close-editor', quit);
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      window.removeEventListener('progress-editor', progress);
      window.removeEventListener('close-editor', quit);
      window.removeEventListener('beforeunload', beforeUnload);
    };
  }, []);

  function withRequest(task: (request: Request) => void | Promise<void>) {
    void run(async () => {
      const latest = await queue.flush();
      if (latest) await task(validation.validate(latest.revision));
    });
  }

  function selectSlot(next: number) {
    withRequest(() => setIndex(next));
  }

  function save() {
    withRequest(async (request) => {
      install(await api.save(request));
      message(
        request.encrypted
          ? 'Save overwritten with encrypted files.'
          : 'Save overwritten with un-encrypted files.' +
              (view?.encrypted ? ' (PARAM.PFD removed)' : ''),
      );
    });
  }

  function exportZip() {
    if (!view) return;
    const recovery = !!view.warnings.length;
    const action = (extras: string[] = []) =>
      withRequest(async (request) => {
        message(
          (await api.exportZip(request, recovery, extras)) ? 'ZIP exported.' : 'Export cancelled.',
        );
      });
    if (recovery || view.extras.length)
      ask({
        title: recovery ? 'Export a partial recovery ZIP?' : 'Export save folder?',
        text: [
          recovery && 'Unreadable files may be omitted. ' + view.warnings.join(' · '),
          'The ZIP includes game files and profile metadata. Game encryption does not protect the archive or hide your account ID.',
          !!view.extras.length &&
            'Select any extra files you want to share. Your folder stays unchanged.',
        ]
          .filter(Boolean)
          .join('\n\n'),
        files: view.extras,
        confirm: 'Export',
        action,
      });
    else action();
  }

  const { form } = validation;
  const current = view?.slots[index];
  const original = baseline?.slots[index];
  const editor =
    view && data && form && current && baseline && original
      ? {
          view,
          data,
          current,
          original,
          index,
          selectSlot,
          slotKey: index + '-' + baseline.revision,
          form,
          dirty,
          drafting,
          draft,
          edit: queue.edit,
          readOnly: api.canOverwrite === false,
          toggleEncryption() {
            form.toggleEncryption();
            message(
              form.options.encrypted
                ? 'Encryption OFF — Save/Export will produce decrypted files.'
                : 'Encryption ON — Save/Export will produce encrypted files.',
            );
          },
          close,
          save,
          exportZip,
        }
      : undefined;

  return {
    editor,
    open,
    busy,
    dialog,
    ask,
    status: typeof status === 'string' ? status : status.message,
    errorCode: typeof status === 'string' ? undefined : status.code,
  };
}

export type OpenDocument = NonNullable<ReturnType<typeof useEditorDocument>['editor']>;
