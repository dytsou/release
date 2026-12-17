import fs from "node:fs";
import path from "node:path";
import { assertSafeRelativePath } from "./validate.mjs";

/**
 * Read the package.json at `packageJsonPath`, resolved against `baseDir`. Returns the
 * absolute path and the parsed object. Callers check the fields they need.
 */
export function readManifest(packageJsonPath, baseDir) {
  const rel = assertSafeRelativePath(packageJsonPath, "package-json-path");
  const abs = path.resolve(baseDir, rel);
  if (!fs.existsSync(abs)) {
    throw new Error(`package.json not found: ${abs}`);
  }
  return { abs, pkg: JSON.parse(fs.readFileSync(abs, "utf8")) };
}
