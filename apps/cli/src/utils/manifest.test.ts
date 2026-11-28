import { expect, it } from '@effect/vitest'
import * as Array from 'effect/Array'

import type { ManifestData } from '#/services/manifest.ts'
import { validManifest } from '#/test-support.ts'
import { formatManifestIssues, validateManifest } from '#/utils/manifest.ts'

const SSH_KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMaIWaegRfx09o2N4ZRoLU35YiFdUuMtQZASqoj4UJub alice@example.com'

const manifest = (
  overrides: {
    readonly hosts?: ManifestData['hosts']
    readonly users?: ManifestData['users']
  } = {},
): ManifestData => ({
  ...validManifest,
  hosts: overrides.hosts ?? validManifest.hosts,
  users: overrides.users ?? validManifest.users,
})

const issuePaths = (data: ManifestData): ReadonlyArray<string> =>
  Array.map(validateManifest(data), (issue) => issue.path)

it('accepts the current manifest shape', () => {
  expect(validateManifest(manifest())).toEqual([])
})

it('reports a manifest without hosts', () => {
  expect(issuePaths(manifest({ hosts: {} }))).toEqual(['hosts'])
})

it('reports a manifest without users instead of one issue per host', () => {
  expect(issuePaths(manifest({ users: {} }))).toEqual(['users'])
})

it('reports host keys that are not DNS labels', () => {
  const hosts: ManifestData['hosts'] = {
    UPPERCASE: { system: 'x86_64-linux', user: { person: 'alice' } },
  }

  expect(issuePaths(manifest({ hosts }))).toEqual(['hosts.UPPERCASE'])
})

it('reports user keys that are not portable account names', () => {
  const cases: ReadonlyArray<readonly [string, string]> = [
    ['uppercase', 'Alice'],
    ['trailing hyphen', 'alice-'],
  ]

  for (const [label, name] of cases) {
    const users: ManifestData['users'] = {
      [name]: { email: 'alice@example.com', sshPublicKey: SSH_KEY, authorizedUsers: [] },
    }
    const hosts: ManifestData['hosts'] = {
      'intel-nixos': { system: 'x86_64-linux', user: { person: name } },
    }

    expect(issuePaths(manifest({ hosts, users })), label).toEqual([`users.${name}`])
  }
})

it('reports users without a single valid email address', () => {
  const users: ManifestData['users'] = {
    alice: { email: 'not-an-email', sshPublicKey: SSH_KEY, authorizedUsers: [] },
  }
  const hosts: ManifestData['hosts'] = {
    'intel-nixos': { system: 'x86_64-linux', user: { person: 'alice' } },
  }

  expect(issuePaths(manifest({ hosts, users }))).toEqual(['users.alice.email'])
})

it('reports sshPublicKey values that are not single-line OpenSSH keys', () => {
  const keys = [
    'ssh-ed25519',
    'ssh-dss AAAAB3NzaC1kc3MAAACBAP',
    'ssh-ed25519 not-base64!',
    `ssh-ed25519 AAAA\nssh-ed25519 BBBB`,
  ]

  for (const sshPublicKey of keys) {
    const users: ManifestData['users'] = {
      alice: { email: 'alice@example.com', sshPublicKey, authorizedUsers: [] },
    }
    const hosts: ManifestData['hosts'] = {
      'intel-nixos': { system: 'x86_64-linux', user: { person: 'alice' } },
    }

    expect(issuePaths(manifest({ hosts, users })), sshPublicKey).toEqual([
      'users.alice.sshPublicKey',
    ])
  }
})

it('reports user.person references that are not defined in users', () => {
  const hosts: ManifestData['hosts'] = {
    'intel-nixos': { system: 'x86_64-linux', user: { person: 'nobody' } },
  }

  expect(issuePaths(manifest({ hosts }))).toEqual(['hosts.intel-nixos.user.person'])
})

it('reports host account names that are not portable account names', () => {
  const hosts: ManifestData['hosts'] = {
    'intel-nixos': { system: 'x86_64-linux', user: { person: 'alice', name: 'Alice' } },
  }

  expect(issuePaths(manifest({ hosts }))).toEqual(['hosts.intel-nixos.user.name'])
})

it('reports host email overrides that are not a single email address', () => {
  const hosts: ManifestData['hosts'] = {
    'm1-mac': {
      system: 'aarch64-darwin',
      user: { person: 'alice', name: 'alice', email: 'not-an-email' },
    },
  }

  expect(issuePaths(manifest({ hosts }))).toEqual(['hosts.m1-mac.user.email'])
})

it('reports authorizedUsers entries that are not defined in users', () => {
  const users: ManifestData['users'] = {
    alice: {
      email: 'alice@example.com',
      sshPublicKey: SSH_KEY,
      authorizedUsers: ['nobody'],
    },
  }
  const hosts: ManifestData['hosts'] = {
    'intel-nixos': { system: 'x86_64-linux', user: { person: 'alice' } },
  }

  expect(issuePaths(manifest({ hosts, users }))).toEqual(['users.alice.authorizedUsers[0]'])
})

it('reports issues in name order', () => {
  const hosts: ManifestData['hosts'] = {
    nas: { system: 'x86_64-linux', user: { person: 'nobody' } },
    'intel-nixos': { system: 'x86_64-linux', user: { person: 'nobody' } },
  }

  expect(issuePaths(manifest({ hosts }))).toEqual([
    'hosts.intel-nixos.user.person',
    'hosts.nas.user.person',
  ])
})

it('formats one issue per line', () => {
  const hosts: ManifestData['hosts'] = {
    'intel-nixos': { system: 'x86_64-linux', user: { person: 'nobody' } },
  }

  expect(formatManifestIssues(validateManifest(manifest({ hosts })))).toBe(
    "- hosts.intel-nixos.user.person: 'nobody' is not defined in users",
  )
  expect(formatManifestIssues([])).toBe('')
})
