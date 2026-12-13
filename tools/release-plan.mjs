// Decide before building any platform, on a runner with read-only permissions.
export function releasePlan(
  version,
  { GITHUB_EVENT_NAME: event, GITHUB_REF: ref, RELEASE_MODE: mode },
) {
  if (!version || /[\r\n]/.test(version)) throw Error('Missing or invalid application version');

  const tag = 'refs/tags/v' + version;
  const manual = event === 'workflow_dispatch';
  if (event !== 'push' && !manual) throw Error('Unexpected release event');
  if (manual && mode !== 'test' && mode !== 'release') throw Error('Unknown release mode');

  // A manual test can stage branch builds. All tags must match exactly,
  // including the v prefix. Only a push or an explicit release can draft.
  const draft = event === 'push' || mode === 'release';
  if (ref !== tag && (draft || !ref?.startsWith('refs/heads/'))) {
    throw Error('Expected the matching tag v' + version + '. Use test mode for a branch build.');
  }
  return { version, draft };
}

if (import.meta.main) {
  const { version, draft } = releasePlan(process.argv[2], process.env);
  console.log('version=' + version);
  console.log('draft=' + draft);
}
