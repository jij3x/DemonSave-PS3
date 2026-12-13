import { useState } from 'react';
import type { Request, View } from '../backend/generated';
import { BackendError } from '../backend/errors';

type Options = Omit<Request, 'revision'>;

// Folder options stay local until Save. Always take the revision from the
// drained edit queue, never from the render that started an operation.
export function useSaveValidation(view?: View, profileMax?: number) {
  const [options, setOptions] = useState<Options>();
  const [profileBlank, setProfileBlank] = useState(false);

  function reset(next?: View) {
    setOptions(next && { account: next.account, encrypted: next.encrypted, profile: next.profile });
    setProfileBlank(false);
  }

  function update(fields: Partial<Options>) {
    setOptions((current) => current && { ...current, ...fields });
  }

  function setProfile(value: string) {
    setProfileBlank(value === '');
    if (value !== '') update({ profile: Number(value) });
  }

  function validate(revision: number): Request {
    if (!options) throw new BackendError('noDocument', 'No save open');
    const { account, profile } = options;
    if (account && !/^[0-9a-fA-F]{32}$/.test(account.trim())) {
      throw new BackendError(
        'invalidEdit',
        'Validation failed — Account ID must be 32 hex characters (0-9, A-F) or empty.',
      );
    }
    if (
      profileMax !== undefined &&
      (!Number.isInteger(profile) || profile < 0 || profile > profileMax)
    ) {
      throw new BackendError(
        'invalidEdit',
        `Profile must be an integer between 0 and ${profileMax}.`,
      );
    }
    return { ...options, account: account?.trim() ?? null, revision };
  }

  const mismatch = options?.encrypted !== view?.encrypted;
  const dirty =
    mismatch || options?.profile !== view?.profile || options?.account !== view?.account;
  const form = options && {
    options,
    mismatch,
    profileValue: profileBlank ? '' : options.profile,
    setProfile,
    finishProfile: () => setProfileBlank(false),
    setAccount: (account: string) => update({ account }),
    toggleEncryption: () => update({ encrypted: !options.encrypted }),
  };
  return { form, reset, validate, dirty };
}
