import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const actionFiles = [
  "action.yml",
  "bump-patch-version/action.yml",
  "npm-publish/action.yml",
  "github-packages/action.yml",
  "github/action.yml",
  "package-json/action.yml",
  "version-check/action.yml",
];

test("composite actions reference existing lib files", () => {
  let checked = 0;
  for (const rel of actionFiles) {
    const text = readFileSync(join(root, rel), "utf8");
    const refs = [
      ...text.matchAll(
        /\$\{\{\s*github\.action_path\s*\}\}(\/(?:\.\.\/)?lib\/[^\s"']+)/g,
      ),
    ].map((m) => m[1]);
    assert.ok(refs.length > 0, `${rel} has no github.action_path lib refs`);
    const actionDir = join(root, dirname(rel));
    for (const ref of refs) {
      const resolved = join(actionDir, ref);
      assert.ok(existsSync(resolved), `${rel} → missing ${resolved}`);
      checked += 1;
    }
  }
  assert.ok(checked >= 10, `expected many lib refs, got ${checked}`);
});

test("external actions are pinned to one commit each", () => {
  const pins = new Map();
  for (const rel of [
    ...actionFiles,
    ".github/workflows/ci.yml",
    ".github/workflows/release.yml",
  ]) {
    const text = readFileSync(join(root, rel), "utf8");
    for (const [, name, ref] of text.matchAll(
      /^\s*(?:- )?uses: ([^@\s]+)@(.+)$/gm,
    )) {
      if (name.startsWith("dytsou/release")) continue; // release notes examples
      assert.match(
        ref,
        /^[0-9a-f]{40} # v\d+\.\d+\.\d+$/,
        `${rel}: ${name} needs a full SHA and an exact version comment`,
      );
      const first = pins.get(name) ?? { rel, ref };
      pins.set(name, first);
      assert.equal(ref, first.ref, `${name} differs: ${rel} vs ${first.rel}`);
    }
  }
  assert.ok(pins.size > 0, "found no external actions");
});

test("Dependabot watches every action directory", () => {
  const text = readFileSync(join(root, ".github/dependabot.yml"), "utf8");
  const dirs = [...text.matchAll(/^\s+- "(\/[^"]*)"$/gm)].map((m) => m[1]);
  const expected = actionFiles.map((rel) => join("/", dirname(rel)));
  assert.deepEqual(dirs.sort(), expected.sort());
});

test("documented actions exist", () => {
  for (const rel of [
    ".github/workflows/release.yml",
    "README.md",
    "README-zh.md",
    "CONTRIBUTING.md",
  ]) {
    const text = readFileSync(join(root, rel), "utf8");
    for (const [ref, dir] of text.matchAll(/dytsou\/release(\/[\w-]+)?@/g)) {
      const file = join(root, dir ?? "", "action.yml");
      assert.ok(existsSync(file), `${rel}: ${ref} does not exist`);
    }
  }
});
