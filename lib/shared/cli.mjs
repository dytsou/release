import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Run `main` when the calling module is the script being executed. A thrown error
 * becomes a GitHub Actions error annotation and exit status 1.
 */
export function runAsCli(importMetaUrl, main) {
  const isMain =
    process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(importMetaUrl);
  if (!isMain) return;
  try {
    main();
  } catch (err) {
    console.error(`::error::${err.message}`);
    process.exit(1);
  }
}
