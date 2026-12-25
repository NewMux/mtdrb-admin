module.exports = {
  root: true,
  env: { browser: true, es2020: true },
  extends: [
    'eslint:recommended',
    'plugin:@typescript-eslint/recommended',
    'plugin:react-hooks/recommended',
    'plugin:react/recommended',
    'prettier'
  ],
  ignorePatterns: ['dist', '.eslintrc.cjs'],
  parser: '@typescript-eslint/parser',
  plugins: ['react-refresh', '@typescript-eslint', 'react'],
  rules: {
    'react-refresh/only-export-components': [
      'warn',
      { allowConstantExport: true },
    ],
    // console.log/info/debug leave data in every user's browser console (the task
    // table used to print tenant ids and query results). warn/error are for real
    // failures and stay allowed; a deliberate development-only log needs a
    // disable comment saying so.
    "no-console": ["error", { allow: ["warn", "error"] }],
    // Waiting for the old content to fade out can leave the page on an old copy of the new
    // content: src/components/ui/TabContent.tsx says how.
    "no-restricted-syntax": ["error", {
      selector: "JSXOpeningElement[name.name='AnimatePresence'] > JSXAttribute[name.name='mode'][value.value='wait']",
      message: "Use TabContent, or give the new content a key and let the old go at once.",
    }],
    "react/react-in-jsx-scope": "off",
    "react/prop-types": "off"
  },
  overrides: [
    {
      // Run by Node: command-line tools talk through the console.
      files: ['scripts/**/*.mjs', 'e2e/**/*.ts', 'playwright.config.ts', 'api/**/*.js'],
      env: { browser: true, node: true },
      rules: { 'no-console': 'off', 'react-hooks/rules-of-hooks': 'off' },
    },
  ],
  settings: {
    react: {
      version: 'detect'
    }
  }
} 