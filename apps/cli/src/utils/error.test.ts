import { describe, expect, it } from '@effect/vitest'

import { makeUserError, toCliError } from '#/utils/error.ts'

describe('toCliError', () => {
  it('returns an existing CliError unchanged', () => {
    const error = makeUserError('boom')

    expect(toCliError(error)).toBe(error)
  })

  it('wraps an Error as a UserError with its message and cause', () => {
    const cause = new Error('boom')
    const result = toCliError(cause)

    expect(result._tag).toBe('UserError')
    if (result._tag !== 'UserError') {
      throw new Error('expected CliError.UserError')
    }

    expect(result.userMessage).toBe('boom')
    expect(result.cause).toBe(cause)
    expect(result.message).toBe('boom')
  })

  it('stringifies a non-Error cause', () => {
    const result = toCliError(42)

    expect(result._tag).toBe('UserError')
    if (result._tag !== 'UserError') {
      throw new Error('expected CliError.UserError')
    }

    expect(result.userMessage).toBe('42')
  })
})
