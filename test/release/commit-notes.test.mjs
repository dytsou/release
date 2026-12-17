import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildCommitNotes } from "../../lib/release/commit-notes.mjs";

// Commits and annotated tags get fixed dates, so the tag order (by creation date) is stable.
function git(cwd, args, date) {
  execFileSync("/usr/bin/git", args, {
    cwd,
    stdio: "ignore",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "test",
      GIT_AUTHOR_EMAIL: "test@example.invalid",
      GIT_COMMITTER_NAME: "test",
      GIT_COMMITTER_EMAIL: "test@example.invalid",
      GIT_AUTHOR_DATE: date,
      GIT_COMMITTER_DATE: date,
    },
  });
}

function repoWith(steps) {
  const dir = mkdtempSync(path.join(tmpdir(), "commit-notes-"));
  git(dir, ["init", "-q"], "2026-01-01T00:00:00Z");
  for (const step of steps) {
    if (step.commit) git(dir, ["commit", "-q", "--allow-empty", "-m", step.commit], step.date);
    if (step.tag) git(dir, ["tag", "-a", step.tag, "-m", step.tag], step.date);
  }
  return dir;
}

// buildCommitNotes reads the repository in the current directory, as the action does.
function notesIn(dir, version) {
  const before = process.cwd();
  process.chdir(dir);
  try {
    return buildCommitNotes(version);
  } finally {
    process.chdir(before);
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the first release, with no earlier tag, says it is the initial release", () => {
  const dir = repoWith([
    { commit: "feat: first", date: "2026-01-01T00:00:00Z" },
    { tag: "v1.0.0", date: "2026-01-01T00:00:00Z" },
  ]);
  const notes = notesIn(dir, "1.0.0");
  assert.match(notes, /^## Release 1\.0\.0\n\nInitial release\./);
  assert.doesNotMatch(notes, /Changes since/);
});

test("the notes list the commits since the previous tag and redact token shapes", () => {
  const dir = repoWith([
    { commit: "feat: first", date: "2026-01-01T00:00:00Z" },
    { tag: "v1.0.0", date: "2026-01-01T00:00:00Z" },
    { commit: "fix: second", date: "2026-02-01T00:00:00Z" },
    { commit: "chore: ghp_abcdefghijklmnopqrstuvwxyz0123", date: "2026-02-02T00:00:00Z" },
    { tag: "v1.1.0", date: "2026-02-02T00:00:00Z" },
  ]);
  const notes = notesIn(dir, "1.1.0");
  assert.match(notes, /^## Release 1\.1\.0\n\n### Changes since v1\.0\.0\n/);
  assert.match(notes, /^- fix: second$/m);
  assert.match(notes, /^- chore: \[redacted\]$/m);
  assert.doesNotMatch(notes, /feat: first/, "commits before the previous tag are not listed");
  assert.doesNotMatch(notes, /ghp_/, "token shapes must not reach the release notes");
});
