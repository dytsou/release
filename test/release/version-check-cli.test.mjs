import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { GIT } from "../../lib/shared/git.mjs";
import { TRUSTED_PATH } from "../../lib/release/git-trusted.mjs";

// These tests run the script the way version-check does: a child process with
// the action's INPUT_* and GITHUB_* variables. They pin the default behavior
// that existing callers rely on, and the opt-in unreleased-version mode.

const SCRIPT = fileURLToPath(new URL("../../lib/release/detect-version-change.mjs", import.meta.url));

const gitEnv = {
  ...process.env,
  PATH: TRUSTED_PATH,
  GIT_AUTHOR_NAME: "test",
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "test",
  GIT_COMMITTER_EMAIL: "test@example.com",
};

function git(cwd, ...args) {
  return execFileSync(GIT, args, { cwd, env: gitEnv, encoding: "utf8" }).trim();
}

/**
 * A work tree with an origin and three commits on main:
 * base (1.0.1), src (1.0.1, code only), bump (1.0.2). HEAD is bump.
 */
function makeRepo() {
  const dir = mkdtempSync(path.join(tmpdir(), "version-check-cli-"));
  const origin = path.join(dir, "origin.git");
  const work = path.join(dir, "work");
  git(dir, "init", "-q", "--bare", "-b", "main", origin);
  git(dir, "init", "-q", "-b", "main", work);
  git(work, "remote", "add", "origin", origin);

  const pkg = path.join(work, "package.json");
  writeFileSync(pkg, `${JSON.stringify({ name: "x", version: "1.0.1" })}\n`);
  git(work, "add", ".");
  git(work, "commit", "-q", "-m", "base");
  const base = git(work, "rev-parse", "HEAD");

  writeFileSync(path.join(work, "src.txt"), "change\n");
  git(work, "add", ".");
  git(work, "commit", "-q", "-m", "src only");
  const src = git(work, "rev-parse", "HEAD");

  writeFileSync(pkg, `${JSON.stringify({ name: "x", version: "1.0.2" })}\n`);
  git(work, "commit", "-q", "-am", "bump");
  const bump = git(work, "rev-parse", "HEAD");

  git(work, "push", "-q", "origin", "main");
  return { dir, work, base, src, bump };
}

/** Run `fn` with a fresh repository, and remove the repository afterwards. */
function withRepo(fn) {
  const repo = makeRepo();
  try {
    return fn(repo);
  } finally {
    rmSync(repo.dir, { recursive: true, force: true });
  }
}

function tag(work, version) {
  git(work, "tag", "-a", `v${version}`, "-m", `Release ${version}`);
  git(work, "push", "-q", "origin", `v${version}`);
}

/** Environment for a workflow_run of a CI run that ended with `conclusion` on `headSha`. */
function workflowRunEnv(dir, { conclusion = "success", headSha, mode = "unreleased-version" }) {
  const eventPath = path.join(dir, "event.json");
  writeFileSync(
    eventPath,
    JSON.stringify({ workflow_run: { event: "push", conclusion, head_sha: headSha } }),
  );
  return {
    GITHUB_EVENT_NAME: "workflow_run",
    GITHUB_EVENT_PATH: eventPath,
    INPUT_RELEASE_WHEN: mode,
  };
}

/** Run the script and return the `release` output it wrote. */
function release({ work, env }) {
  const outDir = mkdtempSync(path.join(tmpdir(), "version-check-out-"));
  const outFile = path.join(outDir, "output");
  try {
    execFileSync(process.execPath, [SCRIPT], {
      cwd: work,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        INPUT_BEFORE: "",
        INPUT_RELEASE_WHEN: "",
        INPUT_PACKAGE_JSON_PATH: "",
        ...env,
        GITHUB_OUTPUT: outFile,
      },
    });
    return readFileSync(outFile, "utf8").trim();
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
}

/** Run the script expecting a failure, and return its stderr. */
function failure({ work, env }) {
  try {
    release({ work, env });
  } catch (err) {
    return String(err.stderr);
  }
  assert.fail("expected the script to exit with an error");
}

test("default push: a version change releases", () =>
  withRepo(({ work, src }) => {
    assert.equal(
      release({ work, env: { GITHUB_EVENT_NAME: "push", INPUT_BEFORE: src } }),
      "release=true",
    );
  }));

test("default push: an unchanged version skips", () =>
  withRepo(({ work, base, src }) => {
    git(work, "checkout", "-q", src);
    assert.equal(
      release({ work, env: { GITHUB_EVENT_NAME: "push", INPUT_BEFORE: base } }),
      "release=false",
    );
  }));

test("default push: a push with no base commit releases", () =>
  withRepo(({ work }) => {
    assert.equal(
      release({ work, env: { GITHUB_EVENT_NAME: "push", INPUT_BEFORE: "" } }),
      "release=true",
    );
  }));

test("default workflow_run keeps the earlier behavior and ignores tags", () =>
  withRepo(({ dir, work, bump }) => {
    tag(work, "1.0.2");
    const env = workflowRunEnv(dir, { headSha: bump, mode: "" });
    assert.equal(release({ work, env }), "release=true");
  }));

test("unreleased-version releases a green CI run whose version has no tag", () =>
  withRepo(({ dir, work, bump }) => {
    const env = workflowRunEnv(dir, { headSha: bump });
    assert.equal(release({ work, env }), "release=true");
  }));

test("unreleased-version skips once the version has a tag", () =>
  withRepo(({ dir, work, bump }) => {
    tag(work, "1.0.2");
    const env = workflowRunEnv(dir, { headSha: bump });
    assert.equal(release({ work, env }), "release=false");
  }));

test("unreleased-version skips a CI run that did not succeed", () =>
  withRepo(({ dir, work, bump }) => {
    const env = workflowRunEnv(dir, { conclusion: "failure", headSha: bump });
    assert.equal(release({ work, env }), "release=false");
  }));

test("unreleased-version refuses a checkout that is not the tested commit", () =>
  withRepo(({ dir, work, base }) => {
    const env = workflowRunEnv(dir, { headSha: base });
    assert.match(failure({ work, env }), /Check out github\.event\.workflow_run\.head_sha/);
  }));

test("unreleased-version needs a workflow_run event", () =>
  withRepo(({ work, bump }) => {
    const env = { GITHUB_EVENT_NAME: "push", INPUT_BEFORE: bump, INPUT_RELEASE_WHEN: "unreleased-version" };
    assert.match(failure({ work, env }), /needs a workflow_run event, got push/);
  }));

test("an unknown release-when value fails instead of releasing", () =>
  withRepo(({ work }) => {
    const env = { GITHUB_EVENT_NAME: "push", INPUT_RELEASE_WHEN: "always" };
    assert.match(failure({ work, env }), /Unknown release-when: "always"/);
  }));
