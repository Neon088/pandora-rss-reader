// Lightweight lint: eslint:recommended for correctness (undefined names, unreachable code, bad
// regexes...), no stylistic rules. Existing code style (semicolons, quotes, long lines) is left alone.
import js from '@eslint/js'
import globals from 'globals'

export default [
  {
    // src/ holds fragments of one IIFE that are concatenated into public/app.js by
    // tools/build-app.cjs; they are not standalone scripts, so lint the built file instead.
    ignores: ['node_modules/**', 'dist/**', 'public/vendor/**', 'src/**', 'data/**', 'cache/**', 'translations/**', 'output/**']
  },
  js.configs.recommended,
  {
    rules: {
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none' }],
      // The parsers deliberately match control characters and use escapes inside character classes.
      'no-control-regex': 'off',
      'no-useless-escape': 'off'
    }
  },
  {
    files: ['**/*.cjs'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'commonjs', globals: { ...globals.node } }
  },
  {
    files: ['index.js', '**/*.mjs'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'module', globals: { ...globals.node } }
  },
  {
    // DSH client bundle: evaluated by the host's module loader in the browser.
    files: ['client.js'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'script', globals: { ...globals.browser } }
  },
  {
    // Panel script: classic <script> in the browser, with the vendored marked / DOMPurify globals.
    files: ['public/app.js'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'script', globals: { ...globals.browser, marked: 'readonly', DOMPurify: 'readonly' } },
    // The translation fallback deliberately replaces the caught error with the fallback's error.
    rules: { 'no-ex-assign': 'off' }
  },
  {
    // Service worker: worker globals plus CacheStorage.
    files: ['public/sw.js'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'script', globals: { ...globals.serviceworker } }
  },
  {
    // Browser extension scripts: page globals + chrome.* WebExtension APIs.
    files: ['browser-extension/**/*.js'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'script', globals: { ...globals.browser, ...globals.webextensions } }
  }
]
