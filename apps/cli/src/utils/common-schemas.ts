import * as Array from 'effect/Array'
import * as Option from 'effect/Option'
import * as Schema from 'effect/Schema'
import * as String from 'effect/String'

const DNS_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,10}[a-z0-9])?$/
const USER_NAME_PATTERN = /^[a-z_][a-z0-9_-]{0,11}$/
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const ED25519_SSH_KEY_PATTERN = /^ssh-ed25519\s+[A-Za-z0-9+/]+={0,2}(?:\s+\S.*)?$/
const AGE_RECIPIENT_PATTERN = /^age1[02-9ac-hj-np-z]{58}$/
const BECH32_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'
const BECH32_GENERATOR = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3]
// Bech32 HRP expansion for "age": high bits, separator, low bits.
const AGE_HRP_EXPANDED = [3, 3, 3, 0, 1, 7, 5]

const bech32Polymod = (values: ReadonlyArray<number>): number => {
  let checksum = 1

  for (const value of values) {
    const top = checksum >>> 25
    checksum = ((checksum & 0x1ffffff) << 5) ^ value

    for (const [index, generator] of BECH32_GENERATOR.entries()) {
      if (((top >>> index) & 1) === 1) {
        checksum ^= generator
      }
    }
  }

  return checksum >>> 0
}

const isAgeRecipient = (value: string): boolean => {
  if (!AGE_RECIPIENT_PATTERN.test(value)) {
    return false
  }

  const data = Array.map(String.split('')(String.slice('age1'.length)(value)), (char) =>
    Option.getOrThrow(String.indexOf(char)(BECH32_CHARSET)),
  )

  return bech32Polymod([...AGE_HRP_EXPANDED, ...data]) === 1
}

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
export const Ed25519SshPublicKeySchema = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter((value: string) =>
      !/[\r\n]/.test(value) && ED25519_SSH_KEY_PATTERN.test(String.trim(value))
        ? undefined
        : 'expected a single-line ed25519 OpenSSH public key',
    ),
  ),
)

export const AgeRecipientSchema = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter((value: string) =>
      isAgeRecipient(value)
        ? undefined
        : 'expected an age X25519 recipient (age1 followed by 58 bech32 characters with a valid checksum)',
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
