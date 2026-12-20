import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { bumpPackageJsonFiles } from "../../lib/bump/bump-package-json.mjs";
import { parseJsonPaths } from "../../lib/bump/version-inputs.mjs";

function makeWorkspace(files) {
  const dir = mkdtempSync(path.join(tmpdir(), "bump-json-"));
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return dir;
}

const serverCard = {
  serverInfo: { name: "dy.tsou.me", version: "2.6.2" },
  description: "Personal portfolio",
  capabilities: { tools: true },
};
const cardPath = "public/.well-known/mcp/server-card.json";

test("parseJsonPaths reads file#dotted.key and defaults the key to version", () => {
  const dir = makeWorkspace({});
  try {
    assert.deepEqual(parseJsonPaths(`${cardPath}#serverInfo.version\n package.json , ./package.json`, dir), [
      { rel: cardPath, keys: ["serverInfo", "version"] },
      { rel: "package.json", keys: ["version"] },
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("parseJsonPaths rejects an empty file or key segment and parent-directory paths", () => {
  assert.throws(() => parseJsonPaths("card.json#"), /must be path or path#dotted.key/);
  assert.throws(() => parseJsonPaths("card.json#serverInfo..version"), /must be path or path#dotted.key/);
  assert.throws(() => parseJsonPaths("#serverInfo.version"), /must be path or path#dotted.key/);
  assert.throws(() => parseJsonPaths("../card.json#serverInfo.version"), /must not contain/);
});

test("bumpPackageJsonFiles bumps only the nested version and keeps the rest of the file", () => {
  const dir = makeWorkspace({ [cardPath]: `${JSON.stringify(serverCard, null, 2)}\n` });
  try {
    const jsonPaths = parseJsonPaths(`${cardPath}#serverInfo.version`, dir);
    assert.deepEqual(bumpPackageJsonFiles({ workspace: dir, paths: [], jsonPaths }), [
      { path: cardPath, version: "2.6.3" },
    ]);
    assert.deepEqual(JSON.parse(readFileSync(path.join(dir, cardPath), "utf8")), {
      ...serverCard,
      serverInfo: { name: "dy.tsou.me", version: "2.6.3" },
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("bumpPackageJsonFiles writes nothing when a json-path key is missing", () => {
  const original = `${JSON.stringify(serverCard, null, 2)}\n`;
  const dir = makeWorkspace({
    "package.json": `${JSON.stringify({ name: "site", version: "2.6.2" }, null, 2)}\n`,
    [cardPath]: original,
  });
  try {
    const jsonPaths = parseJsonPaths(`${cardPath}#serverInfo.missing`, dir);
    assert.throws(
      () => bumpPackageJsonFiles({ workspace: dir, paths: ["package.json"], jsonPaths }),
      /Missing string "serverInfo.missing"/,
    );
    assert.equal(readFileSync(path.join(dir, cardPath), "utf8"), original);
    assert.equal(JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")).version, "2.6.2");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("bumpPackageJsonFiles bumps package.json and the server card together, package.json first", () => {
  const dir = makeWorkspace({
    "package.json": `${JSON.stringify({ name: "site", version: "2.6.2" }, null, 2)}\n`,
    [cardPath]: `${JSON.stringify(serverCard, null, 2)}\n`,
  });
  try {
    const jsonPaths = parseJsonPaths(`${cardPath}#serverInfo.version`, dir);
    assert.deepEqual(bumpPackageJsonFiles({ workspace: dir, paths: ["package.json"], jsonPaths }), [
      { path: "package.json", version: "2.6.3" },
      { path: cardPath, version: "2.6.3" },
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
