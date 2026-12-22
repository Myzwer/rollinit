import js from '@eslint/js'
import globals from 'globals'
import tseslint from 'typescript-eslint'
import pluginVue from 'eslint-plugin-vue'
import vueParser from 'vue-eslint-parser'

export default tseslint.config(
  {
    ignores: [
      'dist/**',
      'node_modules/**',
      '.vercel/**',
      'coverage/**',
      'data/**',
      'backups/**',
      'private/**',
      'docs/generated/**',
      'schema-artifacts/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...pluginVue.configs['flat/recommended'],
  {
    files: ['**/*.vue'],
    languageOptions: {
      parser: vueParser,
      parserOptions: {
        parser: tseslint.parser,
        extraFileExtensions: ['.vue'],
        sourceType: 'module',
      },
    },
  },
  {
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      'vue/multi-word-component-names': 'off',
      // Prettier owns formatting.
      'vue/max-attributes-per-line': 'off',
      'vue/singleline-html-element-content-newline': 'off',
      'vue/html-self-closing': 'off',
      'vue/html-indent': 'off',
      'vue/html-closing-bracket-newline': 'off',
    },
  },
  // Server/client separation: browser code must never import privileged server code.
  {
    files: ['src/**/*.{ts,vue}'],
    ignores: ['src/**/*.server.test.ts', 'src/**/*.test.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/api/**', '**/supabase/**'],
              message: 'Client code must not import server-only modules (api/**, supabase/**).',
            },
          ],
        },
      ],
    },
  },
  // Shared isomorphic code stays pure: no browser, no server, no feature code, no alias imports.
  {
    files: ['src/schemas/**/*.ts', 'src/domain/**/*.ts', 'src/fixtures/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '@/*',
                '**/features/**',
                '**/lib/**',
                '**/api/**',
                'vue',
                'vue-router',
                'pinia',
              ],
              message:
                'Shared schemas/domain/fixtures must use relative imports and stay free of UI/framework/server code.',
            },
          ],
        },
      ],
    },
  },
  // Privileged server code must not import client UI code.
  {
    files: ['api/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '**/src/features/**',
                '**/src/lib/**',
                '**/src/router/**',
                '**/src/stores/**',
                'vue',
                'vue-router',
                'pinia',
              ],
              message:
                'Server code may import only shared src/schemas, src/domain and src/fixtures.',
            },
          ],
        },
      ],
    },
  },
)
