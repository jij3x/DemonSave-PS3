import { useCallback, useRef, useState } from 'react';
import { BackendError } from '../backend/errors';
import type { Edit, View } from '../backend/generated';
import type { Backend } from '../backend/interface';
import { loaded, type Status } from './status';

export function useEditQueue(api: Backend, index: number, notify: (status: Status) => void) {
  const [view, setView] = useState<View>();
  const [pending, setPending] = useState(0);
  const latest = useRef<View | undefined>(undefined);
  const rejected = useRef<BackendError | undefined>(undefined);
  const tail = useRef(Promise.resolve(true));
  const id = view?.slots[index]?.id;

  const replace = useCallback((next?: View) => {
    latest.current = next;
    rejected.current = undefined;
    setView(next);
  }, []);

  // Capture the slot at submission, but read the accepted revision only when
  // this command reaches the front of the queue. React may still be rendering.
  const edit = useCallback(
    (action: Edit | Edit[]) => {
      setPending((n) => n + 1);
      tail.current = tail.current.then(async () => {
        try {
          const previous = latest.current;
          if (!previous || id === undefined) throw new BackendError('noDocument', 'No save open');
          const { revision, slot } = await api.applyEdits(
            previous.revision,
            id,
            Array.isArray(action) ? action : [action],
          );
          if (slot.id !== id || revision !== previous.revision + 1) {
            throw new BackendError('staleRevision', 'Unexpected edit reply. Reopen the save.');
          }
          const next = {
            ...previous,
            revision,
            slots: previous.slots.map((s) => (s.id === id ? slot : s)),
          };
          if (rejected.current) notify(loaded(next));
          replace(next);
          return true;
        } catch (reason) {
          rejected.current = BackendError.from(reason);
          notify(rejected.current);
          return false;
        } finally {
          setPending((n) => n - 1);
        }
      });
      return tail.current;
    },
    [api, id, notify, replace],
  );

  async function flush(options?: { closing: boolean }) {
    await tail.current;
    // A failed blur must block the triggering Save, Export or slot switch.
    // The rejected value has reverted, so a later explicit retry can proceed.
    if (rejected.current && !options?.closing) {
      const error = rejected.current;
      rejected.current = undefined;
      throw error;
    }
    return latest.current;
  }

  return { view, pending, replace, edit, flush };
}
