import { spawnSync } from 'node:child_process'

/** Trees a restore PR adds wholesale: their contents are upstream, not new fork code. */
export function restoredTreePrefixesAbsentFromBase(root, comparisonBase, prefixes) {
  return prefixes.filter((prefix) => {
    const result = spawnSync(
      'git',
      ['cat-file', '-e', `${comparisonBase}:${prefix.slice(0, -1)}`],
      { cwd: root, stdio: 'ignore' }
    )
    return result.status !== 0
  })
}
