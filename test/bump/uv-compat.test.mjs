// Checks our text edit of uv.lock against real uv. If uv changes how it writes the
// lock, the byte comparison below fails here instead of in a consumer's CI.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { bumpPackageJsonFiles } from "../../lib/bump/bump-package-json.mjs";

const FIXTURE = fileURLToPath(new URL("./fixtures/uv-project/", import.meta.url));
const UV_ENV = { ...process.env, UV_OFFLINE: "1" };

function uvInstalled() {
  try {
    execFileSync("uv", ["--version"], { stdio: "pipe" });
    return true;
  } catch {
    return false;
  }
}

// CI sets REQUIRE_UV=1, so a missing uv fails the run instead of skipping silently.
const uvPresent = uvInstalled();
if (process.env.REQUIRE_UV === "1" && !uvPresent) {
  test("uv is installed", () => assert.fail("REQUIRE_UV=1 but uv is not on PATH"));
}
const skip = uvPresent ? false : "uv not installed (set REQUIRE_UV=1 to fail instead)";

function copyFixture() {
  const dir = mkdtempSync(path.join(tmpdir(), "uv-compat-"));
  cpSync(FIXTURE, dir, { recursive: true });
  return dir;
}

function read(dir, rel) {
  return readFileSync(path.join(dir, rel), "utf8");
}

test("our uv.lock edit matches uv version --bump patch byte for byte", { skip }, () => {
  const ours = copyFixture();
  const theirs = copyFixture();
  try {
    execFileSync("uv", ["version", "--bump", "patch", "--no-sync"], {
      cwd: theirs,
      env: UV_ENV,
      stdio: "pipe",
    });
    bumpPackageJsonFiles({ workspace: ours, paths: ["pyproject.toml"] });
    for (const rel of ["pyproject.toml", "uv.lock"]) {
      assert.equal(read(ours, rel), read(theirs, rel), `${rel} differs from uv's output`);
    }
  } finally {
    rmSync(ours, { recursive: true, force: true });
    rmSync(theirs, { recursive: true, force: true });
  }
});

test("uv lock --check accepts the lock we wrote", { skip }, () => {
  const dir = copyFixture();
  try {
    bumpPackageJsonFiles({ workspace: dir, paths: ["pyproject.toml"] });
    execFileSync("uv", ["lock", "--check"], { cwd: dir, env: UV_ENV, stdio: "pipe" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("uv lock --check rejects a lock whose root version is stale", { skip }, () => {
  const dir = copyFixture();
  try {
    bumpPackageJsonFiles({ workspace: dir, paths: ["pyproject.toml"] });
    const lockPath = path.join(dir, "uv.lock");
    writeFileSync(lockPath, read(dir, "uv.lock").replace('version = "1.0.1"', 'version = "0.9.0"'));
    assert.throws(() =>
      execFileSync("uv", ["lock", "--check"], { cwd: dir, env: UV_ENV, stdio: "pipe" }),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
