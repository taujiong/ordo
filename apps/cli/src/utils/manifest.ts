import * as Array from 'effect/Array'
import * as Order from 'effect/Order'
import * as Record from 'effect/Record'
import * as String from 'effect/String'

import type { ManifestData } from '#/services/manifest.ts'

const DNS_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const USER_PATTERN = /^[a-z_][a-z0-9_-]{0,31}$/
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const SSH_KEY_PATTERN =
  /^(?:ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp256|ecdsa-sha2-nistp384|ecdsa-sha2-nistp521|sk-ssh-ed25519@openssh\.com|sk-ecdsa-sha2-nistp256@openssh\.com)\s+[A-Za-z0-9+/]+={0,2}(?:\s+\S.*)?$/

export interface ManifestIssue {
  readonly path: string
  readonly message: string
}

const isDnsLabel = (value: string): boolean => DNS_LABEL_PATTERN.test(value)

/** A lowercase DNS name with at least one dot, e.g. `example.com`. */
export const isValidDomain = (domain: string): boolean => {
  if (domain !== String.toLowerCase(domain)) return false
  const labels = String.split(domain, '.')
  return labels.length >= 2 && Array.every(labels, isDnsLabel)
}

/** An IANA time zone accepted by `Intl`, e.g. `UTC`. */
export const isValidTimeZone = (timeZone: string): boolean => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format()
    return true
  } catch {
    return false
  }
}

export const isNonBlank = (value: string): boolean => String.trim(value) !== ''

const isValidEmail = (value: string): boolean => EMAIL_PATTERN.test(value)

const isValidUserKey = (name: string): boolean =>
  USER_PATTERN.test(name) && !String.endsWith('-')(name)

const invalidUserKeyMessage = (name: string): string =>
  `'${name}' is not a valid user identifier; expected at most 32 lowercase letters, digits, underscores, or internal hyphens, starting with a letter or underscore`

const invalidEmailMessage = (value: string): string => `'${value}' is not a single email address`

const isSingleLine = (value: string): boolean => !/[\r\n]/.test(value)

const isValidSshPublicKey = (value: string): boolean =>
  isSingleLine(value) && SSH_KEY_PATTERN.test(String.trim(value))

const sortedEntries = <A>(
  record: Readonly<Record<string, A>>,
): ReadonlyArray<readonly [string, A]> =>
  Array.sort(
    Record.toEntries(record),
    Order.mapInput((entry: readonly [string, A]) => entry[0])(Order.String),
  )

/**
 * Checks the relationships that `manifest.json` implies but its shape cannot
 * express, so a broken reference fails while reading the manifest instead of
 * during evaluation of the generated Nix configuration:
 *
 * - `hosts.*.user.person` names a user that also owns the SSH key for deploys;
 *   `hosts.*.user.name` and `hosts.*.user.email` override the login account and
 *   contact address, and must stay valid where they are set.
 * - `users.*.authorizedUsers` entries name users whose keys are merged into
 *   `authorized_keys`.
 * - Host and user names become Nix attribute names, directory names, and
 *   account names, so they must stay path-safe identifiers.
 * - Emails feed ACME registration and mail senders, and SSH keys must be
 *   single-line OpenSSH keys or logins silently break.
 */
export const validateManifest = (manifest: ManifestData): ReadonlyArray<ManifestIssue> => {
  const issues: Array<ManifestIssue> = []
  const hosts = sortedEntries(manifest.hosts)
  const users = sortedEntries(manifest.users)
  const knownUsers = new Set(Array.map(users, ([name]) => name))

  if (hosts.length === 0) {
    issues.push({ path: 'hosts', message: 'defines no hosts, so no configuration can be rendered' })
  }

  if (users.length === 0) {
    issues.push({
      path: 'users',
      message: 'defines no users, so no host can resolve its user',
    })
  }

  for (const [name, host] of hosts) {
    if (!isDnsLabel(name)) {
      issues.push({
        path: `hosts.${name}`,
        message: `'${name}' is not a valid host identifier; expected 1-63 lowercase letters, digits, or internal hyphens`,
      })
    }

    // A manifest without users already reports that problem; repeating it for
    // every host would bury the actual cause.
    if (knownUsers.size > 0 && !knownUsers.has(host.user.person)) {
      issues.push({
        path: `hosts.${name}.user.person`,
        message: `'${host.user.person}' is not defined in users`,
      })
    }

    if (host.user.name !== undefined && !isValidUserKey(host.user.name)) {
      issues.push({
        path: `hosts.${name}.user.name`,
        message: invalidUserKeyMessage(host.user.name),
      })
    }

    if (host.user.email !== undefined && !isValidEmail(host.user.email)) {
      issues.push({
        path: `hosts.${name}.user.email`,
        message: invalidEmailMessage(host.user.email),
      })
    }
  }

  for (const [name, user] of users) {
    if (!isValidUserKey(name)) {
      issues.push({
        path: `users.${name}`,
        message: invalidUserKeyMessage(name),
      })
    }

    if (!isValidEmail(user.email)) {
      issues.push({
        path: `users.${name}.email`,
        message: invalidEmailMessage(user.email),
      })
    }

    if (!isValidSshPublicKey(user.sshPublicKey)) {
      issues.push({
        path: `users.${name}.sshPublicKey`,
        message: `'${name}' does not have a single-line OpenSSH public key with a supported type and key data`,
      })
    }

    Array.forEach(user.authorizedUsers, (authorized, index) => {
      if (knownUsers.has(authorized)) return

      issues.push({
        path: `users.${name}.authorizedUsers[${index}]`,
        message: `'${authorized}' is not defined in users`,
      })
    })
  }

  return issues
}

export const formatManifestIssues = (issues: ReadonlyArray<ManifestIssue>): string =>
  Array.join(
    Array.map(issues, (issue) => `- ${issue.path}: ${issue.message}`),
    '\n',
  )

export const manifestHostNames = (manifest: ManifestData): ReadonlyArray<string> =>
  Array.sort(Record.keys(manifest.hosts), Order.String)
