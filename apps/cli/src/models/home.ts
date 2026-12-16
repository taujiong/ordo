import * as Schema from 'effect/Schema'

import { TimeZoneSchema, UserNameSchema } from '#/utils/common-schemas.ts'

export const HomeSchema = Schema.Struct({
  timeZone: TimeZoneSchema,
  admins: Schema.NonEmptyArray(UserNameSchema),
})
