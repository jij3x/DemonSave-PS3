// @vitest-environment node
import { releasePlan } from '../../tools/release-plan.mjs';
import { expect, it } from 'vitest';

it.each([
  ['push', 'refs/tags/v1.2.3', '', 'draft'],
  ['workflow_dispatch', 'refs/tags/v1.2.3', 'test', 'stage'],
  ['workflow_dispatch', 'refs/tags/v1.2.3', 'release', 'draft'],
  ['workflow_dispatch', 'refs/heads/main', 'test', 'stage'],
  ['workflow_dispatch', 'refs/heads/main', 'release', 'reject'],
  ['push', 'refs/heads/v1.2.3', '', 'reject'],
  ['push', 'refs/tags/v1.2.4', '', 'reject'],
  ['workflow_dispatch', 'refs/tags/1.2.3', 'release', 'reject'],
  ['workflow_dispatch', 'refs/tags/v1.2.3', '', 'reject'],
  ['pull_request', 'refs/tags/v1.2.3', 'release', 'reject'],
])('release plan for %s on %s with mode "%s" should %s', (event, ref, mode, expected) => {
  const plan = () =>
    releasePlan('1.2.3', { GITHUB_EVENT_NAME: event, GITHUB_REF: ref, RELEASE_MODE: mode });
  if (expected === 'reject') expect(plan).toThrow();
  else expect(plan()).toEqual({ version: '1.2.3', draft: expected === 'draft' });
});
