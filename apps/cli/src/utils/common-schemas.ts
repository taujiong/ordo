import * as Array from 'effect/Array'
import * as Schema from 'effect/Schema'
import * as String from 'effect/String'

const DNS_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,10}[a-z0-9])?$/
const USER_NAME_PATTERN = /^[a-z_][a-z0-9_-]{0,11}$/
const ACCOUNT_NAME_PATTERN = /^[a-z_][a-z0-9_-]{0,31}$/
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const ED25519_SSH_KEY_PATTERN = /^ssh-ed25519\s+[A-Za-z0-9+/]+={0,2}(?:\s+\S.*)?$/

export const EmailSchema = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter((value: string) =>
      EMAIL_PATTERN.test(value) ? undefined : `'${value}' is not a single email address`,
    ),
  ),
)

export const UserNameSchema = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter((value: string) =>
      USER_NAME_PATTERN.test(value) && !String.endsWith('-')(value)
        ? undefined
        : `'${value}' is not a valid user identifier; expected at most 12 lowercase letters, digits, underscores, or internal hyphens, starting with a letter or underscore`,
    ),
  ),
)

export const AccountNameSchema = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter((value: string) =>
      ACCOUNT_NAME_PATTERN.test(value) && !String.endsWith('-')(value)
        ? undefined
        : `'${value}' is not a valid account name; expected at most 32 lowercase letters, digits, underscores, or internal hyphens, starting with a letter or underscore`,
    ),
  ),
)

export const SmtpUserSchema = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter((value: string) =>
      String.trim(value) !== '' && !/[\r\n]/.test(value)
        ? undefined
        : 'expected a non-empty single-line SMTP user name',
    ),
  ),
)

export const HostNameSchema = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter((value: string) =>
      DNS_LABEL_PATTERN.test(value)
        ? undefined
        : `'${value}' is not a valid host identifier; expected 1-12 lowercase letters, digits, or internal hyphens`,
    ),
  ),
)

export const DomainSchema = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter((value: string) => {
      if (value !== String.toLowerCase(value)) {
        return 'expected a lowercase DNS name with at least one dot'
      }

      const labels = String.split(value, '.')
      return labels.length >= 2 &&
        Array.every(labels, (label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
        ? undefined
        : 'expected a lowercase DNS name with at least one dot'
    }),
  ),
)

export const PortSchema = Schema.Int.pipe(
  Schema.check(Schema.isBetween({ minimum: 1, maximum: 65535 })),
)

/** age derives its recipient from an ed25519 key, so other SSH key types are rejected. */
export const SshPublicKeySchema = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter((value: string) =>
      !/[\r\n]/.test(value) && ED25519_SSH_KEY_PATTERN.test(String.trim(value))
        ? undefined
        : 'expected a single-line ed25519 OpenSSH public key',
    ),
  ),
)

export const TimeZoneSchema = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter((value: string) => {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: value }).format()
        return undefined
      } catch {
        return 'expected an IANA time zone'
      }
    }),
  ),
)
