import * as Array from 'effect/Array'
import * as Argument from 'effect/cli/Argument'
import * as Command from 'effect/cli/Command'
import * as Console from 'effect/Console'
import * as Effect from 'effect/Effect'
import * as Schema from 'effect/Schema'

import { Secret, SecretValues } from '#/services/secret.ts'
import { toCliError } from '#/utils/error.ts'

const SecretValuesJson = Schema.fromJsonString(SecretValues, { space: 2 })

export const decryptCommand = Command.make(
  'decrypt',
  {
    id: Argument.String('id').pipe(
      Argument.withDescription(
        'Secret id relative to config/secrets, e.g. hosts/intel-nixos; .yaml may be omitted',
      ),
    ),
  },
  ({ id }) =>
    Effect.gen(function* () {
      const secret = yield* Secret
      const values = yield* secret.decrypt({ id })
      const output = yield* Schema.encodeEffect(SecretValuesJson)(values).pipe(Effect.orDie)

      yield* Console.log(output)
    }).pipe(Effect.mapError(toCliError)),
).pipe(
  Command.withDescription('Decrypt a secret file under config/secrets and print it as JSON'),
  Command.withExamples(({ commandPath }) => [
    {
      command: `${Array.join(commandPath, ' ')} hosts/intel-nixos`,
      description: 'Decrypt the secrets for the intel-nixos host',
    },
    {
      command: `${Array.join(commandPath, ' ')} users/alice`,
      description: 'Decrypt the secrets for the alice user',
    },
    {
      command: `${Array.join(commandPath, ' ')} providers/opentofu`,
      description: 'Decrypt the OpenTofu provider secrets',
    },
  ]),
)
