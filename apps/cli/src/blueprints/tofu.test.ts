import { expect, it } from '@effect/vitest'
import * as Option from 'effect/Option'
import * as Record from 'effect/Record'

import { secretDefinitions } from '#/blueprints/secret.ts'
import { TOFU_STAGES, tofuStageDefinitions } from '#/blueprints/tofu.ts'

it('defines every key required by an OpenTofu stage', () => {
  for (const stage of TOFU_STAGES) {
    for (const binding of tofuStageDefinitions[stage].requiredSecrets) {
      expect(Option.isSome(Record.get(secretDefinitions, binding.secret)), binding.secret).toBe(true)
      expect(binding.locator).toEqual({ kind: 'tofu', key: stage })
      expect(binding.key).not.toBe('')
    }
  }
})

it('binds each OpenTofu stage key once', () => {
  for (const stage of TOFU_STAGES) {
    const keys = tofuStageDefinitions[stage].requiredSecrets.map((binding) => binding.key)
    expect(new Set(keys).size).toBe(keys.length)
  }
})
