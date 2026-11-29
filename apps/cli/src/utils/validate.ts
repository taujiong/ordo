import * as Array from 'effect/Array'
import * as Schema from 'effect/Schema'

export const ValidationIssueSchema = Schema.Struct({
  code: Schema.Literals([
    'missing-file',
    'manifest-invalid',
    'manifest-unreadable',
    'unknown-host',
    'workspace-not-found',
  ]),
  message: Schema.String,
  host: Schema.optional(Schema.String),
  path: Schema.optional(Schema.String),
})

export type ValidationIssue = typeof ValidationIssueSchema.Type

export const ValidationOutputSchema = Schema.Struct({
  issues: Schema.Array(ValidationIssueSchema),
})

export type ValidationOutput = typeof ValidationOutputSchema.Type

export const unknownHostMessage =
  (hostNames: ReadonlyArray<string>) =>
  (name: string): string =>
    `Host '${name}' is not in config/manifest.json. Known hosts: ${Array.join(hostNames, ', ')}.`

export const formatValidationIssues = (issues: ReadonlyArray<ValidationIssue>): string =>
  Array.join(
    Array.map(issues, (issue) =>
      issue.path === undefined || issue.path === ''
        ? `- ${issue.message}`
        : `- ${issue.path}: ${issue.message}`,
    ),
    '\n',
  )

export interface ManifestInvalidFailure {
  readonly _tag: 'ManifestInvalid'
  readonly path: string
  readonly reason: string
  readonly issues: ReadonlyArray<ValidationIssue>
}

export interface ManifestUnreadableFailure {
  readonly _tag: 'ManifestUnreadable'
  readonly path: string
  readonly message: string
}

export interface WorkspaceNotFoundFailure {
  readonly _tag: 'WorkspaceNotFound'
  readonly message: string
}

export type ManifestReadFailure =
  | ManifestInvalidFailure
  | ManifestUnreadableFailure
  | WorkspaceNotFoundFailure

export const issuesFromManifestError = (
  error: ManifestReadFailure,
): ReadonlyArray<ValidationIssue> => {
  switch (error._tag) {
    case 'ManifestInvalid':
      return error.issues.length > 0
        ? error.issues
        : [{ code: 'manifest-invalid', path: error.path, message: error.reason }]
    case 'ManifestUnreadable':
      return [{ code: 'manifest-unreadable', path: error.path, message: error.message }]
    case 'WorkspaceNotFound':
      return [{ code: 'workspace-not-found', message: error.message }]
  }
}
