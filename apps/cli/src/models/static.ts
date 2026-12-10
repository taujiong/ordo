import * as Schema from 'effect/Schema'

import { DomainSchema, PortSchema, UserNameSchema } from '#/utils/common-schemas.ts'

export const StaticSchema = Schema.Struct({
  network: Schema.Struct({
    domain: DomainSchema,
  }),
  smtp: Schema.Struct({
    host: DomainSchema,
    user: UserNameSchema,
    starttlsPort: PortSchema,
  }),
})
