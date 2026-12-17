import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { detectUnreleasedVersion } from "../../lib/release/detect-unreleased-version.mjs";
import { GIT } from "../../lib/shared/git.mjs";
import { remoteTagExists, TRUSTED_PATH } from "../../lib/release/git-trusted.mjs";

const SHA = "a".repeat(40);
const passing = {
  event: "push",
  conclusion: "success",
  headSha: SHA,
  checkedOutSha: SHA,
  currentVersion: "1.0.2",
};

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

test("a successful push CI run releases a version without a tag", () => {
  const result = detectUnreleasedVersion({ ...passing, tagExists: () => false });
  assert.equal(result.release, true);
  assert.match(result.reason, /v1\.0\.2 has no release tag yet/);
});

test("a version that already has a tag is not released again", () => {
  const result = detectUnreleasedVersion({ ...passing, tagExists: () => true });
  assert.equal(result.release, false);
  assert.match(result.reason, /already released/);
});

test("a failed or cancelled CI run never releases, and origin is not asked", () => {
  for (const conclusion of ["failure", "cancelled"]) {
    const result = detectUnreleasedVersion({
      ...passing,
      conclusion,
      tagExists: () => {
        throw new Error("origin should not be asked");
      },
    });
    assert.equal(result.release, false);
    assert.match(result.reason, new RegExp(conclusion));
  }
});

test("a CI run that did not come from a push does not release", () => {
  const result = detectUnreleasedVersion({
    ...passing,
    event: "pull_request",
    tagExists: () => false,
  });
  assert.equal(result.release, false);
  assert.match(result.reason, /pull_request/);
});

test("the checkout must be the commit that CI tested", () => {
  assert.throws(
    () =>
      detectUnreleasedVersion({
        ...passing,
        checkedOutSha: "b".repeat(40),
        tagExists: () => false,
      }),
    /Check out github\.event\.workflow_run\.head_sha/,
  );
});

test("the commit comparison ignores case", () => {
  const result = detectUnreleasedVersion({
    ...passing,
    checkedOutSha: SHA.toUpperCase(),
    tagExists: () => false,
  });
  assert.equal(result.release, true);
});

test("remoteTagExists reports tags that exist on origin", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "remote-tag-"));
  try {
    const origin = path.join(dir, "origin.git");
    const work = path.join(dir, "work");
    git(dir, "init", "-q", "--bare", "-b", "main", origin);
    git(dir, "init", "-q", "-b", "main", work);
    git(work, "remote", "add", "origin", origin);
    writeFileSync(path.join(work, "package.json"), JSON.stringify({ version: "1.0.1" }));
    git(work, "add", ".");
    git(work, "commit", "-q", "-m", "release");
    git(work, "tag", "-a", "v1.0.1", "-m", "Release 1.0.1");
    git(work, "push", "-q", "origin", "main", "v1.0.1");

    assert.equal(remoteTagExists({ version: "1.0.1", cwd: work }), true);
    assert.equal(remoteTagExists({ version: "1.0.2", cwd: work }), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("remoteTagExists fails loudly when origin cannot be read", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "remote-tag-none-"));
  try {
    git(dir, "init", "-q", "-b", "main");
    assert.throws(
      () => remoteTagExists({ version: "1.0.1", cwd: dir }),
      /Could not read tags from origin/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
