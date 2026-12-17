import assert from "node:assert/strict";
import { test } from "node:test";
import {
  bumpPyprojectVersionText,
  bumpUvLockRootVersionText,
  normalizePackageName,
  readPyprojectName,
} from "../../lib/bump/pyproject-version.mjs";

const bumpPatch = (from) => {
  const [major, minor, patch] = from.split(".");
  return `${major}.${minor}.${Number(patch) + 1}`;
};

test("bumpPyprojectVersionText changes only the [project] version", () => {
  const text = [
    "[project]",
    'name = "backend"',
    'version = "0.2.0"  # release line',
    'requires-python = ">=3.13"',
    "",
    "[tool.ruff]",
    'version = "9.9.9"',
    "",
    "[[tool.thing]]",
    'version = "8.8.8"',
    "",
    "[project.optional-dependencies]",
    'version = "7.7.7"',
    "",
  ].join("\n");

  const result = bumpPyprojectVersionText(text, bumpPatch);

  assert.deepEqual({ from: result.from, to: result.to }, { from: "0.2.0", to: "0.2.1" });
  assert.equal(
    result.text,
    text.replace('version = "0.2.0"  # release line', 'version = "0.2.1"  # release line'),
  );
});

test("bumpPyprojectVersionText keeps CRLF line endings", () => {
  const text = '[project]\r\nname = "backend"\r\nversion = "1.0.0"\r\n';
  const result = bumpPyprojectVersionText(text, bumpPatch);
  assert.equal(result.text, '[project]\r\nname = "backend"\r\nversion = "1.0.1"\r\n');
});

test("bumpPyprojectVersionText rejects a dynamic version", () => {
  const text = '[project]\nname = "backend"\ndynamic = ["version"]\n';
  assert.throws(() => bumpPyprojectVersionText(text, bumpPatch), /dynamic/);
});

test("bumpPyprojectVersionText rejects a missing [project] version", () => {
  const text = '[project]\nname = "backend"\n\n[tool.x]\nversion = "1.0.0"\n';
  assert.throws(() => bumpPyprojectVersionText(text, bumpPatch), /exactly once, found 0/);
});

test("bumpPyprojectVersionText rejects two [project] version lines", () => {
  const text = '[project]\nversion = "1.0.0"\nversion = "1.0.0"\n';
  assert.throws(() => bumpPyprojectVersionText(text, bumpPatch), /exactly once, found 2/);
});

test("readPyprojectName reads [project].name and ignores other tables", () => {
  const text = '[tool.x]\nname = "other"\n\n[project]\nname = "backend"\nversion = "1.0.0"\n';
  assert.equal(readPyprojectName(text), "backend");
  assert.equal(readPyprojectName('[project]\nversion = "1.0.0"\n'), undefined);
});

test("normalizePackageName follows PEP 503 for case and separators", () => {
  assert.equal(normalizePackageName("My_Pkg.X"), "my-pkg-x");
  assert.equal(normalizePackageName("backend"), "backend");
});

const LOCK = [
  "version = 1",
  'requires-python = ">=3.13"',
  "",
  "[[package]]",
  'name = "backend"',
  'version = "0.2.0"',
  'source = { virtual = "." }',
  "dependencies = [",
  '    { name = "alembic" },',
  "]",
  "",
  "[[package]]",
  'name = "alembic"',
  'version = "0.2.0"',
  'source = { registry = "https://pypi.org/simple" }',
  "",
].join("\n");

test("bumpUvLockRootVersionText changes only the root entry", () => {
  const out = bumpUvLockRootVersionText(LOCK, { name: "backend", from: "0.2.0", to: "0.2.1" });
  assert.equal(out, LOCK.replace('name = "backend"\nversion = "0.2.0"', 'name = "backend"\nversion = "0.2.1"'));
});

test("bumpUvLockRootVersionText accepts an editable root entry", () => {
  const editable = LOCK.replace('source = { virtual = "." }', 'source = { editable = "." }');
  const out = bumpUvLockRootVersionText(editable, { name: "backend", from: "0.2.0", to: "0.2.1" });
  assert.match(out, /name = "backend"\nversion = "0.2.1"\nsource = \{ editable = "\." \}/);
});

test("bumpUvLockRootVersionText matches the root name with PEP 503 normalization", () => {
  const lock = LOCK.replace('name = "backend"', 'name = "my-pkg"');
  const out = bumpUvLockRootVersionText(lock, { name: "My_Pkg", from: "0.2.0", to: "0.2.1" });
  assert.match(out, /name = "my-pkg"\nversion = "0.2.1"/);
});

test("bumpUvLockRootVersionText refuses a lock that is out of step", () => {
  assert.throws(
    () => bumpUvLockRootVersionText(LOCK, { name: "backend", from: "0.1.0", to: "0.1.1" }),
    /does not match pyproject.toml 0.1.0/,
  );
});

test("bumpUvLockRootVersionText refuses when there is no root entry", () => {
  assert.throws(
    () => bumpUvLockRootVersionText(LOCK, { name: "other", from: "0.2.0", to: "0.2.1" }),
    /exactly one root entry for "other", found 0/,
  );
});
