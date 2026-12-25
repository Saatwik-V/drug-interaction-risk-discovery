// ESLint flat config (Next.js 16 removed `next lint`, so ESLint runs directly: `npm run lint`).
// Same scope as the old .eslintrc.json: the "core-web-vitals" rules, and tests/ and scripts/ are not linted.
import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';

export default defineConfig([
  ...nextVitals,
  globalIgnores(['node_modules/**', '.next/**', 'out/**', 'tests/**', 'scripts/**', 'next-env.d.ts']),
]);
