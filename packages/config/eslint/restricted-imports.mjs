import { readdirSync } from 'node:fs';

/**
 * @param {string[]} patterns Import patterns forbidden within the selected files.
 * @returns {import('eslint').Linter.RuleEntry}
 */
export function restrictedImports(patterns) {
  return ['error', { patterns }];
}

/**
 * Restrict relative and module-root imports across backend module boundaries.
 * @param {string} modulesDirectory Absolute path to the application's modules.
 * @returns {import('eslint').Linter.Config[]}
 */
export function moduleBoundaries(modulesDirectory) {
  const modules = readdirSync(modulesDirectory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  return modules.map((name) => {
    const others = modules
      .filter((other) => other !== name)
      .map((other) => other.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (others.length === 0)
      return { files: [`src/modules/${name}/**/*.{js,mjs,ts,mts}`] };
    const names = others.join('|');
    return {
      files: [`src/modules/${name}/**/*.{js,mjs,ts,mts}`],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                regex: `(^|/)(?:modules/|\\.\\./)(?:${names})(?:/|$)`,
                message: 'Backend modules must not import other modules.',
              },
            ],
          },
        ],
      },
    };
  });
}
