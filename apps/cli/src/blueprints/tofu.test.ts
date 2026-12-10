import { expect, it } from '@effect/vitest'
import * as Option from 'effect/Option'
import * as Record from 'effect/Record'

import { secretDefinitions } from '#/blueprints/secret.ts'
import { TOFU_STAGES, tofuStageDefinitions } from '#/blueprints/tofu.ts'

it('defines every key required by an OpenTofu stage', () => {
  for (const stage of TOFU_STAGES) {
    for (const key of tofuStageDefinitions[stage].requiredSecrets) {
      expect(Option.isSome(Record.get(secretDefinitions, key)), key).toBe(true)
    }
  }
})
