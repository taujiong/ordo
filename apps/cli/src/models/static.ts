import * as Schema from 'effect/Schema'

import { DomainSchema, PortSchema, SmtpUserSchema } from '#/utils/common-schemas.ts'

export const StaticSchema = Schema.Struct({
  network: Schema.Struct({
    domain: DomainSchema,
  }),
  smtp: Schema.Struct({
    host: DomainSchema,
    user: SmtpUserSchema,
    starttlsPort: PortSchema,
  }),
})

export type Static = typeof StaticSchema.Type
