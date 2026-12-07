import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const cli = path.resolve("apps/cli/dist/index.js");
const startMarker = "<!-- acs:generated-skills:start -->";

function runCli(cwd, ...args) {
  return spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8" });
}

test("generates Codex and Claude Code skill directories and idempotent instruction blocks", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "acs-adapter-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const project = path.join(root, "project");
  const source = path.join(root, "skills");
  await mkdir(path.join(source, "review-helper"), { recursive: true });
  await mkdir(project, { recursive: true });
  await writeFile(path.join(source, "review-helper", "SKILL.md"), "---\nname: review-helper\ndescription: Review code using team conventions.\n---\n\nReview instructions.\n");
  for (const result of [
    runCli(project, "init"),
    runCli(project, "source", "add", "personal", source),
    runCli(project, "add", "review-helper", "--source", "personal"),
    runCli(project, "install"),
  ]) assert.equal(result.status, 0, result.stderr);

  await writeFile(path.join(project, "AGENTS.md"), "Existing Codex instructions.\n");
  await writeFile(path.join(project, "CLAUDE.md"), "Existing Claude instructions.\n");
  const first = runCli(project, "adapter", "generate");
  assert.equal(first.status, 0, first.stderr);
  const second = runCli(project, "adapter", "generate");
  assert.equal(second.status, 0, second.stderr);

  assert.match(await readFile(path.join(project, ".claude", "skills", "review-helper", "SKILL.md"), "utf8"), /Review instructions/);
  const agents = await readFile(path.join(project, "AGENTS.md"), "utf8");
  const claude = await readFile(path.join(project, "CLAUDE.md"), "utf8");
  assert.match(agents, /Existing Codex instructions/);
  assert.match(agents, /\.agents\/skills\/<skill-name>/);
  assert.match(agents, /`review-helper`/);
  assert.match(claude, /Existing Claude instructions/);
  assert.match(claude, /\.claude\/skills\/<skill-name>/);
  assert.match(claude, /`review-helper`/);
  assert.equal(agents.split(startMarker).length - 1, 1);
  assert.equal(claude.split(startMarker).length - 1, 1);
});

test("does not overwrite an unmanaged Claude Skill directory", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "acs-adapter-conflict-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const project = path.join(root, "project");
  const source = path.join(root, "skills");
  await mkdir(path.join(source, "conflict-skill"), { recursive: true });
  await mkdir(project, { recursive: true });
  await writeFile(path.join(source, "conflict-skill", "SKILL.md"), "---\nname: conflict-skill\ndescription: A conflict fixture.\n---\n");
  for (const result of [
    runCli(project, "init"),
    runCli(project, "source", "add", "personal", source),
    runCli(project, "add", "conflict-skill", "--source", "personal"),
    runCli(project, "install"),
  ]) assert.equal(result.status, 0, result.stderr);
  const target = path.join(project, ".claude", "skills", "conflict-skill");
  await mkdir(target, { recursive: true });
  await writeFile(path.join(target, "user-file.txt"), "keep me");
  const result = runCli(project, "adapter", "generate", "--agent", "claude-code");
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /unmanaged adapter Skill/);
  assert.equal(await readFile(path.join(target, "user-file.txt"), "utf8"), "keep me");
});
