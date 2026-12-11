import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { GIT, TRUSTED_PATH } from "./detect-version-change.mjs";

// These tests run the script the way version-check does: a child process with
// the action's INPUT_* and GITHUB_* variables. They pin the default behavior
// that existing callers rely on, and the opt-in unreleased-version mode.

const SCRIPT = fileURLToPath(new URL("./detect-version-change.mjs", import.meta.url));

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

function tag(work, version) {
  git(work, "tag", "-a", `v${version}`, "-m", `Release ${version}`);
  git(work, "push", "-q", "origin", `v${version}`);
}

function writePayload(dir, run) {
  const file = path.join(dir, "event.json");
  writeFileSync(file, JSON.stringify({ workflow_run: run }));
  return file;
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

test("default push: a version change releases", () => {
  const { dir, work, src } = makeRepo();
  try {
    assert.equal(
      release({ work, env: { GITHUB_EVENT_NAME: "push", INPUT_BEFORE: src } }),
      "release=true",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("default push: an unchanged version skips", () => {
  const { dir, work, base, src } = makeRepo();
  try {
    git(work, "checkout", "-q", src);
    assert.equal(
      release({ work, env: { GITHUB_EVENT_NAME: "push", INPUT_BEFORE: base } }),
      "release=false",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("default push: a push with no base commit releases", () => {
  const { dir, work } = makeRepo();
  try {
    assert.equal(
      release({ work, env: { GITHUB_EVENT_NAME: "push", INPUT_BEFORE: "" } }),
      "release=true",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("default workflow_run keeps the earlier behavior and ignores tags", () => {
  const { dir, work, bump } = makeRepo();
  try {
    tag(work, "1.0.2");
    const eventPath = writePayload(dir, {
      event: "push",
      conclusion: "success",
      head_sha: bump,
    });
    assert.equal(
      release({ work, env: { GITHUB_EVENT_NAME: "workflow_run", GITHUB_EVENT_PATH: eventPath } }),
      "release=true",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("unreleased-version releases a green CI run whose version has no tag", () => {
  const { dir, work, bump } = makeRepo();
  try {
    const eventPath = writePayload(dir, {
      event: "push",
      conclusion: "success",
      head_sha: bump,
    });
    assert.equal(
      release({
        work,
        env: {
          GITHUB_EVENT_NAME: "workflow_run",
          GITHUB_EVENT_PATH: eventPath,
          INPUT_RELEASE_WHEN: "unreleased-version",
        },
      }),
      "release=true",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("unreleased-version skips once the version has a tag", () => {
  const { dir, work, bump } = makeRepo();
  try {
    tag(work, "1.0.2");
    const eventPath = writePayload(dir, {
      event: "push",
      conclusion: "success",
      head_sha: bump,
    });
    assert.equal(
      release({
        work,
        env: {
          GITHUB_EVENT_NAME: "workflow_run",
          GITHUB_EVENT_PATH: eventPath,
          INPUT_RELEASE_WHEN: "unreleased-version",
        },
      }),
      "release=false",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("unreleased-version skips a CI run that did not succeed", () => {
  const { dir, work, bump } = makeRepo();
  try {
    const eventPath = writePayload(dir, {
      event: "push",
      conclusion: "failure",
      head_sha: bump,
    });
    assert.equal(
      release({
        work,
        env: {
          GITHUB_EVENT_NAME: "workflow_run",
          GITHUB_EVENT_PATH: eventPath,
          INPUT_RELEASE_WHEN: "unreleased-version",
        },
      }),
      "release=false",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("unreleased-version refuses a checkout that is not the tested commit", () => {
  const { dir, work, base } = makeRepo();
  try {
    const eventPath = writePayload(dir, {
      event: "push",
      conclusion: "success",
      head_sha: base,
    });
    const stderr = failure({
      work,
      env: {
        GITHUB_EVENT_NAME: "workflow_run",
        GITHUB_EVENT_PATH: eventPath,
        INPUT_RELEASE_WHEN: "unreleased-version",
      },
    });
    assert.match(stderr, /Check out github\.event\.workflow_run\.head_sha/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("unreleased-version needs a workflow_run event", () => {
  const { dir, work, bump } = makeRepo();
  try {
    const stderr = failure({
      work,
      env: {
        GITHUB_EVENT_NAME: "push",
        INPUT_BEFORE: bump,
        INPUT_RELEASE_WHEN: "unreleased-version",
      },
    });
    assert.match(stderr, /needs a workflow_run event, got push/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an unknown release-when value fails instead of releasing", () => {
  const { dir, work } = makeRepo();
  try {
    const stderr = failure({
      work,
      env: { GITHUB_EVENT_NAME: "push", INPUT_RELEASE_WHEN: "always" },
    });
    assert.match(stderr, /Unknown release-when: "always"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
