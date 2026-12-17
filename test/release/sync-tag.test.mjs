import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { syncFromPackageJson } from "../../lib/release/sync-from-package-json.mjs";

const IDENTITY = {
  GIT_AUTHOR_NAME: "test",
  GIT_AUTHOR_EMAIL: "test@example.invalid",
  GIT_COMMITTER_NAME: "test",
  GIT_COMMITTER_EMAIL: "test@example.invalid",
  GIT_AUTHOR_DATE: "2026-01-01T00:00:00Z",
  GIT_COMMITTER_DATE: "2026-01-01T00:00:00Z",
};

function git(cwd, args) {
  return execFileSync("/usr/bin/git", args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, ...IDENTITY },
  }).trim();
}

// A work tree with package.json and a bare "origin" it can push to. With `tag`, the
// release tag for `version` already exists on origin.
function withWorkspace({ version, tag = false }, fn) {
  const root = mkdtempSync(path.join(tmpdir(), "sync-tag-"));
  try {
    const origin = path.join(root, "origin.git");
    const work = path.join(root, "work");
    mkdirSync(work);
    git(root, ["init", "-q", "--bare", origin]);
    git(work, ["init", "-q"]);
    writeFileSync(path.join(work, "package.json"), `${JSON.stringify({ name: "demo", version })}\n`);
    git(work, ["add", "package.json"]);
    git(work, ["commit", "-q", "-m", "chore: init"]);
    git(work, ["remote", "add", "origin", origin]);
    git(work, ["push", "-q", "origin", "HEAD:refs/heads/main"]);
    if (tag) {
      git(work, ["tag", "-a", `v${version}`, "-m", `v${version}`]);
      git(work, ["push", "-q", "origin", `v${version}`]);
    }
    return fn({ work, originTags: () => git(work, ["ls-remote", "--tags", "origin"]) });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

// syncFromPackageJson reads the workspace from GITHUB_WORKSPACE and the repo from cwd.
function syncIn(work, options) {
  const cwd = process.cwd();
  const workspace = process.env.GITHUB_WORKSPACE;
  process.chdir(work);
  process.env.GITHUB_WORKSPACE = work;
  try {
    return syncFromPackageJson({ commitNotes: false, ...options });
  } finally {
    process.chdir(cwd);
    if (workspace === undefined) delete process.env.GITHUB_WORKSPACE;
    else process.env.GITHUB_WORKSPACE = workspace;
  }
}

test("a missing tag is created and pushed, and the outputs describe it", () => {
  withWorkspace({ version: "1.2.0" }, ({ work, originTags }) => {
    const result = syncIn(work, { createMissingTag: true });
    assert.deepEqual(result, {
      version: "1.2.0",
      tag: "v1.2.0",
      major: "v1",
      prerelease: false,
      body: "",
    });
    assert.match(originTags(), /refs\/tags\/v1\.2\.0$/m);
  });
});

test("an existing tag is kept and nothing is pushed again", () => {
  withWorkspace({ version: "1.2.0", tag: true }, ({ work }) => {
    const result = syncIn(work, { createMissingTag: true });
    assert.equal(result.tag, "v1.2.0");
  });
});

test("a missing tag fails when create-missing-tag is false", () => {
  withWorkspace({ version: "1.2.0" }, ({ work, originTags }) => {
    assert.throws(
      () => syncIn(work, { createMissingTag: false }),
      /Tag v1\.2\.0 does not exist \(create-missing-tag=false\)/,
    );
    assert.doesNotMatch(originTags(), /refs\/tags\/v1\.2\.0/);
  });
});

test("a tag push whose tag is missing from the repository fails", () => {
  withWorkspace({ version: "1.2.0" }, ({ work }) => {
    assert.throws(
      () => syncIn(work, { ref: "refs/tags/v1.2.0", createMissingTag: true }),
      /Tag v1\.2\.0 should exist when triggered by a tag push/,
    );
  });
});

test("a tag push whose version differs from package.json fails", () => {
  withWorkspace({ version: "1.2.0", tag: true }, ({ work }) => {
    assert.throws(
      () => syncIn(work, { ref: "refs/tags/v9.9.9" }),
      /Version mismatch! Tag version \(9\.9\.9\) does not match package\.json version \(1\.2\.0\)/,
    );
  });
});

test("a prerelease version is marked prerelease and keeps its major tag", () => {
  withWorkspace({ version: "1.3.0-beta.1" }, ({ work }) => {
    const result = syncIn(work, { createMissingTag: true });
    assert.equal(result.tag, "v1.3.0-beta.1");
    assert.equal(result.major, "v1");
    assert.equal(result.prerelease, true);
  });
});
