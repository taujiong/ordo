import * as Schema from 'effect/Schema'

import { TimeZoneSchema } from '#/utils/common-schemas.ts'

export const HomeSchema = Schema.Struct({
  timeZone: TimeZoneSchema,
})

export type Home = typeof HomeSchema.Type
