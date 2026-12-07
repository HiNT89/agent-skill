import { execFileSync } from "node:child_process";
import * as nodeFs from "node:fs";
import { lstat, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  parseSkillFrontmatter,
  parseYaml,
  stringifyYaml,
  validateSkillManifest,
  validateSkillMetadata,
  validateSourceRegistry,
  type GitHubSkillSource,
  type LocalSkillSource,
  type SkillSource,
  type SourceRegistry,
  type ValidationIssue,
} from "@acs/core";
import { readGitHubSkillSnapshot } from "./github.js";

interface OriginMetadata {
  schemaVersion: 1;
  ownership: "imported" | "personal-fork";
  upstream: {
    source: string;
    repository: string;
    path: string;
    ref: string;
    commit: string;
    license: string;
  };
  importedAt: string;
}

const presetSkills: Record<string, string[]> = {
  react: ["project-analyzer", "react-best-practices", "frontend-performance", "code-review"],
  nextjs: ["project-analyzer", "nextjs-development", "react-best-practices", "code-review"],
  nestjs: ["project-analyzer", "nestjs-architecture", "api-design", "backend-security", "code-review"],
  fullstack: ["project-analyzer", "react-best-practices", "nestjs-architecture", "api-design", "database-design", "code-review"],
  custom: [],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function projectTypeFromFiles(root: string): { type: string; preset: string; evidence: string[] } {
  const evidence: string[] = [];
  let packageJson: Record<string, unknown> = {};
  try {
    packageJson = JSON.parse(nodeFs.readFileSync(path.join(root, "package.json"), "utf8")) as Record<string, unknown>;
    evidence.push("package.json");
  } catch {
    // Projects without package.json can still be identified by their build files.
  }
  const deps = {
    ...(isRecord(packageJson.dependencies) ? packageJson.dependencies : {}),
    ...(isRecord(packageJson.devDependencies) ? packageJson.devDependencies : {}),
  };
  if (typeof deps.next === "string") return { type: "nextjs", preset: "nextjs", evidence: ["package.json: next"] };
  if (typeof deps["@nestjs/core"] === "string") return { type: "nestjs", preset: "nestjs", evidence: ["package.json: @nestjs/core"] };
  if (typeof deps.react === "string") return { type: "react", preset: "react", evidence: ["package.json: react"] };
  const exists = (file: string): boolean => {
    try { return nodeFs.statSync(path.join(root, file)).isFile(); } catch { return false; }
  };
  if (exists("pnpm-workspace.yaml") || exists("lerna.json")) return { type: "monorepo", preset: "fullstack", evidence: ["workspace configuration"] };
  if (exists("pyproject.toml")) return { type: "python", preset: "custom", evidence: ["pyproject.toml"] };
  if (exists("go.mod")) return { type: "go", preset: "custom", evidence: ["go.mod"] };
  if (exists("Cargo.toml")) return { type: "rust", preset: "custom", evidence: ["Cargo.toml"] };
  if (exists("pom.xml") || exists("build.gradle")) return { type: "jvm", preset: "custom", evidence: ["JVM build file"] };
  return { type: "unknown", preset: "custom", evidence: evidence.length ? evidence : ["no recognized project manifest"] };
}

export async function analyzeProject(root = process.cwd()): Promise<void> {
  const result = projectTypeFromFiles(root);
  console.log(`Project type: ${result.type}`);
  console.log(`Suggested preset: ${result.preset}`);
  console.log(`Detected from: ${result.evidence.join(", ")}`);
}

async function readProjectConfig(root: string): Promise<Record<string, unknown>> {
  let parsed: unknown;
  try {
    parsed = parseYaml(await readFile(path.join(root, ".ai-skills", "config.yaml"), "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new Error("Project configuration not found. Run acs init first.");
    throw error;
  }
  if (!isRecord(parsed)) throw new Error("Project config must be a YAML object.");
  return parsed;
}

export async function listPresets(): Promise<void> {
  for (const [name, skills] of Object.entries(presetSkills)) console.log(`${name}\t${skills.length ? skills.join(", ") : "custom skill selection"}`);
}

export async function applyPreset(name: string | undefined, root = process.cwd(), replace = false): Promise<void> {
  if (!name || !presetSkills[name]) throw new Error(`Unknown preset. Choose one of: ${Object.keys(presetSkills).join(", ")}.`);
  const config = await readProjectConfig(root);
  if (!isRecord(config.skills)) throw new Error("Project config is missing the skills section.");
  const current = config.skills.include;
  if (!Array.isArray(current) || current.some((item) => typeof item !== "string")) throw new Error("Project config skills.include must be a list of names.");
  const next = replace ? [] : [...current as string[]];
  for (const skill of presetSkills[name]) if (!next.includes(skill)) next.push(skill);
  config.skills.include = next;
  const settings = isRecord(config.settings) ? config.settings : {};
  config.settings = { ...settings, preset: name };
  await writeFile(path.join(root, ".ai-skills", "config.yaml"), stringifyYaml(config), "utf8");
  console.log(`Applied ${name} preset (${replace ? "replaced" : "merged"} selection): ${presetSkills[name].join(", ") || "no preset Skills"}`);
}

async function readRegistry(root: string): Promise<SourceRegistry> {
  let parsed: unknown;
  try {
    parsed = parseYaml(await readFile(path.join(root, ".acs", "sources.yaml"), "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { schemaVersion: 1, sources: [] };
    throw error;
  }
  const issues = validateSourceRegistry(parsed);
  if (issues.length) throw new Error(`Invalid source registry: ${issues.map((i) => `${i.field}: ${i.message}`).join("; ")}`);
  return parsed as SourceRegistry;
}

function validateProjectConfig(config: Record<string, unknown>): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (config.schemaVersion !== 1) issues.push({ field: "schemaVersion", message: "Expected schema version 1." });
  if (!isRecord(config.project)) issues.push({ field: "project", message: "Expected a project object." });
  else {
    if (typeof config.project.name !== "string" || !config.project.name.trim()) issues.push({ field: "project.name", message: "A project name is required." });
    if (typeof config.project.type !== "string" || !config.project.type.trim()) issues.push({ field: "project.type", message: "A project type is required." });
  }
  if (!isRecord(config.skills)) issues.push({ field: "skills", message: "Expected a skills object." });
  else for (const key of ["include", "exclude"]) {
    const value = config.skills[key];
    if (!Array.isArray(value) || value.some((name) => typeof name !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name))) {
      issues.push({ field: `skills.${key}`, message: "Expected a list of kebab-case Skill names." });
    }
  }
  if (config.agents !== undefined && (!isRecord(config.agents) || Object.values(config.agents).some((value) => typeof value !== "boolean"))) {
    issues.push({ field: "agents", message: "Agent enablement values must be booleans." });
  }
  if (config.settings !== undefined && (!isRecord(config.settings) || Object.entries(config.settings).some(([key, value]) => key !== "preset" && typeof value !== "boolean"))) {
    issues.push({ field: "settings", message: "Setting values must be booleans, except for the preset name." });
  }
  return issues;
}

async function validateLocalSource(source: LocalSkillSource, root: string, issues: string[]): Promise<void> {
  const directory = path.isAbsolute(source.path) ? source.path : path.resolve(root, source.path);
  try {
    const sourceInfo = await lstat(directory);
    if (!sourceInfo.isDirectory() || sourceInfo.isSymbolicLink()) throw new Error("must be a real directory");
    for (const name of await readdir(directory)) {
      const skillDirectory = path.join(directory, name);
      const skillInfo = await lstat(skillDirectory);
      if (!skillInfo.isDirectory() || skillInfo.isSymbolicLink()) continue;
      let text: string;
      try { text = await readFile(path.join(skillDirectory, "SKILL.md"), "utf8"); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
        throw error;
      }
      const manifest = parseSkillFrontmatter(text);
      const errors = validateSkillManifest(manifest);
      if (errors.length) issues.push(`${source.name}/${name}: ${errors.map((i) => `${i.field}: ${i.message}`).join(", ")}`);
      else if (manifest?.name !== name) issues.push(`${source.name}/${name}: folder name does not match SKILL.md name ${String(manifest?.name)}.`);
      try {
        const metadata = parseYaml(await readFile(path.join(skillDirectory, "skill.yaml"), "utf8"));
        const metadataIssues = validateSkillMetadata(metadata);
        if (metadataIssues.length) issues.push(`${source.name}/${name}/skill.yaml: ${metadataIssues.map((i) => `${i.field}: ${i.message}`).join(", ")}`);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") issues.push(`${source.name}/${name}/skill.yaml: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  } catch (error) {
    issues.push(`${source.name}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export async function validateProject(root = process.cwd()): Promise<string[]> {
  const issues: string[] = [];
  let config: Record<string, unknown>;
  try { config = await readProjectConfig(root); }
  catch (error) { return [error instanceof Error ? error.message : String(error)]; }
  issues.push(...validateProjectConfig(config).map((issue) => `${issue.field}: ${issue.message}`));
  const registry = await readRegistry(root);
  for (const source of registry.sources) {
    if (source.type === "local") await validateLocalSource(source, root, issues);
    else {
      if (!source.resolvedCommit) issues.push(`${source.name}: GitHub source has not been refreshed.`);
      if (!source.skills?.length) issues.push(`${source.name}: no valid Skills discovered.`);
    }
  }
  const include = isRecord(config.skills) && Array.isArray(config.skills.include) ? config.skills.include as string[] : [];
  const exclude = isRecord(config.skills) && Array.isArray(config.skills.exclude) ? new Set(config.skills.exclude as string[]) : new Set<string>();
  let references: unknown[] = [];
  try {
    const document = parseYaml(await readFile(path.join(root, ".ai-skills", "references.yaml"), "utf8"));
    if (!isRecord(document) || document.schemaVersion !== 1 || !Array.isArray(document.references)) throw new Error("Invalid references registry schema.");
    references = document.references;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") issues.push(error instanceof Error ? error.message : String(error));
  }
  const referenced = new Set(references.filter(isRecord).map((item) => item.name).filter((name): name is string => typeof name === "string"));
  for (const name of include.filter((entry) => !exclude.has(entry))) {
    const localAvailable = registry.sources.some((source) => source.type === "local" && nodeFs.existsSync(path.join(path.isAbsolute(source.path) ? source.path : path.resolve(root, source.path), name, "SKILL.md")));
    if (!localAvailable && !referenced.has(name)) issues.push(`${name}: included Skill is not backed by a local source or project reference.`);
  }
  try { await lstat(path.join(root, ".ai-skills", "lock.yaml")); }
  catch { issues.push("Project lockfile is missing."); }
  return issues;
}

export async function runValidation(root = process.cwd()): Promise<void> {
  const issues = await validateProject(root);
  if (issues.length) {
    console.error(`Project validation found ${issues.length} issue(s):`);
    for (const issue of issues) console.error(`  - ${issue}`);
    process.exitCode = 1;
  } else console.log("Project configuration, sources, Skills, and references are valid.");
}

export async function runDoctor(root = process.cwd()): Promise<void> {
  const checks: Array<[string, boolean, string]> = [];
  checks.push(["Node.js 20+", Number(process.versions.node.split(".")[0]) >= 20, process.versions.node]);
  try {
    const version = execFileSync("git", ["--version"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], windowsHide: true }).trim();
    checks.push(["Git CLI", true, version]);
  } catch { checks.push(["Git CLI", false, "not found in PATH"]); }
  try {
    await readProjectConfig(root);
    checks.push(["Project config", true, ".ai-skills/config.yaml"]);
  } catch (error) { checks.push(["Project config", false, error instanceof Error ? error.message : String(error)]); }
  let validation: string[];
  try { validation = await validateProject(root); }
  catch (error) { validation = [error instanceof Error ? error.message : String(error)]; }
  checks.push(["Project validation", validation.length === 0, validation.length ? `${validation.length} issue(s)` : "passed"]);
  for (const [name, okay, detail] of checks) console.log(`${okay ? "PASS" : "FAIL"}\t${name}\t${detail}`);
  if (checks.some(([, okay]) => !okay)) process.exitCode = 1;
}

async function readLocalFiles(directory: string): Promise<Map<string, Buffer>> {
  const files = new Map<string, Buffer>();
  async function visit(current: string, prefix: string): Promise<void> {
    for (const name of await readdir(current)) {
      const absolute = path.join(current, name);
      const relative = prefix ? `${prefix}/${name}` : name;
      const info = await lstat(absolute);
      if (info.isSymbolicLink()) throw new Error(`Symbolic links are not allowed in Skill snapshots: ${relative}`);
      if (info.isDirectory()) await visit(absolute, relative);
      else if (info.isFile()) files.set(relative, await readFile(absolute));
    }
  }
  await visit(directory, "");
  return files;
}

function localSourcePath(source: LocalSkillSource, root: string): string {
  return path.isAbsolute(source.path) ? source.path : path.resolve(root, source.path);
}

async function loadOrigins(target: LocalSkillSource, source: GitHubSkillSource, root: string, skillName: string, mode: "imported" | "personal-fork", forkName?: string): Promise<void> {
  if (!source.resolvedCommit || !source.skills) throw new Error(`Source has not been refreshed. Run acs source refresh ${source.name}.`);
  const matches = source.skills.filter((skill) => skill.name === skillName);
  if (matches.length !== 1) throw new Error(matches.length ? `Skill name is ambiguous in source: ${skillName}` : `Skill not found in ${source.name}: ${skillName}`);
  const entry = matches[0];
  const repositoryPath = [source.path, entry.path === "." ? "" : entry.path].filter(Boolean).join("/") || ".";
  const files = await readGitHubSkillSnapshot(source.repository, source.resolvedCommit, repositoryPath);
  const markdown = files.get("SKILL.md")?.toString("utf8");
  if (!markdown) throw new Error(`Upstream Skill is missing SKILL.md: ${skillName}`);
  const manifest = parseSkillFrontmatter(markdown);
  const errors = validateSkillManifest(manifest);
  if (errors.length || !manifest) throw new Error(`Upstream Skill metadata is invalid: ${errors.map((i) => i.message).join("; ")}`);
  const name = forkName ?? skillName;
  const skillDirectory = path.join(localSourcePath(target, root), name);
  await mkdir(skillDirectory, { recursive: false });
  try {
    if (mode === "personal-fork") {
      const frontmatterMatch = markdown.match(/^(\uFEFF?---\s*\r?\n[\s\S]*?\r?\n---(?:\r?\n|$))/);
      if (!frontmatterMatch) throw new Error("SKILL.md frontmatter could not be located.");
      const content = markdown.slice(frontmatterMatch[0].length);
      const updatedManifest = { ...manifest, name, ownership: "personal", version: "0.1.0" };
      files.set("SKILL.md", Buffer.from(`---\n${stringifyYaml(updatedManifest).trimEnd()}\n---\n${content}`, "utf8"));
    }
    for (const [relative, contents] of files) {
      const targetPath = path.resolve(skillDirectory, ...relative.split("/"));
      if (!targetPath.startsWith(`${path.resolve(skillDirectory)}${path.sep}`)) throw new Error(`Unsafe upstream file path: ${relative}`);
      await mkdir(path.dirname(targetPath), { recursive: true });
      await writeFile(targetPath, contents, { flag: "wx" });
    }
    const origin: OriginMetadata = {
      schemaVersion: 1,
      ownership: mode,
      upstream: {
        source: source.name,
        repository: source.repository,
        path: repositoryPath,
        ref: source.ref ?? "HEAD",
        commit: source.resolvedCommit,
        license: entry.license || source.license || "NOASSERTION",
      },
      importedAt: new Date().toISOString(),
    };
    await writeFile(path.join(skillDirectory, ".acs-origin.yaml"), stringifyYaml(origin), { flag: "wx" });
    console.log(`${mode === "imported" ? "Imported snapshot" : "Created personal fork"} ${name} at ${source.resolvedCommit} (license ${origin.upstream.license}).`);
  } catch (error) {
    await rm(skillDirectory, { recursive: true, force: true });
    throw error;
  }
}

export async function importSkill(name: string | undefined, sourceName: string, targetName: string, root = process.cwd()): Promise<void> {
  if (!name || !sourceName || !targetName) throw new Error("Usage: acs skill import <name> --source <github-source> --target <local-source>");
  const registry = await readRegistry(root);
  const source = registry.sources.find((item) => item.name === sourceName);
  const target = registry.sources.find((item) => item.name === targetName);
  if (!source || source.type !== "github") throw new Error(`Unknown GitHub source: ${sourceName}`);
  if (!target || target.type !== "local") throw new Error(`Unknown local target: ${targetName}`);
  await loadOrigins(target, source, root, name, "imported");
}

export async function forkSkill(name: string | undefined, sourceName: string, targetName: string, forkName: string | undefined, root = process.cwd()): Promise<void> {
  if (!name || !sourceName || !targetName) throw new Error("Usage: acs skill fork <name> --source <github-source> --target <local-source> [--as <new-name>]");
  const registry = await readRegistry(root);
  const source = registry.sources.find((item) => item.name === sourceName);
  const target = registry.sources.find((item) => item.name === targetName);
  if (!source || source.type !== "github") throw new Error(`Unknown GitHub source: ${sourceName}`);
  if (!target || target.type !== "local") throw new Error(`Unknown local target: ${targetName}`);
  const newName = forkName || `${name}-fork`;
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(newName) || newName.length > 64) throw new Error("Fork name must be 1–64 kebab-case characters.");
  await loadOrigins(target, source, root, name, "personal-fork", newName);
}

export async function compareUpstream(name: string | undefined, targetName: string, root = process.cwd()): Promise<void> {
  if (!name || !targetName) throw new Error("Usage: acs skill compare <name> --target <local-source>");
  const registry = await readRegistry(root);
  const target = registry.sources.find((item) => item.name === targetName);
  if (!target || target.type !== "local") throw new Error(`Unknown local source: ${targetName}`);
  const directory = path.join(localSourcePath(target, root), name);
  const originText = await readFile(path.join(directory, ".acs-origin.yaml"), "utf8");
  const origin = parseYaml(originText) as OriginMetadata;
  if (origin.schemaVersion !== 1 || !origin.upstream) throw new Error(`Invalid upstream metadata for ${name}.`);
  const source = registry.sources.find((item) => item.name === origin.upstream.source);
  if (!source || source.type !== "github") throw new Error(`Upstream source ${origin.upstream.source} is not registered.`);
  if (!source.resolvedCommit) throw new Error(`Refresh upstream source first: acs source refresh ${source.name}`);
  const upstream = await readGitHubSkillSnapshot(source.repository, source.resolvedCommit, origin.upstream.path);
  const local = await readLocalFiles(directory);
  local.delete(".acs-origin.yaml");
  const names = [...new Set([...upstream.keys(), ...local.keys()])].sort();
  const added = names.filter((file) => !local.has(file));
  const removed = names.filter((file) => !upstream.has(file));
  const changed = names.filter((file) => upstream.has(file) && local.has(file) && !upstream.get(file)!.equals(local.get(file)!));
  console.log(`Compared ${name} with ${source.name} at ${source.resolvedCommit}.`);
  if (!added.length && !removed.length && !changed.length) console.log("No differences.");
  for (const file of added) console.log(`+ ${file}`);
  for (const file of removed) console.log(`- ${file}`);
  for (const file of changed) console.log(`~ ${file}`);
  console.log(`Summary: ${added.length} added, ${removed.length} removed, ${changed.length} changed.`);
}
