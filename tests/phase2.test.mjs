import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { normalizeGitHubRepository, readGitHubSkillSnapshot, refreshGitHubSource, validateGitRef } from "../apps/cli/dist/github.js";

const cli = path.resolve("apps/cli/dist/index.js");

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function runCli(cwd, ...args) {
  return spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8" });
}

test("normalizes GitHub repository URLs and validates refs", () => {
  assert.equal(normalizeGitHubRepository("https://github.com/anthropics/skills"), "https://github.com/anthropics/skills.git");
  assert.equal(normalizeGitHubRepository("vercel-labs/agent-skills.git"), "https://github.com/vercel-labs/agent-skills.git");
  assert.throws(() => normalizeGitHubRepository("https://example.com/org/repo"), /github\.com/);
  assert.doesNotThrow(() => validateGitRef("main"));
  assert.throws(() => validateGitRef("--upload-pack=evil"), /Invalid Git reference/);
  assert.throws(() => validateGitRef("../main"), /Invalid Git reference/);
});

test("refreshes a GitHub source from a local Git remote and records skills and license", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "acs-github-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const repository = path.join(root, "upstream");
  await mkdir(path.join(repository, "skills", "sample-skill"), { recursive: true });
  git(root, "init", "--quiet", "upstream");
  git(repository, "config", "user.email", "acs-test@example.invalid");
  git(repository, "config", "user.name", "ACS test");
  await writeFile(path.join(repository, "LICENSE"), "MIT License\n\nPermission is hereby granted, free of charge...");
  await writeFile(path.join(repository, "skills", "sample-skill", "SKILL.md"), "---\nname: sample-skill\ndescription: A fixture skill for source discovery.\n---\n\n# Sample\n");
  await writeFile(path.join(repository, "skills", "sample-skill", "skill.yaml"), "schemaVersion: 1\ncompatibility:\n  agents: [codex]\n  projectTypes: [node]\n");
  git(repository, "add", ".");
  git(repository, "commit", "--quiet", "-m", "Add fixture skill");
  const expectedCommit = git(repository, "rev-parse", "HEAD");

  const refreshed = await refreshGitHubSource({
    name: "fixture",
    type: "github",
    repository: pathToFileURL(repository).href,
    path: "skills",
  });

  assert.equal(refreshed.resolvedCommit, expectedCommit);
  assert.equal(refreshed.license, "MIT");
  assert.equal(refreshed.licenseFile, "LICENSE");
  assert.equal(refreshed.skills.length, 1);
  assert.deepEqual(refreshed.skills[0], {
    name: "sample-skill",
    description: "A fixture skill for source discovery.",
    path: "sample-skill",
    license: "MIT",
    toolCompatibility: { agents: ["codex"], projectTypes: ["node"] },
  });
});

test("reads a byte-preserving snapshot from a pinned commit", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "acs-snapshot-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const repository = path.join(root, "upstream");
  await mkdir(path.join(repository, "skills", "pinned-skill"), { recursive: true });
  git(root, "init", "--quiet", "upstream");
  git(repository, "config", "user.email", "acs-test@example.invalid");
  git(repository, "config", "user.name", "ACS test");
  const skillFile = "---\nname: pinned-skill\ndescription: Pinned snapshot fixture.\n---\n";
  await writeFile(path.join(repository, "skills", "pinned-skill", "SKILL.md"), skillFile);
  const binary = Buffer.from([0, 1, 2, 127, 128, 254, 255]);
  await writeFile(path.join(repository, "skills", "pinned-skill", "asset.bin"), binary);
  git(repository, "add", ".");
  git(repository, "commit", "--quiet", "-m", "Add pinned fixture");
  const commit = git(repository, "rev-parse", "HEAD");

  const files = await readGitHubSkillSnapshot(pathToFileURL(repository).href, commit, "skills/pinned-skill");
  assert.equal(files.get("SKILL.md").toString("utf8"), skillFile);
  assert.deepEqual(files.get("asset.bin"), binary);
  await assert.rejects(readGitHubSkillSnapshot(pathToFileURL(repository).href, commit, "../outside"), /Invalid repository Skill path/);
});

test("registers and lists a GitHub source without fetching its repository", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "acs-cli-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const added = runCli(root, "source", "add", "example", "octo/example", "--ref", "main", "--path", "skills");
  assert.equal(added.status, 0, added.stderr);
  const registry = await readFile(path.join(root, ".acs", "sources.yaml"), "utf8");
  assert.match(registry, /type: github/);
  assert.match(registry, /repository: https:\/\/github\.com\/octo\/example\.git/);
  assert.match(registry, /ref: main/);
  assert.match(registry, /path: skills/);
  const listed = runCli(root, "source", "list");
  assert.equal(listed.status, 0, listed.stderr);
  assert.match(listed.stdout, /not refreshed/);
});

test("installs local Skills with dependency resolution and enforces the lock integrity", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "acs-install-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const project = path.join(root, "project");
  const source = path.join(root, "personal-skills");
  await mkdir(path.join(source, "main-skill"), { recursive: true });
  await mkdir(path.join(source, "support-skill"), { recursive: true });
  await writeFile(path.join(source, "main-skill", "SKILL.md"), "---\nname: main-skill\ndescription: Main fixture.\ndependencies:\n  - support-skill\n---\n\nMain content v1.\n");
  await writeFile(path.join(source, "support-skill", "SKILL.md"), "---\nname: support-skill\ndescription: Support fixture.\n---\n\nSupport content.\n");
  await mkdir(project, { recursive: true });

  for (const result of [
    runCli(project, "init"),
    runCli(project, "source", "add", "personal", source),
    runCli(project, "add", "main-skill", "--source", "personal"),
  ]) assert.equal(result.status, 0, result.stderr);

  const installed = runCli(project, "install");
  assert.equal(installed.status, 0, installed.stderr);
  assert.match(await readFile(path.join(project, ".agents", "skills", "main-skill", "SKILL.md"), "utf8"), /Main content v1/);
  assert.match(await readFile(path.join(project, ".agents", "skills", "support-skill", "SKILL.md"), "utf8"), /Support content/);
  const lock = await readFile(path.join(project, ".ai-skills", "lock.yaml"), "utf8");
  assert.match(lock, /name: main-skill/);
  assert.match(lock, /name: support-skill/);
  assert.match(lock, /integrity: sha256-[a-f0-9]{64}/);

  const repeat = runCli(project, "install");
  assert.equal(repeat.status, 0, repeat.stderr);
  await writeFile(path.join(source, "main-skill", "SKILL.md"), "---\nname: main-skill\ndescription: Main fixture.\ndependencies:\n  - support-skill\n---\n\nChanged content.\n");
  const tampered = runCli(project, "install");
  assert.notEqual(tampered.status, 0);
  assert.match(tampered.stderr, /Integrity check failed for main-skill/);
});
