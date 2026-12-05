/**
 * @param {string[]} patterns Import patterns forbidden within the selected files.
 * @returns {import('eslint').Linter.RuleEntry}
 */
export function restrictedImports(patterns) {
  return ['error', { patterns }];
}
