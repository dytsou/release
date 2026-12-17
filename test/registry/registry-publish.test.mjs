import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "lib", "registry", "registry-publish.sh");

// Runs the publish script with fake npm/pnpm that only log their arguments.
// `viewExists` puts the version on the registry from the start. `existsAfterPublish`
// puts it there once a publish was attempted. `publishStatus` is pnpm publish's exit code.
function publish({
  kind = "npmjs",
  token = "",
  oidc = false,
  name = "immerslides",
  version = "1.0.0",
  scope = "",
  access,
  skipIfExists = true,
  viewExists = false,
  existsAfterPublish = false,
  publishStatus = 0,
} = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "registry-publish-"));
  try {
    const bin = path.join(dir, "bin");
    const log = path.join(dir, "calls.log");
    const output = path.join(dir, "github-output");
    const attempted = path.join(dir, "publish-attempted");
    mkdirSync(bin);
    writeFileSync(output, "");
    const fake = (fileName, body) => {
      const file = path.join(bin, fileName);
      writeFileSync(file, `#!/usr/bin/env bash\necho "${fileName} $*" >> "${log}"\n${body}\n`);
      chmodSync(file, 0o755);
    };
    fake(
      "npm",
      [
        'if [[ "$1" == "view" ]]; then',
        '  if [[ "$FAKE_VIEW_EXISTS" == "1" ]]; then exit 0; fi',
        '  if [[ "$FAKE_EXISTS_AFTER_PUBLISH" == "1" && -f "$FAKE_ATTEMPTED" ]]; then exit 0; fi',
        "  exit 1",
        "fi",
        "exit 0",
      ].join("\n"),
    );
    fake(
      "pnpm",
      [
        'if [[ "$1" == "publish" ]]; then',
        '  touch "$FAKE_ATTEMPTED"',
        '  exit "$FAKE_PUBLISH_STATUS"',
        "fi",
        "exit 0",
      ].join("\n"),
    );
    const env = {
      PATH: `${bin}:${path.dirname(process.execPath)}:/usr/bin:/bin`,
      HOME: dir,
      GITHUB_OUTPUT: output,
      INPUT_REGISTRY_KIND: kind,
      INPUT_PACKAGE_NAME: name,
      INPUT_PACKAGE_VERSION: version,
      INPUT_PACKAGE_SCOPE: scope,
      INPUT_SKIP_IF_EXISTS: String(skipIfExists),
      INPUT_INSTALL_DEPS: "false",
      INPUT_VERIFY_PACK: "false",
      NODE_AUTH_TOKEN: token,
      FAKE_VIEW_EXISTS: viewExists ? "1" : "0",
      FAKE_EXISTS_AFTER_PUBLISH: existsAfterPublish ? "1" : "0",
      FAKE_ATTEMPTED: attempted,
      FAKE_PUBLISH_STATUS: String(publishStatus),
    };
    if (access !== undefined) env.INPUT_NPM_ACCESS = access;
    if (oidc) env.ACTIONS_ID_TOKEN_REQUEST_URL = "https://oidc.example.invalid/token";
    const result = spawnSync("/bin/bash", [script], { env, encoding: "utf8" });
    const calls = existsSync(log) ? readFileSync(log, "utf8") : "";
    return {
      status: result.status,
      stdout: result.stdout,
      stderr: result.stderr,
      calls,
      output: readFileSync(output, "utf8"),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("npmjs with trusted publishing publishes without writing a token", () => {
  const result = publish({ oidc: true });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.calls, /^pnpm publish .*--tag latest/m);
  assert.doesNotMatch(result.calls, /_authToken/, "no token may be written for OIDC");
});

test("npmjs with a token writes the token and publishes", () => {
  const result = publish({ token: "npm_example_token" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.calls, /npm config set \/\/registry\.npmjs\.org\/:_authToken/);
  assert.match(result.calls, /^pnpm publish /m);
});

test("npmjs without a token and without OIDC fails with a clear message", () => {
  const result = publish({});
  assert.equal(result.status, 1);
  assert.match(result.stderr, /id-token: write/);
  assert.doesNotMatch(result.calls, /^pnpm publish /m);
});

test("GitHub Packages still requires a token", () => {
  const result = publish({ kind: "github-packages", oidc: true });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /token is required for github-packages/);
});

test("a successful publish records published=true and the registry", () => {
  const result = publish({ oidc: true });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.output, /^exists=false$/m);
  assert.match(result.output, /^registry=https:\/\/registry\.npmjs\.org$/m);
  assert.match(result.output, /^skipped=false$/m);
  assert.match(result.output, /^published=true$/m);
});

test("a version already on the registry is skipped without publishing", () => {
  const result = publish({ oidc: true, viewExists: true });
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.calls, /^pnpm publish /m);
  assert.match(result.output, /^exists=true$/m);
  assert.match(result.output, /^skipped=true$/m);
  assert.match(result.output, /^published=false$/m);
});

test("skip-if-exists false publishes over a version already on the registry", () => {
  const result = publish({ oidc: true, viewExists: true, skipIfExists: false });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.calls, /^pnpm publish /m);
  assert.match(result.output, /^skipped=false$/m);
  assert.match(result.output, /^published=true$/m);
});

test("a failed publish whose version then appears on the registry counts as a skip", () => {
  const result = publish({ oidc: true, publishStatus: 1, existsAfterPublish: true });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /treating as skip/);
  assert.match(result.output, /^skipped=true$/m);
  assert.match(result.output, /^published=false$/m);
});

test("a failed publish that leaves no version on the registry fails", () => {
  const result = publish({ token: "npm_example_token", publishStatus: 1 });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /::error::Publish to npmjs failed/);
  assert.match(result.output, /^published=false$/m);
  assert.doesNotMatch(result.output, /^published=true$/m);
});

test("a scoped package points its scope at the registry", () => {
  const result = publish({ oidc: true, name: "@immer/slides", scope: "@immer" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.calls, /^npm config set @immer:registry https:\/\/registry\.npmjs\.org$/m);
});

test("npm-access restricted is passed to the npmjs publish", () => {
  const result = publish({ oidc: true, access: "restricted" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.calls, /^pnpm publish --access restricted /m);
});

test("npm-access must be public or restricted, and nothing runs before that check", () => {
  const result = publish({ oidc: true, access: "private" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /npm-access must be public or restricted/);
  assert.equal(result.calls, "");
});

test("an invalid package name is rejected before any command runs", () => {
  const result = publish({ oidc: true, name: "bad name;rm" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Invalid package name for publish/);
  assert.equal(result.calls, "");
});

test("GitHub Packages publishes to its registry without --access", () => {
  const result = publish({ kind: "github-packages", token: "example_token" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(
    result.calls,
    /^pnpm publish --no-git-checks --tag latest --registry https:\/\/npm\.pkg\.github\.com$/m,
  );
  assert.doesNotMatch(result.calls, /--access/);
});

test("a prerelease publishes under its identifier dist-tag", () => {
  const result = publish({ oidc: true, version: "1.2.0-beta.1" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.calls, /^pnpm publish .*--tag beta /m);
});
