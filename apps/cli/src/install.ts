import { createHash } from "node:crypto";
import { lstatSync } from "node:fs";
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  parseSkillFrontmatter,
  parseYaml,
  stringifyYaml,
  validateSkillManifest,
  validateSourceRegistry,
  type GitHubSkillSource,
  type LocalSkillSource,
  type SkillSource,
  type SourceRegistry,
} from "@acs/core";
import { readGitHubSkillSnapshot } from "./github.js";

interface SkillReference {
  name: string;
  source: string;
  repository: string;
  path: string;
  ref: string;
  commit: string;
  license: string;
}

interface SkillLockEntry {
  name: string;
  type: "local" | "github";
  ownership: "personal" | "external";
  source: string;
  path: string;
  license: string;
  integrity: string;
  dependencies: string[];
  version?: string;
  repository?: string;
  ref?: string;
  commit?: string;
}

interface SkillLock {
  schemaVersion: 1;
  skills: SkillLockEntry[];
}

interface SkillDescriptor {
  type: "local" | "github";
  name: string;
  source: string;
  path: string;
  license: string;
  version?: string;
  repository?: string;
  ref?: string;
  commit?: string;
}

interface PreparedSkill {
  entry: SkillLockEntry;
  files: Map<string, Buffer>;
}

const markerName = ".acs-managed";

function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${field} must be a non-empty string.`);
  return value;
}

function sha256(files: Map<string, Buffer>): string {
  const hash = createHash("sha256");
  for (const [relativePath, contents] of [...files.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
    hash.update(relativePath.replace(/\\/g, "/"));
    hash.update("\0");
    hash.update(contents);
    hash.update("\0");
  }
  return `sha256-${hash.digest("hex")}`;
}

async function readLocalFiles(directory: string): Promise<Map<string, Buffer>> {
  const rootInfo = await lstat(directory);
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) throw new Error(`Local Skill must be a real directory: ${directory}`);
  const files = new Map<string, Buffer>();
  let totalBytes = 0;
  async function visit(current: string, relative: string): Promise<void> {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const absolute = path.join(current, entry.name);
      const rel = relative ? `${relative}/${entry.name}` : entry.name;
      const info = await lstat(absolute);
      if (info.isSymbolicLink()) throw new Error(`Symbolic links are not allowed in Skill snapshots: ${rel}`);
      if (info.isDirectory()) await visit(absolute, rel);
      else if (info.isFile()) {
        if (rel === markerName) throw new Error(`${markerName} is reserved for ACS-managed installation metadata.`);
        const contents = await readFile(absolute);
        totalBytes += contents.byteLength;
        if (totalBytes > 100 * 1024 * 1024) throw new Error(`Local Skill exceeds the 100 MB limit: ${directory}`);
        files.set(rel, contents);
      }
    }
  }
  await visit(directory, "");
  return files;
}

function readManifest(files: Map<string, Buffer>, expectedName: string): Record<string, unknown> {
  const skillFile = files.get("SKILL.md");
  if (!skillFile) throw new Error(`Skill ${expectedName} is missing SKILL.md.`);
  const manifest = parseSkillFrontmatter(skillFile.toString("utf8"));
  const issues = validateSkillManifest(manifest);
  if (issues.length) throw new Error(`Skill ${expectedName} has invalid metadata: ${issues.map((i) => `${i.field}: ${i.message}`).join("; ")}`);
  if (manifest?.name !== expectedName) throw new Error(`Skill directory and manifest name do not match (${expectedName} != ${String(manifest?.name)}).`);
  return manifest!;
}

async function readRegistry(root: string): Promise<SourceRegistry> {
  const registryPath = path.join(root, ".acs", "sources.yaml");
  let value: unknown;
  try {
    value = parseYaml(await readFile(registryPath, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { schemaVersion: 1, sources: [] };
    throw error;
  }
  const issues = validateSourceRegistry(value);
  if (issues.length) throw new Error(`Invalid source registry: ${issues.map((i) => `${i.field}: ${i.message}`).join("; ")}`);
  return value as SourceRegistry;
}

async function readReferences(root: string): Promise<SkillReference[]> {
  try {
    const parsed = parseYaml(await readFile(path.join(root, ".ai-skills", "references.yaml"), "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("References registry must be a YAML object.");
    const document = parsed as Record<string, unknown>;
    if (document.schemaVersion !== 1 || !Array.isArray(document.references)) throw new Error("Invalid references registry schema.");
    return document.references as SkillReference[];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

async function readLock(root: string, requireLockfile: boolean): Promise<SkillLock> {
  try {
    const parsed = parseYaml(await readFile(path.join(root, ".ai-skills", "lock.yaml"), "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Lockfile must be a YAML object.");
    const lock = parsed as Record<string, unknown>;
    if (lock.schemaVersion !== 1 || !Array.isArray(lock.skills)) throw new Error("Invalid lockfile schema.");
    const names = new Set<string>();
    for (const [index, item] of lock.skills.entries()) {
      if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error(`Invalid lock entry at skills[${index}].`);
      const entry = item as Record<string, unknown>;
      const name = requiredString(entry.name, `skills[${index}].name`);
      if (names.has(name)) throw new Error(`Duplicate Skill in lockfile: ${name}`);
      names.add(name);
      if (entry.type !== "local" && entry.type !== "github") throw new Error(`Invalid source type in lockfile for ${name}.`);
      requiredString(entry.integrity, `skills[${index}].integrity`);
      if (!Array.isArray(entry.dependencies) || entry.dependencies.some((dependency) => typeof dependency !== "string")) {
        throw new Error(`Invalid dependencies in lockfile for ${name}.`);
      }
      if (entry.type === "github" && (!/^[a-f0-9]{40}$/.test(String(entry.commit)) || !/^https:\/\/github\.com\//.test(String(entry.repository)))) {
        throw new Error(`Invalid repository or commit in lockfile for ${name}.`);
      }
    }
    return lock as unknown as SkillLock;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      if (requireLockfile) throw new Error("This project requires a lockfile. Run acs init first.");
      return { schemaVersion: 1, skills: [] };
    }
    throw error;
  }
}

function localSkillDirectory(source: LocalSkillSource, name: string, root: string): string {
  const sourceRoot = path.isAbsolute(source.path) ? source.path : path.resolve(root, source.path);
  return path.join(sourceRoot, name);
}

function descriptorFromReference(reference: SkillReference): SkillDescriptor {
  return {
    type: "github",
    name: reference.name,
    source: reference.source,
    path: reference.path,
    license: reference.license || "NOASSERTION",
    repository: reference.repository,
    ref: reference.ref,
    commit: reference.commit,
  };
}

function descriptorFromLock(entry: SkillLockEntry): SkillDescriptor {
  return {
    type: entry.type,
    name: entry.name,
    source: entry.source,
    path: entry.path,
    license: entry.license,
    ...(entry.version ? { version: entry.version } : {}),
    ...(entry.repository ? { repository: entry.repository } : {}),
    ...(entry.ref ? { ref: entry.ref } : {}),
    ...(entry.commit ? { commit: entry.commit } : {}),
  };
}

function resolveDescriptor(
  name: string,
  root: string,
  sources: SkillSource[],
  references: SkillReference[],
): SkillDescriptor {
  const referenceMatches = references.filter((reference) => reference.name === name);
  if (referenceMatches.length > 1) throw new Error(`Multiple project references found for Skill: ${name}`);
  if (referenceMatches.length === 1) return descriptorFromReference(referenceMatches[0]);

  const candidates: SkillDescriptor[] = [];
  for (const source of sources) {
    if (source.type === "local") {
      const directory = localSkillDirectory(source, name, root);
      try {
        const info = awaitlessLstat(directory);
        if (info) candidates.push({
          type: "local",
          name,
          source: source.name,
          path: path.relative(root, directory).replace(/\\/g, "/"),
          license: "NOASSERTION",
        });
      } catch {
        // Not present in this source.
      }
    } else {
      const skills = source.skills?.filter((skill) => skill.name === name) ?? [];
      for (const skill of skills) {
        if (!source.resolvedCommit) continue;
        candidates.push({
          type: "github",
          name,
          source: source.name,
          path: [source.path, skill.path === "." ? "" : skill.path].filter(Boolean).join("/") || ".",
          license: skill.license || source.license || "NOASSERTION",
          ...(skill.version ? { version: skill.version } : {}),
          repository: source.repository,
          ref: source.ref ?? "HEAD",
          commit: source.resolvedCommit,
        });
      }
    }
  }
  if (candidates.length !== 1) {
    throw new Error(candidates.length ? `Skill name is ambiguous across registered sources: ${name}` : `Skill is not available from a registered source or project reference: ${name}`);
  }
  return candidates[0];
}

// Synchronous metadata check is sufficient here; actual reads are async later.
function awaitlessLstat(directory: string): { isDirectory: () => boolean; isSymbolicLink: () => boolean } | null {
  try {
    const info = lstatSync(directory);
    return info.isDirectory() && !info.isSymbolicLink() ? info : null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function loadFiles(descriptor: SkillDescriptor, root: string): Promise<Map<string, Buffer>> {
  if (descriptor.type === "local") {
    const absolute = path.isAbsolute(descriptor.path) ? descriptor.path : path.resolve(root, descriptor.path);
    return readLocalFiles(absolute);
  }
  return readGitHubSkillSnapshot(
    requiredString(descriptor.repository, `repository for ${descriptor.name}`),
    requiredString(descriptor.commit, `commit for ${descriptor.name}`),
    descriptor.path,
  );
}

async function writeLock(root: string, lock: SkillLock): Promise<void> {
  const lockPath = path.join(root, ".ai-skills", "lock.yaml");
  await mkdir(path.dirname(lockPath), { recursive: true });
  const tempPath = `${lockPath}.${process.pid}.tmp`;
  await writeFile(tempPath, stringifyYaml(lock), "utf8");
  await rename(tempPath, lockPath);
}

function normalizeIncluded(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) throw new Error(`Project ${field} must be a list of Skill names.`);
  return value as string[];
}

function sameNames(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((name, index) => name === right[index]);
}

async function prepareSkill(
  name: string,
  root: string,
  sources: SkillSource[],
  references: SkillReference[],
  locked: Map<string, SkillLockEntry>,
): Promise<PreparedSkill> {
  const descriptor = locked.has(name)
    ? descriptorFromLock(locked.get(name)!)
    : resolveDescriptor(name, root, sources, references);
  if (descriptor.type === "github" && (!descriptor.commit || !descriptor.repository)) {
    throw new Error(`External Skill ${name} has no resolved commit. Refresh its source or create a reference first.`);
  }
  const files = await loadFiles(descriptor, root);
  const manifest = readManifest(files, name);
  const dependencies = Array.isArray(manifest.dependencies) ? [...manifest.dependencies] as string[] : [];
  const integrity = sha256(files);
  const oldLock = locked.get(name);
  if (oldLock && oldLock.integrity !== integrity) throw new Error(`Integrity check failed for ${name}: expected ${oldLock.integrity}, received ${integrity}.`);
  if (oldLock && !sameNames(oldLock.dependencies, dependencies)) throw new Error(`Dependency list changed for locked Skill ${name}. Update the Skill reference before installing.`);
  const entry: SkillLockEntry = {
    name,
    type: descriptor.type,
    ownership: descriptor.type === "local" ? "personal" : "external",
    source: descriptor.source,
    path: descriptor.path,
    license: descriptor.license || (typeof manifest.license === "string" ? manifest.license : "NOASSERTION"),
    integrity,
    dependencies,
    ...(typeof manifest.version === "string" ? { version: manifest.version } : descriptor.version ? { version: descriptor.version } : {}),
    ...(descriptor.type === "github" ? {
      repository: descriptor.repository,
      ref: descriptor.ref,
      commit: descriptor.commit,
    } : {}),
  };
  return { entry, files };
}

function validateOutputPaths(prepared: PreparedSkill[]): void {
  const names = new Set<string>();
  for (const skill of prepared) {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(skill.entry.name)) throw new Error(`Unsafe Skill name for installation: ${skill.entry.name}`);
    if (names.has(skill.entry.name)) throw new Error(`Duplicate Skill output name: ${skill.entry.name}`);
    names.add(skill.entry.name);
  }
}

async function isManagedDirectory(directory: string): Promise<boolean> {
  try {
    const info = await lstat(directory);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error(`Refusing to replace non-directory install target: ${directory}`);
    const marker = JSON.parse(await readFile(path.join(directory, markerName), "utf8")) as Record<string, unknown>;
    return marker.managedBy === "acs";
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      try {
        await lstat(directory);
        throw new Error(`Refusing to overwrite an unmanaged Skill directory: ${directory}`);
      } catch (statError) {
        if ((statError as NodeJS.ErrnoException).code === "ENOENT") return false;
        throw statError;
      }
    }
    if (error instanceof SyntaxError) throw new Error(`Invalid ACS management marker in ${directory}.`);
    throw error;
  }
}

async function commitInstall(stage: string, destination: string): Promise<void> {
  const managed = await isManagedDirectory(destination);
  if (!managed) {
    await rename(stage, destination);
    return;
  }
  const backup = `${destination}.acs-backup-${process.pid}-${Date.now()}`;
  await rename(destination, backup);
  try {
    await rename(stage, destination);
  } catch (error) {
    await rename(backup, destination).catch(() => undefined);
    throw error;
  }
  await rm(backup, { recursive: true, force: true });
}

export async function addLocalSkillToProject(root: string, name: string, sourceName: string): Promise<void> {
  const configPath = path.join(root, ".ai-skills", "config.yaml");
  const parsed = parseYaml(await readFile(configPath, "utf8"));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Project config must be a YAML object.");
  const config = parsed as Record<string, unknown>;
  if (!config.skills || typeof config.skills !== "object" || Array.isArray(config.skills)) throw new Error("Project config is missing the skills section.");
  const skills = config.skills as Record<string, unknown>;
  const include = normalizeIncluded(skills.include, "skills.include");
  const registry = await readRegistry(root);
  const source = registry.sources.find((item) => item.name === sourceName);
  if (!source || source.type !== "local") throw new Error(`Unknown local source: ${sourceName}`);
  const skillDirectory = localSkillDirectory(source, name, root);
  const files = await readLocalFiles(skillDirectory);
  readManifest(files, name);
  if (!include.includes(name)) include.push(name);
  skills.include = include;
  await writeFile(configPath, stringifyYaml(config), "utf8");
}

export async function installProject(root = process.cwd()): Promise<void> {
  const configPath = path.join(root, ".ai-skills", "config.yaml");
  let parsedConfig: unknown;
  try {
    parsedConfig = parseYaml(await readFile(configPath, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new Error("Initialize this project first with: acs init");
    throw error;
  }
  if (!parsedConfig || typeof parsedConfig !== "object" || Array.isArray(parsedConfig)) throw new Error("Project config must be a YAML object.");
  const config = parsedConfig as Record<string, unknown>;
  if (!config.skills || typeof config.skills !== "object" || Array.isArray(config.skills)) throw new Error("Project config is missing the skills section.");
  const settings = config.settings && typeof config.settings === "object" ? config.settings as Record<string, unknown> : {};
  const requireLockfile = settings.requireLockfile !== false;
  const autoResolve = settings.autoResolveDependencies !== false;
  const skillsConfig = config.skills as Record<string, unknown>;
  const included = normalizeIncluded(skillsConfig.include, "skills.include");
  const excluded = new Set(normalizeIncluded(skillsConfig.exclude ?? [], "skills.exclude"));
  const roots = [...new Set(included.filter((name) => !excluded.has(name)))];
  const [registry, references, lock] = await Promise.all([
    readRegistry(root),
    readReferences(root),
    readLock(root, requireLockfile),
  ]);
  const locked = new Map(lock.skills.map((entry) => [entry.name, entry]));
  const prepared = new Map<string, PreparedSkill>();
  const visiting: string[] = [];
  async function resolve(name: string): Promise<void> {
    const cycleIndex = visiting.indexOf(name);
    if (cycleIndex >= 0) throw new Error(`Skill dependency cycle: ${[...visiting.slice(cycleIndex), name].join(" -> ")}`);
    if (prepared.has(name)) return;
    visiting.push(name);
    const item = await prepareSkill(name, root, registry.sources, references, locked);
    prepared.set(name, item);
    for (const dependency of item.entry.dependencies) {
      if (!autoResolve && !roots.includes(dependency) && !locked.has(dependency)) {
        throw new Error(`${name} depends on ${dependency}, but automatic dependency resolution is disabled.`);
      }
      await resolve(dependency);
    }
    visiting.pop();
  }
  for (const name of roots) await resolve(name);

  const ordered = [...prepared.values()].sort((a, b) => a.entry.name < b.entry.name ? -1 : a.entry.name > b.entry.name ? 1 : 0);
  validateOutputPaths(ordered);
  const installRoot = path.join(root, ".agents", "skills");
  await mkdir(installRoot, { recursive: true });
  const staged: Array<{ directory: string; destination: string }> = [];
  try {
    for (const skill of ordered) {
      const stage = await mkdtemp(path.join(installRoot, `.acs-stage-${skill.entry.name}-`));
      staged.push({ directory: stage, destination: path.join(installRoot, skill.entry.name) });
      for (const [relative, contents] of skill.files) {
        const normalized = relative.replace(/\\/g, "/");
        if (normalized.split("/").some((part) => !part || part === "." || part === "..") || normalized === markerName) {
          throw new Error(`Unsafe file path in Skill ${skill.entry.name}: ${relative}`);
        }
        const target = path.resolve(stage, ...normalized.split("/"));
        const prefix = `${path.resolve(stage)}${path.sep}`;
        if (!target.startsWith(prefix)) throw new Error(`Skill file escapes installation directory: ${relative}`);
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, contents, { flag: "wx" });
      }
      await writeFile(path.join(stage, markerName), JSON.stringify({ managedBy: "acs", integrity: skill.entry.integrity, commit: skill.entry.commit ?? null }, null, 2));
    }

    for (const { directory, destination } of staged) await commitInstall(directory, destination);
    const nextLock: SkillLock = { schemaVersion: 1, skills: ordered.map((skill) => skill.entry) };
    await writeLock(root, nextLock);
    for (const skill of ordered) console.log(`Installed ${skill.entry.name} (${skill.entry.integrity})`);
    if (!ordered.length) console.log("No Skills selected for installation.");
  } finally {
    await Promise.all(staged.map(({ directory }) => rm(directory, { recursive: true, force: true })));
  }
}
