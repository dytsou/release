import { execFileSync } from "node:child_process";

// git is run by absolute path, so no PATH lookup can pick a different binary.
export const GIT = "/usr/bin/git";

/**
 * Run git with the given environment and working directory. Returns stdout, untrimmed.
 * Callers choose the environment: see release/git-trusted.mjs and release/git-minimal.mjs.
 */
export function runGit(args, { cwd, env, stdio = ["ignore", "pipe", "pipe"] } = {}) {
  return execFileSync(GIT, args, { cwd, encoding: "utf8", env, stdio });
}
