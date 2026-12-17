// plan-exempt — plans/261218-app-guards/plan.md (Phase 1, T1). living-docs-exempt — one pure function of desktop/scripts/install.ts, described in the plan.
//
// The private app runs `mg` from the folder named in `<config>/memorygrid/private/code-root` when that file exists (a way to try a branch that is not merged yet). 2026-12-17 that
// folder was pinned 295 commits behind, and the new screens called commands it did not have. An install now says so. It only says: the file is the person's choice.

export interface CodeRootFacts {
  /** The code-root file (shown in the way out). */
  file: string;
  /** Its text, or null when there is no such file. */
  text: string | null;
  /** The commit that was just installed (any length of hash). */
  installed: string;
  /** The HEAD of the named folder, or null when it is not a git folder. */
  head: string | null;
  /** How many commits the installed one is ahead of that HEAD, or null when it cannot be told. */
  behind: number | null;
  /** The folder holds scripts/mg-cli/mg.mjs (otherwise the app ignores it). */
  hasMg: boolean;
}

const sameCommit = (a: string, b: string): boolean => a.startsWith(b) || b.startsWith(a);

/** The warning to print after an install, or null when there is nothing to say. */
export function codeRootWarning(f: CodeRootFacts): string | null {
  const folder = f.text?.split('\n')[0]?.trim();
  if (!folder) return null;
  if (!f.hasMg) return `NOTE: ${f.file} names "${folder}", which has no scripts/mg-cli/mg.mjs (or is gone): the app ignores it and runs mg from the notes folder.`;
  if (f.head && sameCommit(f.head, f.installed)) return null;
  const way = `Update it:  git -C ${folder} checkout --detach ${f.installed}\nor stop using it:  rm ${f.file}`;
  if (f.behind && f.behind > 0) {
    return `WARNING: the private app runs mg from ${folder}, ${f.behind} commits behind the installed commit ${f.installed}. A screen of this build may call a command that folder does not have ("unknown command").\n${way}`;
  }
  return `WARNING: the private app runs mg from ${folder} at ${f.head ?? 'an unknown commit'}, which is not the installed commit ${f.installed}.\n${way}`;
}
