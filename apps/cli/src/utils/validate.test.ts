import { expect, it } from '@effect/vitest'

import { ManifestInvalid, ManifestUnreadable } from '#/services/manifest.ts'
import { WorkspaceNotFound } from '#/services/workspace.ts'
import {
  formatValidationIssues,
  issuesFromManifestError,
  unknownHostMessage,
} from '#/utils/validate.ts'

it('formats issues with and without a path', () => {
  expect(
    formatValidationIssues([
      { code: 'manifest-invalid', message: 'schema failure' },
      { code: 'manifest-invalid', path: 'hosts.intel-nixos', message: 'relation failure' },
      {
        code: 'missing-file',
        path: '/repo/config/hosts/intel-nixos/default.nix',
        message: 'missing',
      },
    ]),
  ).toBe(
    '- schema failure\n- hosts.intel-nixos: relation failure\n- /repo/config/hosts/intel-nixos/default.nix: missing',
  )
})

it('formats an unknown host message with the known hosts', () => {
  expect(unknownHostMessage(['intel-nixos', 'm1-mac'])('sneaky')).toBe(
    "Host 'sneaky' is not in config/manifest.json. Known hosts: intel-nixos, m1-mac.",
  )
})

it('reuses structured manifest issues', () => {
  const issues = [
    {
      code: 'manifest-invalid' as const,
      path: 'hosts.intel-nixos.user.person',
      message: "'nobody' is not defined in users",
    },
  ]
  const failure = ManifestInvalid.make({
    path: '/repo/config/manifest.json',
    reason: 'boom',
    issues,
  })

  expect(issuesFromManifestError(failure)).toEqual(issues)
})

it('falls back to the manifest reason when issues are empty', () => {
  const failure = ManifestInvalid.make({
    path: '/repo/config/manifest.json',
    reason: 'boom',
    issues: [],
  })

  expect(issuesFromManifestError(failure)).toEqual([
    { code: 'manifest-invalid', path: '/repo/config/manifest.json', message: 'boom' },
  ])
})

it('maps unreadable manifests', () => {
  const failure = ManifestUnreadable.make({
    path: '/repo/config/manifest.json',
    cause: new Error('boom'),
  })

  expect(issuesFromManifestError(failure)).toEqual([
    {
      code: 'manifest-unreadable',
      path: '/repo/config/manifest.json',
      message: 'Failed to read the manifest at /repo/config/manifest.json:\n  boom',
    },
  ])
})

it('maps workspace failures', () => {
  const failure = WorkspaceNotFound.make({ from: '/repo', cause: new Error('boom') })

  expect(issuesFromManifestError(failure)).toEqual([
    {
      code: 'workspace-not-found',
      message: 'Failed to resolve the workspace root from /repo:\n  boom',
    },
  ])
})
