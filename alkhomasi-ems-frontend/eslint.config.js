import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';

export default tseslint.config(
  {
    ignores: ['dist', 'node_modules', 'test-results', 'playwright-report'],
  },
  ...tseslint.configs.recommended,
  {
    plugins: {
      'react-hooks': reactHooks,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      /*
       * An error: every `any` has been replaced by a real type, so a new one
       * is a regression. Unknown input is `unknown` and narrowed.
       */
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
        },
      ],
      /*
       * A `switch` in LeaveDetailModal had `case 'Manager Approved'` twice; the
       * second arm ("HR Approved") was unreachable. Lint was reported as clean
       * at the time, because this rule was not enabled — it is not in
       * tseslint's recommended set. Enabling it makes that class of mistake a
       * lint failure rather than something found by reading.
       */
      'no-duplicate-case': 'error',
      // The same family: a duplicated object key silently wins or loses.
      'no-dupe-keys': 'error',
      // Catches `if (x) {} else if (x) {}`, the branch-level version.
      'no-dupe-else-if': 'error',
      // An unreachable statement after return/throw is always a mistake.
      'no-unreachable': 'error',
    },
  }
);
