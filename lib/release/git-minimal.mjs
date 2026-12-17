import { runGit } from "../shared/git.mjs";

// Fixed PATH so child processes cannot inherit an attacker-controlled PATH (Sonar S4036).
const GIT_ENV = Object.freeze({
  PATH: "/usr/bin:/bin",
  LANG: "C.UTF-8",
  LC_ALL: "C.UTF-8",
});

/**
 * Run git with a minimal, fixed environment. Unlike git-trusted.mjs, the parent
 * environment is not passed through. Returns trimmed stdout.
 */
export function git(args) {
  return runGit(args, { env: GIT_ENV }).trim();
}
