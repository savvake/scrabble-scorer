import {transformSync} from 'esbuild';
import * as espree from 'espree';
import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import eslintConfigPrettier from 'eslint-config-prettier';

// TypeScript 7.0 (tsgo) is not yet supported by typescript-eslint, so we transpile
// TS/TSX syntax with esbuild (preserving JSX) and parse with ESLint's native espree parser.
const tsEsbuildParser = {
  meta: {
    name: 'esbuild-espree-ts-parser',
    version: '1.0.0',
  },
  parseForESLint(code, options = {}) {
    const filePath = options.filePath ?? 'file.tsx';
    const loader = filePath.endsWith('.tsx') ? 'tsx' : 'ts';
    const {code: jsCode} = transformSync(code, {
      loader,
      jsx: 'preserve',
      target: 'es2022',
      format: 'esm',
    });
    const ast = espree.parse(jsCode, {
      ecmaVersion: 'latest',
      sourceType: 'module',
      ecmaFeatures: {jsx: true},
      range: true,
      loc: true,
      tokens: true,
      comment: true,
    });
    return {ast};
  },
};

export default [
  {
    ignores: ['dist/**', 'data/**', 'node_modules/**', 'public/sw.js'],
  },
  js.configs.recommended,
  {
    files: [
      'src/**/*.{ts,tsx}',
      'server.ts',
      'vite.config.ts',
      'vitest.config.ts',
      'tests/**/*.{ts,tsx}',
    ],
    languageOptions: {
      parser: tsEsbuildParser,
      ecmaVersion: 'latest',
      sourceType: 'module',
      parserOptions: {
        ecmaFeatures: {jsx: true},
      },
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
    plugins: {
      'react-hooks': reactHooks,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'no-empty': ['error', {allowEmptyCatch: true}],
      'no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
    },
  },
  eslintConfigPrettier,
];
