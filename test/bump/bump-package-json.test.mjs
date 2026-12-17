import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { bumpPackageJsonFiles } from "../../lib/bump/bump-package-json.mjs";
import { bumpPatchVersion } from "../../lib/bump/bump-plan.mjs";
import { parsePackageJsonPaths } from "../../lib/bump/version-inputs.mjs";

function makeWorkspace(files) {
  const dir = mkdtempSync(path.join(tmpdir(), "bump-package-json-"));
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return dir;
}

test("bumpPatchVersion increments patch", () => {
  assert.equal(bumpPatchVersion("1.2.3"), "1.2.4");
  assert.equal(bumpPatchVersion("v0.0.9"), "0.0.10");
});

test("bumpPatchVersion rejects invalid semver", () => {
  assert.throws(() => bumpPatchVersion("not-a-version"), /Invalid semver/);
});

test("parsePackageJsonPaths splits comma-separated lines, trims, and dedupes", () => {
  const dir = makeWorkspace({});
  try {
    assert.deepEqual(
      parsePackageJsonPaths("package.json\n starter/package.json , ./package.json\n\n", dir),
      ["package.json", "starter/package.json"],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("parsePackageJsonPaths keeps a file name with a comma when that file exists", () => {
  const dir = makeWorkspace({
    "my,dir/package.json": "{}\n",
    "starter/package.json": "{}\n",
  });
  try {
    assert.deepEqual(parsePackageJsonPaths("my,dir/package.json", dir), ["my,dir/package.json"]);
    assert.deepEqual(parsePackageJsonPaths("my,dir/package.json\nstarter/package.json", dir), [
      "my,dir/package.json",
      "starter/package.json",
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("parsePackageJsonPaths returns no paths when empty", () => {
  assert.deepEqual(parsePackageJsonPaths(""), []);
  assert.deepEqual(parsePackageJsonPaths(undefined), []);
});

test("parsePackageJsonPaths rejects absolute and parent-directory paths", () => {
  assert.throws(() => parsePackageJsonPaths("/etc/package.json"), /must be relative/);
  assert.throws(() => parsePackageJsonPaths("../package.json"), /must not contain/);
});

test("bumpPackageJsonFiles bumps each file and keeps the other fields", () => {
  const rootBefore = { name: "root", version: "1.0.1", private: true };
  const starterBefore = {
    name: "starter",
    version: "1.0.9",
    dependencies: { immerslides: "^1.0.1" },
  };
  const dir = makeWorkspace({
    "package.json": `${JSON.stringify(rootBefore, null, 2)}\n`,
    "starter/package.json": `${JSON.stringify(starterBefore, null, 2)}\n`,
  });
  try {
    const bumped = bumpPackageJsonFiles({
      workspace: dir,
      paths: ["package.json", "starter/package.json"],
    });
    assert.deepEqual(bumped, [
      { path: "package.json", version: "1.0.2" },
      { path: "starter/package.json", version: "1.0.10" },
    ]);
    assert.equal(
      readFileSync(path.join(dir, "package.json"), "utf8"),
      `${JSON.stringify({ ...rootBefore, version: "1.0.2" }, null, 2)}\n`,
    );
    assert.equal(
      readFileSync(path.join(dir, "starter/package.json"), "utf8"),
      `${JSON.stringify({ ...starterBefore, version: "1.0.10" }, null, 2)}\n`,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("bumpPackageJsonFiles writes nothing when one file has an invalid version", () => {
  const rootContent = '{ "version": "1.0.1" }\n';
  const dir = makeWorkspace({
    "package.json": rootContent,
    "starter/package.json": '{ "version": "not-a-version" }\n',
  });
  try {
    assert.throws(
      () =>
        bumpPackageJsonFiles({
          workspace: dir,
          paths: ["package.json", "starter/package.json"],
        }),
      /Invalid semver/,
    );
    assert.equal(readFileSync(path.join(dir, "package.json"), "utf8"), rootContent);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("bumpPackageJsonFiles writes nothing when a listed file is missing", () => {
  const rootContent = '{ "version": "1.0.1" }\n';
  const dir = makeWorkspace({ "package.json": rootContent });
  try {
    assert.throws(
      () =>
        bumpPackageJsonFiles({
          workspace: dir,
          paths: ["package.json", "starter/package.json"],
        }),
      /not found/,
    );
    assert.equal(readFileSync(path.join(dir, "package.json"), "utf8"), rootContent);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI bumps every listed file and writes version and versions outputs", () => {
  const dir = makeWorkspace({
    "package.json": '{ "version": "1.0.1" }\n',
    "starter/package.json": '{ "version": "1.0.1" }\n',
  });
  const outputFile = path.join(dir, "github-output.txt");
  writeFileSync(outputFile, "");
  try {
    const script = fileURLToPath(new URL("../../lib/bump/bump-package-json.mjs", import.meta.url));
    execFileSync(process.execPath, [script], {
      env: {
        ...process.env,
        INPUT_PACKAGE_JSON_PATH: "package.json\nstarter/package.json",
        GITHUB_WORKSPACE: dir,
        GITHUB_OUTPUT: outputFile,
      },
      stdio: "pipe",
    });
    const output = readFileSync(outputFile, "utf8");
    assert.match(output, /^version=1\.0\.2$/m);
    assert.match(
      output,
      /^versions<<(ghadelim_\w+)\npackage\.json: 1\.0\.2\nstarter\/package\.json: 1\.0\.2\n\1\n/m,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI keeps a comma in an existing file name", () => {
  const dir = makeWorkspace({ "my,dir/package.json": '{ "version": "2.0.0" }\n' });
  const outputFile = path.join(dir, "github-output.txt");
  writeFileSync(outputFile, "");
  try {
    const script = fileURLToPath(new URL("../../lib/bump/bump-package-json.mjs", import.meta.url));
    execFileSync(process.execPath, [script], {
      env: {
        ...process.env,
        INPUT_PACKAGE_JSON_PATH: "my,dir/package.json",
        GITHUB_WORKSPACE: dir,
        GITHUB_OUTPUT: outputFile,
      },
      stdio: "pipe",
    });
    const bumped = JSON.parse(readFileSync(path.join(dir, "my,dir/package.json"), "utf8"));
    assert.equal(bumped.version, "2.0.1");
    assert.match(readFileSync(outputFile, "utf8"), /^version=2\.0\.1$/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
