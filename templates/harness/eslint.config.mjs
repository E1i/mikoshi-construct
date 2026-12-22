import antfu from '@antfu/eslint-config'

export default antfu(
  {
    isInEditor: false,
    typescript: {
      tsconfigPath: './tsconfig.json',
    },
  },
  {
    ignores: ['**/dist/**', '**/node_modules/**', '**/coverage/**', '**/.pnpm-store/**', '**/.playwright-cli/**', '**/playwright-report/**', '**/test-results/**', 'pnpm-lock.yaml'],
  },
)
