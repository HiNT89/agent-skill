import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";

const cli = path.resolve("apps/cli/dist/index.js");

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function runCli(cwd, env, ...args) {
  return spawnSync(process.execPath, [cli, ...args], { cwd, env, encoding: "utf8" });
}

test("analyzes a project, applies presets, validates config, and reports doctor status", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "acs-management-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const project = path.join(root, "web-project");
  await mkdir(project, { recursive: true });
  await writeFile(path.join(project, "package.json"), JSON.stringify({ name: "web-project", dependencies: { next: "15.0.0", react: "19.0.0" } }));
  const analyzed = runCli(project, process.env, "analyze");
  assert.equal(analyzed.status, 0, analyzed.stderr);
  assert.match(analyzed.stdout, /Project type: nextjs/);
  assert.match(analyzed.stdout, /Suggested preset: nextjs/);

  const initialized = runCli(project, process.env, "init");
  assert.equal(initialized.status, 0, initialized.stderr);
  const applied = runCli(project, process.env, "preset", "apply", "react", "--replace");
  assert.equal(applied.status, 0, applied.stderr);
  const config = await readFile(path.join(project, ".ai-skills", "config.yaml"), "utf8");
  assert.match(config, /preset: react/);
  assert.match(config, /react-best-practices/);
  const valid = runCli(project, process.env, "validate");
  assert.notEqual(valid.status, 0);
  assert.match(valid.stderr, /not backed by a local source or project reference/);
  const doctor = runCli(project, process.env, "doctor");
  assert.notEqual(doctor.status, 0);
  assert.match(doctor.stdout, /FAIL\tProject validation/);
});

test("imports snapshots, creates an attributed Personal Fork, and compares upstream changes", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "acs-lifecycle-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const project = path.join(root, "project");
  const repository = path.join(root, "upstream");
  await mkdir(path.join(repository, "skills", "upstream-skill"), { recursive: true });
  await mkdir(path.join(root, "personal"), { recursive: true });
  await mkdir(project, { recursive: true });
  git(root, "init", "--quiet", "upstream");
  git(repository, "config", "user.email", "acs-test@example.invalid");
  git(repository, "config", "user.name", "ACS test");
  await writeFile(path.join(repository, "LICENSE"), "MIT License\n\nPermission is hereby granted, free of charge...");
  await writeFile(path.join(repository, "skills", "upstream-skill", "SKILL.md"), "---\nname: upstream-skill\ndescription: External workflow.\n---\n\nUpstream body.\n");
  git(repository, "add", ".");
  git(repository, "commit", "--quiet", "-m", "Add upstream fixture");

  const upstreamUrl = "https://github.com/octo/fixture.git";
  const gitConfigKey = `url.${pathToFileURL(`${repository}${path.sep}`).href}.insteadOf`;
  const env = { ...process.env, GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: gitConfigKey, GIT_CONFIG_VALUE_0: upstreamUrl };
  for (const result of [
    runCli(project, env, "init"),
    runCli(project, env, "source", "add", "personal", path.join(root, "personal")),
    runCli(project, env, "source", "add", "upstream", "octo/fixture", "--path", "skills"),
    runCli(project, env, "source", "refresh", "upstream"),
  ]) assert.equal(result.status, 0, result.stderr);

  const imported = runCli(project, env, "skill", "import", "upstream-skill", "--source", "upstream", "--target", "personal");
  assert.equal(imported.status, 0, imported.stderr);
  const forked = runCli(project, env, "skill", "fork", "upstream-skill", "--source", "upstream", "--target", "personal", "--as", "custom-skill");
  assert.equal(forked.status, 0, forked.stderr);
  const forkManifest = await readFile(path.join(root, "personal", "custom-skill", "SKILL.md"), "utf8");
  assert.match(forkManifest, /ownership: personal/);
  assert.match(forkManifest, /version: 0\.1\.0/);
  assert.match(await readFile(path.join(root, "personal", "custom-skill", ".acs-origin.yaml"), "utf8"), /personal-fork/);

  const same = runCli(project, env, "skill", "compare", "custom-skill", "--target", "personal");
  assert.equal(same.status, 0, same.stderr);
  assert.match(same.stdout, /changed/);

  await mkdir(path.join(repository, "skills", "upstream-skill", "references"), { recursive: true });
  await writeFile(path.join(repository, "skills", "upstream-skill", "references", "new.md"), "New upstream reference.\n");
  git(repository, "add", ".");
  git(repository, "commit", "--quiet", "-m", "Add upstream reference");
  const refreshed = runCli(project, env, "source", "refresh", "upstream");
  assert.equal(refreshed.status, 0, refreshed.stderr);
  const changed = runCli(project, env, "skill", "compare", "custom-skill", "--target", "personal");
  assert.equal(changed.status, 0, changed.stderr);
  assert.match(changed.stdout, /\+ references\/new\.md/);
});
