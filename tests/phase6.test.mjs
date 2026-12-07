import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { serveDashboard } from "../apps/cli/dist/ecosystem.js";

const cli = path.resolve("apps/cli/dist/index.js");

function runCli(cwd, ...args) {
  return spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8" });
}

async function setupProject(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "acs-ecosystem-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const project = path.join(root, "project");
  const source = path.join(root, "skills");
  await mkdir(path.join(source, "quality-skill", "references"), { recursive: true });
  await mkdir(project, { recursive: true });
  await writeFile(path.join(source, "quality-skill", "SKILL.md"), "---\nname: quality-skill\ndescription: This skill reviews a project and explains concrete improvements for maintainable code.\nversion: 1.2.0\ncategory: core\ntags: [review, quality]\nlicense: MIT\n---\n\n## Inspect\nRead the project structure and identify the relevant code.\n\n## Improve\nExplain actionable changes and cite the files that need updates.\n");
  await writeFile(path.join(source, "quality-skill", "skill.yaml"), "schemaVersion: 1\ncompatibility:\n  agents: [codex]\n  projectTypes: [react]\n  minCliVersion: 0.1.0\n");
  await writeFile(path.join(source, "quality-skill", "references", "checklist.md"), "Review checklist.\n");
  for (const result of [runCli(project, "init"), runCli(project, "source", "add", "personal", source)]) {
    assert.equal(result.status, 0, result.stderr);
  }
  const configPath = path.join(project, ".ai-skills", "config.yaml");
  await writeFile(configPath, (await readFile(configPath, "utf8")).replace("type: custom", "type: react"));
  const added = runCli(project, "add", "quality-skill", "--source", "personal");
  assert.equal(added.status, 0, added.stderr);
  const installed = runCli(project, "install");
  assert.equal(installed.status, 0, installed.stderr);
  return { root, project };
}

test("scores Skills, checks compatibility metadata, and exports a catalog", async (t) => {
  const { project } = await setupProject(t);
  const codex = runCli(project, "compatibility", "--agent", "codex");
  assert.equal(codex.status, 0, codex.stderr);
  assert.match(codex.stdout, /COMPATIBLE\tquality-skill/);
  const allAgents = runCli(project, "compatibility");
  assert.notEqual(allAgents.status, 0);
  assert.match(allAgents.stdout, /INCOMPATIBLE\tquality-skill/);

  const scored = runCli(project, "skill", "score", "quality-skill", "--source", "personal");
  assert.equal(scored.status, 0, scored.stderr);
  assert.match(scored.stdout, /quality-skill: (8[0-9]|9[0-9]|100)\/100/);

  const exported = runCli(project, "catalog", "export");
  assert.equal(exported.status, 0, exported.stderr);
  const catalog = JSON.parse(await readFile(path.join(project, "acs-catalog.json"), "utf8"));
  assert.equal(catalog.schemaVersion, 1);
  assert.equal(catalog.skills[0].name, "quality-skill");
  assert.equal(catalog.skills[0].source.name, "personal");
  assert.equal(catalog.skills[0].license, "MIT");
  assert.deepEqual(catalog.skills[0].toolCompatibility, { agents: ["codex"], projectTypes: ["react"], minCliVersion: "0.1.0" });
  const overwrite = runCli(project, "catalog", "export");
  assert.notEqual(overwrite.status, 0);
  const force = runCli(project, "catalog", "export", "--force");
  assert.equal(force.status, 0, force.stderr);
});

test("serves a read-only local catalog dashboard and JSON API", async (t) => {
  const { project } = await setupProject(t);
  const server = await serveDashboard(project, 0);
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const info = server.address();
  assert.ok(info && typeof info === "object");
  const address = `http://127.0.0.1:${info.port}`;
  const page = await fetch(address);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /AI Coding Skills/);
  const api = await fetch(`${address}/api/catalog`);
  assert.equal(api.status, 200);
  const catalog = await api.json();
  assert.equal(catalog.skills[0].name, "quality-skill");
  const write = await fetch(`${address}/api/catalog`, { method: "POST" });
  assert.equal(write.status, 405);
});
