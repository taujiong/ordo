import { defineConfig } from 'vitest/config'

// oxlint-disable-next-line import/no-default-export
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'cli',
          root: 'apps/cli',
          include: ['src/**/*.test.ts'],
        },
      },
    ],
    coverage: {
      provider: 'v8',
      include: ['apps/cli/src/**/*.ts'],
      exclude: [
        'apps/cli/bin/**',
        'apps/cli/src/commands/index.ts',
        'apps/cli/src/commands/host/index.ts',
        'apps/cli/src/commands/secret/index.ts',
        'apps/cli/src/commands/workspace/index.ts',
        'apps/cli/src/test-support.ts',
      ],
      reporter: ['text', 'html'],
      thresholds: {
        statements: 90,
        functions: 90,
        branches: 90,
        lines: 90,
      },
    },
  },
})
