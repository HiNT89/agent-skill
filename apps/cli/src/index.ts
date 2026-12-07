#!/usr/bin/env node
import { lstat, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  parseSkillFrontmatter,
  parseYaml,
  stringifyYaml,
  validateSkillManifest,
  validateSourceRegistry,
  type LocalSkillSource,
  type GitHubSkillSource,
  type SkillSource,
  type SourceRegistry,
} from "@acs/core";
import { normalizeGitHubRepository, refreshGitHubSource, validateGitRef } from "./github.js";
import { addLocalSkillToProject, installProject } from "./install.js";
import { generateAdapters } from "./adapter.js";
import { analyzeProject, applyPreset, compareUpstream, forkSkill, importSkill, listPresets, runDoctor, runValidation } from "./management.js";
import { checkCompatibility, exportCatalog, scoreSkill, serveDashboard } from "./ecosystem.js";

const [command, ...args] = process.argv.slice(2);
const sourceConfigDirectory = ".acs";
const sourceConfigFile = "sources.yaml";

function help(): void {
  console.log(`AI Coding Skills CLI

Usage:
  acs init [--name <project-name>] [--type <type>]
  acs source add <name> <directory>
  acs source add <name> <github-owner/repo> [--ref <git-ref>] [--path <repo-path>]
  acs source list
  acs source refresh [source-name]
  acs skill create <name> --source <source-name> --description <text>
  acs skill list [--source <source-name>]
  acs skill search <query>
  acs skill reference <name> --source <source-name>
  acs skill import <name> --source <github-source> --target <local-source>
  acs skill fork <name> --source <github-source> --target <local-source> [--as <name>]
  acs skill compare <name> --target <local-source>
  acs skill score <name> --source <source>
  acs skill validate <path-to-SKILL.md>
  acs add <name> --source <local-source>
  acs install
  acs adapter generate [--agent codex|claude-code|all]
  acs analyze
  acs preset list|apply <name> [--replace]
  acs validate
  acs doctor
  acs compatibility [--agent codex|claude-code]
  acs catalog export [--output <file>] [--force]
  acs dashboard [--port <port>]

Commands:
  init                 Create project config and lockfile
  source add/list      Register or list local and GitHub sources
  source refresh      Resolve a GitHub commit and discover its Skills
  skill create/list    Create or discover Skills in registered sources
  skill reference     Record a pinned external Skill in the project
  skill validate      Validate SKILL.md frontmatter
  add                 Select a local Skill for the project
  install             Resolve, lock, verify, and install selected Skills
  adapter generate   Materialize Skills and instructions for coding agents
  analyze             Detect project type and suggest a preset
  preset list/apply   List or apply project Skill presets
  validate            Validate project config, sources, and Skills
  doctor              Check local setup and project health
  compatibility       Check project and Skill compatibility
  catalog export      Export a shareable Skill metadata index
  dashboard           Serve a local read-only Skill catalog`);
}

function option(name: string, fallback = ""): string {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] ?? fallback : fallback;
}

function sourceRegistryPath(root = process.cwd()): string {
  return path.join(root, sourceConfigDirectory, sourceConfigFile);
}

async function loadSourceRegistry(root = process.cwd()): Promise<SourceRegistry> {
  const file = sourceRegistryPath(root);
  let raw: string;
  try {
    raw = await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { schemaVersion: 1, sources: [] };
    throw error;
  }
  const value = parseYaml(raw);
  const issues = validateSourceRegistry(value);
  if (issues.length) throw new Error(`Invalid source registry (${file}):\n${issues.map((i) => `  - ${i.field}: ${i.message}`).join("\n")}`);
  return value as SourceRegistry;
}

async function saveSourceRegistry(registry: SourceRegistry, root = process.cwd()): Promise<void> {
  const file = sourceRegistryPath(root);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, stringifyYaml(registry), "utf8");
}

function resolveSourcePath(source: LocalSkillSource, root = process.cwd()): string {
  return path.isAbsolute(source.path) ? source.path : path.resolve(root, source.path);
}

async function init(): Promise<void> {
  const root = process.cwd();
  const projectName = option("--name", path.basename(root));
  const projectType = option("--type", "custom");
  const configDir = path.join(root, ".ai-skills");
  await mkdir(configDir, { recursive: true });
  const configPath = path.join(configDir, "config.yaml");
  try {
    await readFile(configPath, "utf8");
    throw new Error(`Configuration already exists: ${configPath}`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }

  const config = {
    schemaVersion: 1,
    project: { name: projectName, type: projectType.replace(/[^a-zA-Z0-9_-]/g, "") || "custom" },
    skills: { include: [], exclude: [] },
    agents: { codex: true, "claude-code": true },
    settings: { requireLockfile: true, autoResolveDependencies: true },
  };
  await writeFile(configPath, stringifyYaml(config), { flag: "wx" });
  const lockPath = path.join(configDir, "lock.yaml");
  await writeFile(lockPath, stringifyYaml({ schemaVersion: 1, skills: [] }), { flag: "wx" });
  console.log(`Initialized AI Skills configuration in ${configDir}`);
}

async function addSource(name: string | undefined, directory: string | undefined): Promise<void> {
  if (!name || !directory) throw new Error("Usage: acs source add <name> <directory>");
  const sourceName = name.toLowerCase();
  const registry = await loadSourceRegistry();
  if (registry.sources.some((source) => source.name === sourceName)) throw new Error(`Source already exists: ${sourceName}`);
  let source: SkillSource;
  let directoryExists = false;
  try {
    directoryExists = (await lstat(path.resolve(directory))).isDirectory();
  } catch {
    // A missing local path may instead be a GitHub shorthand.
  }
  const isGitHubUrl = /(^|\/)github\.com[/:]|^git@github\.com:/i.test(directory);
  const isGitHubShorthand = !directoryExists && !directory.startsWith(".") && !directory.startsWith("/") && !/^[A-Za-z]:[\\/]/.test(directory) && /^[^/]+\/[^/]+(?:\.git)?$/.test(directory);
  if (isGitHubUrl || isGitHubShorthand) {
    const repository = normalizeGitHubRepository(directory);
    const gitRef = option("--ref");
    if (gitRef) validateGitRef(gitRef);
    const repositoryPath = option("--path");
    if (repositoryPath && (repositoryPath.startsWith("/") || repositoryPath.includes("\\") || repositoryPath.split("/").includes(".."))) {
      throw new Error("--path must be a relative directory inside the repository.");
    }
    source = {
      name: sourceName,
      type: "github",
      repository,
      ...(gitRef ? { ref: gitRef } : {}),
      ...(repositoryPath ? { path: repositoryPath.replace(/^\.\//, "").replace(/\/$/, "") } : {}),
    };
  } else {
    const absolutePath = path.resolve(directory);
    const info = await lstat(absolutePath);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error(`Source must be a real directory: ${absolutePath}`);
    const relativePath = path.relative(process.cwd(), absolutePath);
    const storedPath = relativePath && relativePath !== ".." && !relativePath.startsWith(`..${path.sep}`)
      ? relativePath
      : absolutePath;
    source = { name: sourceName, type: "local", path: storedPath };
  }
  registry.sources.push(source);
  const issues = validateSourceRegistry(registry);
  if (issues.length) throw new Error(`Invalid source:\n${issues.map((i) => `  - ${i.field}: ${i.message}`).join("\n")}`);
  await saveSourceRegistry(registry);
  console.log(`Registered ${source.type} source "${sourceName}" at ${source.type === "local" ? source.path : source.repository}`);
}

async function listSources(): Promise<void> {
  const { sources } = await loadSourceRegistry();
  if (!sources.length) {
    console.log("No sources registered. Add one with: acs source add <name> <directory>");
    return;
  }
  for (const source of sources) {
    if (source.type === "github") {
      console.log(`${source.name}\tgithub\t${source.repository}\t${source.resolvedCommit ?? "not refreshed"}\t${source.license ?? "license unknown"}`);
      continue;
    }
    const resolved = resolveSourcePath(source);
    let status = "available";
    try {
      if (!(await lstat(resolved)).isDirectory()) status = "missing";
    } catch {
      status = "missing";
    }
    console.log(`${source.name}\t${source.path}\t${status}`);
  }
}

async function refreshSources(name?: string): Promise<void> {
  const registry = await loadSourceRegistry();
  const selected = name ? registry.sources.filter((source) => source.name === name) : registry.sources.filter((source) => source.type === "github");
  if (name && !selected.length) throw new Error(`Unknown source: ${name}`);
  if (selected.some((source) => source.type !== "github")) throw new Error("Only GitHub sources can be refreshed.");
  if (!selected.length) {
    console.log("No GitHub sources registered.");
    return;
  }
  for (let index = 0; index < registry.sources.length; index += 1) {
    const source = registry.sources[index];
    if (source.type !== "github" || (name && source.name !== name)) continue;
    console.log(`Refreshing ${source.name} (${source.repository})...`);
    const refreshed = await refreshGitHubSource(source);
    registry.sources[index] = refreshed;
    console.log(`  ${refreshed.resolvedCommit} · ${refreshed.skills?.length ?? 0} valid Skills · license ${refreshed.license ?? "NOASSERTION"}`);
  }
  await saveSourceRegistry(registry);
}

async function validateSkill(file: string | undefined): Promise<Record<string, unknown>> {
  if (!file) throw new Error("Usage: acs skill validate <path-to-SKILL.md>");
  const markdown = await readFile(path.resolve(file), "utf8");
  const manifest = parseSkillFrontmatter(markdown);
  if (!manifest) throw new Error("Invalid SKILL.md: valid YAML frontmatter block was not found.");
  const issues = validateSkillManifest(manifest);
  if (issues.length) throw new Error(`Invalid SKILL.md:\n${issues.map((i) => `  - ${i.field}: ${i.message}`).join("\n")}`);
  return manifest;
}

async function createSkill(name: string | undefined): Promise<void> {
  if (!name) throw new Error("Usage: acs skill create <name> --source <source-name> --description <text>");
  const sourceName = option("--source");
  const description = option("--description");
  if (!sourceName || !description) throw new Error("Both --source and --description are required.");
  const candidate = { name, description };
  const issues = validateSkillManifest(candidate);
  if (issues.length) throw new Error(`Invalid skill metadata:\n${issues.map((i) => `  - ${i.field}: ${i.message}`).join("\n")}`);

  const registry = await loadSourceRegistry();
  const source = registry.sources.find((item) => item.name === sourceName);
  if (!source) throw new Error(`Unknown source: ${sourceName}`);
  if (source.type !== "local") throw new Error("Personal Skills can only be created in a local source.");
  const sourcePath = resolveSourcePath(source);
  const skillPath = path.join(sourcePath, name);
  await mkdir(skillPath, { recursive: false });
  const frontmatter = stringifyYaml({ name, description, ownership: "personal" }).trimEnd();
  const markdown = `---\n${frontmatter}\n---\n\n# ${name}\n\nDescribe the skill's workflow and guidance here.\n`;
  try {
    await writeFile(path.join(skillPath, "SKILL.md"), markdown, { flag: "wx" });
  } catch (error) {
    // Do not leave a newly created empty directory if creating the file failed.
    const { rmdir } = await import("node:fs/promises");
    await rmdir(skillPath).catch(() => undefined);
    throw error;
  }
  console.log(`Created ${path.join(skillPath, "SKILL.md")}`);
}

async function listSkills(): Promise<void> {
  const filter = option("--source");
  const registry = await loadSourceRegistry();
  const sources = filter ? registry.sources.filter((source) => source.name === filter) : registry.sources;
  if (filter && !sources.length) throw new Error(`Unknown source: ${filter}`);
  let count = 0;
  for (const source of sources) {
    if (source.type === "github") {
      if (!source.resolvedCommit || !source.skills) {
        console.warn(`${source.name}\t(not refreshed; run acs source refresh ${source.name})`);
        continue;
      }
      for (const skill of source.skills) {
        console.log(`${skill.name}\t${source.name}\t${skill.description}\t${skill.license}`);
        count += 1;
      }
      continue;
    }
    const sourcePath = resolveSourcePath(source);
    let entries: string[];
    try {
      entries = await readdir(sourcePath);
    } catch {
      console.warn(`${source.name}\t${source.path}\t(source unavailable)`);
      continue;
    }
    for (const entry of entries.sort()) {
      const skillDirectory = path.join(sourcePath, entry);
      const directoryInfo = await lstat(skillDirectory);
      if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink()) continue;
      const skillFile = path.join(skillDirectory, "SKILL.md");
      try {
        const manifest = await validateSkill(skillFile);
        console.log(`${String(manifest.name)}\t${source.name}\t${String(manifest.description)}`);
        count += 1;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
          console.warn(`${source.name}/${entry}\t(invalid: ${error instanceof Error ? error.message.split("\n")[0] : String(error)})`);
        }
      }
    }
  }
  if (!count) console.log("No valid skills found in registered sources.");
}

async function searchSkills(query: string | undefined): Promise<void> {
  if (!query?.trim()) throw new Error("Usage: acs skill search <query>");
  const normalized = query.toLowerCase();
  const registry = await loadSourceRegistry();
  let count = 0;
  for (const source of registry.sources) {
    if (source.type === "github") {
      for (const skill of source.skills ?? []) {
        if (`${skill.name} ${skill.description} ${skill.license}`.toLowerCase().includes(normalized)) {
          console.log(`${skill.name}\t${source.name}\t${skill.description}\t${skill.license}`);
          count += 1;
        }
      }
      continue;
    }
    let entries: string[];
    try { entries = await readdir(resolveSourcePath(source)); }
    catch { continue; }
    for (const name of entries.sort()) {
      const directory = path.join(resolveSourcePath(source), name);
      const info = await lstat(directory);
      if (!info.isDirectory() || info.isSymbolicLink()) continue;
      try {
        const manifest = await validateSkill(path.join(directory, "SKILL.md"));
        const metadata = `${String(manifest.name)} ${String(manifest.description)} ${String(manifest.category ?? "")} ${Array.isArray(manifest.tags) ? manifest.tags.join(" ") : ""}`;
        if (metadata.toLowerCase().includes(normalized)) {
          console.log(`${String(manifest.name)}\t${source.name}\t${String(manifest.description)}`);
          count += 1;
        }
      } catch {
        // Invalid local Skills are reported by `acs validate`.
      }
    }
  }
  if (!count) console.log(`No Skills matched "${query}".`);
}

interface ProjectSkillReference {
  name: string;
  source: string;
  repository: string;
  path: string;
  ref: string;
  commit: string;
  license: string;
}

async function referenceSkill(name: string | undefined): Promise<void> {
  if (!name) throw new Error("Usage: acs skill reference <name> --source <source-name>");
  const sourceName = option("--source");
  if (!sourceName) throw new Error("--source is required.");
  const registry = await loadSourceRegistry();
  const source = registry.sources.find((candidate) => candidate.name === sourceName);
  if (!source || source.type !== "github") throw new Error(`Unknown GitHub source: ${sourceName}`);
  if (!source.resolvedCommit || !source.skills) throw new Error(`Source has not been refreshed. Run: acs source refresh ${sourceName}`);
  const matches = source.skills.filter((skill) => skill.name === name);
  if (matches.length !== 1) throw new Error(matches.length ? `Skill name is ambiguous in source: ${name}` : `Skill not found in ${sourceName}: ${name}`);
  const skill = matches[0];
  const projectConfigPath = path.resolve(".ai-skills/config.yaml");
  let projectConfig: unknown;
  try {
    projectConfig = parseYaml(await readFile(projectConfigPath, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new Error("Initialize this project first with: acs init");
    throw error;
  }
  if (!projectConfig || typeof projectConfig !== "object" || Array.isArray(projectConfig)) throw new Error("Project config must be a YAML object.");
  const config = projectConfig as Record<string, unknown>;
  if (!config.skills || typeof config.skills !== "object" || Array.isArray(config.skills)) throw new Error("Project config is missing the skills section.");
  const skillsConfig = config.skills as Record<string, unknown>;
  if (!Array.isArray(skillsConfig.include)) throw new Error("Project config skills.include must be a list.");

  const referencesPath = path.resolve(".ai-skills/references.yaml");
  let references: ProjectSkillReference[] = [];
  try {
    const referencesDocument = parseYaml(await readFile(referencesPath, "utf8")) as Record<string, unknown>;
    if (referencesDocument.schemaVersion !== 1 || !Array.isArray(referencesDocument.references)) throw new Error("Invalid .ai-skills/references.yaml registry.");
    references = referencesDocument.references as ProjectSkillReference[];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }

  const repositoryPath = [source.path, skill.path === "." ? "" : skill.path].filter(Boolean).join("/");
  const reference: ProjectSkillReference = {
    name: skill.name,
    source: source.name,
    repository: source.repository,
    path: repositoryPath || ".",
    ref: source.ref ?? "HEAD",
    commit: source.resolvedCommit,
    license: skill.license || source.license || "NOASSERTION",
  };
  const existing = references.find((candidate) => candidate.name === name);
  if (existing && JSON.stringify(existing) !== JSON.stringify(reference)) throw new Error(`Skill ${name} is already referenced from ${existing.source}.`);
  if (!existing) references.push(reference);
  if (!skillsConfig.include.includes(name)) skillsConfig.include.push(name);
  await writeFile(projectConfigPath, stringifyYaml(config), "utf8");
  await writeFile(referencesPath, stringifyYaml({ schemaVersion: 1, references }), "utf8");
  console.log(`${existing ? "Already referenced" : "Referenced"} ${name} at ${reference.commit} (license ${reference.license}).`);
}

async function addSkill(name: string | undefined): Promise<void> {
  if (!name) throw new Error("Usage: acs add <name> --source <local-source>");
  const sourceName = option("--source");
  if (!sourceName) throw new Error("--source is required.");
  await addLocalSkillToProject(process.cwd(), name, sourceName);
  console.log(`Added ${name} from ${sourceName} to the project.`);
}

try {
  if (command === "init") await init();
  else if (command === "source" && args[0] === "add") await addSource(args[1], args[2]);
  else if (command === "source" && args[0] === "list") await listSources();
  else if (command === "source" && args[0] === "refresh") await refreshSources(args[1]);
  else if (command === "skill" && args[0] === "create") await createSkill(args[1]);
  else if (command === "skill" && args[0] === "list") await listSkills();
  else if (command === "skill" && args[0] === "search") await searchSkills(args[1]);
  else if (command === "skill" && args[0] === "reference") await referenceSkill(args[1]);
  else if (command === "skill" && args[0] === "import") await importSkill(args[1], option("--source"), option("--target"));
  else if (command === "skill" && args[0] === "fork") await forkSkill(args[1], option("--source"), option("--target"), option("--as") || undefined);
  else if (command === "skill" && args[0] === "compare") await compareUpstream(args[1], option("--target"));
  else if (command === "skill" && args[0] === "score") await scoreSkill(args[1], option("--source"));
  else if (command === "add") await addSkill(args[0]);
  else if (command === "install") await installProject();
  else if (command === "adapter" && args[0] === "generate") await generateAdapters(process.cwd(), option("--agent") || undefined);
  else if (command === "analyze") await analyzeProject();
  else if (command === "preset" && args[0] === "list") await listPresets();
  else if (command === "preset" && args[0] === "apply") await applyPreset(args[1], process.cwd(), args.includes("--replace"));
  else if (command === "validate") await runValidation();
  else if (command === "doctor") await runDoctor();
  else if (command === "compatibility") await checkCompatibility(process.cwd(), option("--agent") || undefined);
  else if (command === "catalog" && args[0] === "export") await exportCatalog(process.cwd(), option("--output", "acs-catalog.json"), args.includes("--force"));
  else if (command === "dashboard") {
    const requestedPort = option("--port", "4173");
    const port = Number(requestedPort);
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("--port must be an integer between 0 and 65535.");
    await serveDashboard(process.cwd(), port);
  }
  else if (command === "skill" && args[0] === "validate") {
    const manifest = await validateSkill(args[1]);
    console.log(`Valid skill: ${String(manifest.name)}`);
  } else help();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
