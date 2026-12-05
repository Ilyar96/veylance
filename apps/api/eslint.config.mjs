import nest from '@veylance/config/eslint/nest';
import { moduleBoundaries } from '@veylance/config/eslint/restricted-imports';
import { fileURLToPath } from 'node:url';

export default [
  ...nest,
  ...moduleBoundaries(fileURLToPath(new URL('./src/modules', import.meta.url))),
];
