import { createServer, type Server } from "node:http";
import { lstat, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  parseSkillFrontmatter,
  parseYaml,
  stringifyYaml,
  validateSkillManifest,
  validateSkillMetadata,
  validateSourceRegistry,
  type SkillSource,
  type SourceRegistry,
} from "@acs/core";
import { readGitHubSkillSnapshot } from "./github.js";

interface CatalogSkill {
  name: string;
  description: string;
  version?: string;
  ownership: string;
  category?: string;
  tags?: string[];
  license: string;
  compatibility?: string;
  toolCompatibility?: Record<string, unknown>;
  source: {
    name: string;
    type: "local" | "github";
    path: string;
    repository?: string;
    ref?: string;
    commit?: string;
  };
}

interface SkillFiles {
  files: Map<string, Buffer>;
  manifest: Record<string, unknown>;
  toolCompatibility?: Record<string, unknown>;
}

const cliVersion = [0, 1, 0] as const;

function isVersionAtLeast(current: readonly number[], minimum: string): boolean {
  const required = minimum.split(".").map(Number);
  for (let index = 0; index < 3; index += 1) {
    if ((current[index] ?? 0) > (required[index] ?? 0)) return true;
    if ((current[index] ?? 0) < (required[index] ?? 0)) return false;
  }
  return true;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

async function sourceRegistry(root: string): Promise<SourceRegistry> {
  let parsed: unknown;
  try { parsed = parseYaml(await readFile(path.join(root, ".acs", "sources.yaml"), "utf8")); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { schemaVersion: 1, sources: [] };
    throw error;
  }
  const issues = validateSourceRegistry(parsed);
  if (issues.length) throw new Error(`Invalid source registry: ${issues.map((issue) => `${issue.field}: ${issue.message}`).join("; ")}`);
  return parsed as SourceRegistry;
}

function toCatalogSkill(source: SkillSource, entry: Record<string, unknown>, skillPath: string, toolCompatibility?: Record<string, unknown>): CatalogSkill {
  return {
    name: String(entry.name),
    description: String(entry.description),
    ...(typeof entry.version === "string" ? { version: entry.version } : {}),
    ownership: typeof entry.ownership === "string" ? entry.ownership : source.type === "github" ? "external" : "personal",
    ...(typeof entry.category === "string" ? { category: entry.category } : {}),
    ...(Array.isArray(entry.tags) ? { tags: entry.tags as string[] } : {}),
    license: typeof entry.license === "string" ? entry.license : source.type === "github" ? source.license ?? "NOASSERTION" : "NOASSERTION",
    ...(typeof entry.compatibility === "string" ? { compatibility: entry.compatibility } : {}),
    ...(toolCompatibility ? { toolCompatibility } : {}),
    source: {
      name: source.name,
      type: source.type,
      path: skillPath,
      ...(source.type === "github" ? {
        repository: source.repository,
        ref: source.ref ?? "HEAD",
        ...(source.resolvedCommit ? { commit: source.resolvedCommit } : {}),
      } : {}),
    },
  };
}

async function readLocalSkill(source: Extract<SkillSource, { type: "local" }>, name: string, root: string): Promise<SkillFiles | null> {
  const sourceRoot = path.isAbsolute(source.path) ? source.path : path.resolve(root, source.path);
  const directory = path.join(sourceRoot, name);
  try {
    const info = await lstat(directory);
    if (!info.isDirectory() || info.isSymbolicLink()) return null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  const files = new Map<string, Buffer>();
  async function visit(current: string, relative: string): Promise<void> {
    for (const file of await readdir(current)) {
      const absolute = path.join(current, file);
      const rel = relative ? `${relative}/${file}` : file;
      const info = await lstat(absolute);
      if (info.isSymbolicLink()) throw new Error(`Symbolic links are not allowed in Skill sources: ${absolute}`);
      if (info.isDirectory()) await visit(absolute, rel);
      else if (info.isFile()) files.set(rel, await readFile(absolute));
    }
  }
  await visit(directory, "");
  const markdown = files.get("SKILL.md")?.toString("utf8");
  const manifest = markdown ? parseSkillFrontmatter(markdown) : null;
  const issues = validateSkillManifest(manifest);
  if (issues.length || !manifest) throw new Error(`Invalid Skill ${name}: ${issues.map((issue) => issue.message).join("; ")}`);
  let toolCompatibility: Record<string, unknown> | undefined;
  if (files.has("skill.yaml")) {
    const metadata = parseYaml(files.get("skill.yaml")!.toString("utf8"));
    const issues = validateSkillMetadata(metadata);
    if (issues.length) throw new Error(`Invalid skill.yaml for ${name}: ${issues.map((issue) => issue.message).join("; ")}`);
    const compatibility = (metadata as { compatibility?: unknown }).compatibility;
    if (isRecord(compatibility)) toolCompatibility = compatibility;
  }
  return { files, manifest, ...(toolCompatibility ? { toolCompatibility } : {}) };
}

export async function buildCatalog(root = process.cwd()): Promise<{ schemaVersion: 1; skills: CatalogSkill[] }> {
  const registry = await sourceRegistry(root);
  const catalog: CatalogSkill[] = [];
  for (const source of registry.sources) {
    if (source.type === "github") {
      for (const skill of source.skills ?? []) catalog.push(toCatalogSkill(source, skill as unknown as Record<string, unknown>, skill.path, skill.toolCompatibility as Record<string, unknown> | undefined));
      continue;
    }
    const sourceRoot = path.isAbsolute(source.path) ? source.path : path.resolve(root, source.path);
    let entries: string[];
    try { entries = await readdir(sourceRoot); }
    catch { continue; }
    for (const name of entries.sort()) {
      const skill = await readLocalSkill(source, name, root);
      if (skill) catalog.push(toCatalogSkill(source, skill.manifest, name, skill.toolCompatibility));
    }
  }
  catalog.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : a.source.name < b.source.name ? -1 : a.source.name > b.source.name ? 1 : 0);
  return { schemaVersion: 1, skills: catalog };
}

export async function exportCatalog(root = process.cwd(), output = "acs-catalog.json", force = false): Promise<void> {
  const target = path.resolve(root, output);
  if (!force) {
    try {
      await lstat(target);
      throw new Error(`Catalog file already exists: ${target}. Pass --force to replace it.`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  const catalog = await buildCatalog(root);
  await writeFile(target, `${JSON.stringify(catalog, null, 2)}\n`, force ? "utf8" : { encoding: "utf8", flag: "wx" });
  console.log(`Exported ${catalog.skills.length} Skill records to ${target}.`);
}

async function readSkillSidecar(directory: string): Promise<Record<string, unknown> | null> {
  try {
    const parsed = parseYaml(await readFile(path.join(directory, "skill.yaml"), "utf8"));
    const issues = validateSkillMetadata(parsed);
    if (issues.length) throw new Error(issues.map((issue) => `${issue.field}: ${issue.message}`).join("; "));
    return parsed as Record<string, unknown>;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export async function checkCompatibility(root = process.cwd(), selectedAgent?: string): Promise<void> {
  let parsed: unknown;
  try { parsed = parseYaml(await readFile(path.join(root, ".ai-skills", "config.yaml"), "utf8")); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new Error("Initialize this project first with: acs init");
    throw error;
  }
  if (!isRecord(parsed) || !isRecord(parsed.project) || !isRecord(parsed.agents) || !isRecord(parsed.skills)) throw new Error("Project config has an invalid shape.");
  const projectType = String(parsed.project.type ?? "custom");
  const enabledAgents = selectedAgent
    ? [selectedAgent]
    : Object.entries(parsed.agents).filter(([, enabled]) => enabled === true).map(([name]) => name);
  const include = Array.isArray(parsed.skills.include) ? parsed.skills.include as string[] : [];
  const excluded = new Set(Array.isArray(parsed.skills.exclude) ? parsed.skills.exclude as string[] : []);
  const names = [...new Set(include.filter((name) => !excluded.has(name)))];
  const issues: string[] = [];
  for (const name of names) {
    const directory = path.join(root, ".agents", "skills", name);
    const sidecar = await readSkillSidecar(directory);
    if (!sidecar || !isRecord(sidecar.compatibility)) {
      console.log(`UNSPECIFIED\t${name}\tno machine-readable compatibility metadata`);
      continue;
    }
    const compatibility = sidecar.compatibility;
    const agents = Array.isArray(compatibility.agents) ? compatibility.agents as string[] : [];
    const projectTypes = Array.isArray(compatibility.projectTypes) ? compatibility.projectTypes as string[] : [];
    const incompatibilities: string[] = [];
    if (agents.length) for (const agent of enabledAgents) if (!agents.includes(agent)) incompatibilities.push(`does not support ${agent}`);
    if (projectTypes.length && !projectTypes.includes(projectType)) incompatibilities.push(`does not support project type ${projectType}`);
    if (typeof compatibility.minCliVersion === "string" && !isVersionAtLeast(cliVersion, compatibility.minCliVersion)) {
      incompatibilities.push(`requires ACS CLI ${compatibility.minCliVersion} or newer`);
    }
    const status = incompatibilities.length ? "INCOMPATIBLE" : "COMPATIBLE";
    console.log(`${status}\t${name}\t${incompatibilities.join("; ") || `supports ${enabledAgents.join(", ") || "no enabled agents"} and ${projectType}`}`);
    if (incompatibilities.length) issues.push(`${name}: ${incompatibilities.join("; ")}`);
  }
  if (issues.length) {
    console.error(`Compatibility check found ${issues.length} issue(s): ${issues.join(" | ")}`);
    process.exitCode = 1;
  } else if (!names.length) console.log("No Skills selected in the project.");
}

function score(files: Map<string, Buffer>, manifest: Record<string, unknown>): { total: number; rows: Array<[string, number, string]> } {
  const markdown = files.get("SKILL.md")?.toString("utf8") ?? "";
  const body = markdown.replace(/^---\s*\r?\n[\s\S]*?\r?\n---\s*\r?\n/, "").trim();
  const description = String(manifest.description ?? "").trim();
  const rows: Array<[string, number, string]> = [];
  rows.push(["Valid name and description", 20, "required metadata is present"]);
  const descriptionScore = description.length >= 80 ? 15 : description.length >= 40 ? 10 : 5;
  rows.push(["Actionable description", descriptionScore, `${description.length} characters`]);
  const instructionScore = body.length >= 200 ? 20 : body.length >= 80 ? 15 : body.length >= 30 ? 10 : 5;
  rows.push(["Instruction detail", instructionScore, `${body.length} body characters`]);
  const headings = (body.match(/^#{1,6}\s+.+$/gm) ?? []).length;
  rows.push(["Organized sections", headings >= 2 ? 15 : headings === 1 ? 10 : 5, `${headings} headings`]);
  const tags = Array.isArray(manifest.tags) ? manifest.tags.length : 0;
  const category = typeof manifest.category === "string" && manifest.category.trim();
  rows.push(["Discovery metadata", tags && category ? 10 : tags || category ? 7 : 3, `${tags} tags${category ? ", category set" : ""}`]);
  const version = typeof manifest.version === "string";
  const license = typeof manifest.license === "string" && manifest.license !== "NOASSERTION";
  rows.push(["Version and license", version && license ? 10 : version || license ? 7 : 3, `${version ? "version set" : "no version"}, ${license ? "license set" : "license unknown"}`]);
  const resources = [...files.keys()].filter((file) => file !== "SKILL.md").length;
  rows.push(["Supporting resources", resources ? 10 : 5, `${resources} supporting file(s)`]);
  return { total: rows.reduce((sum, row) => sum + row[1], 0), rows };
}

export async function scoreSkill(name: string | undefined, sourceName: string, root = process.cwd()): Promise<void> {
  if (!name || !sourceName) throw new Error("Usage: acs skill score <name> --source <source>");
  const registry = await sourceRegistry(root);
  const source = registry.sources.find((item) => item.name === sourceName);
  if (!source) throw new Error(`Unknown source: ${sourceName}`);
  let result: SkillFiles | null = null;
  if (source.type === "local") result = await readLocalSkill(source, name, root);
  else {
    const entries = source.skills?.filter((skill) => skill.name === name) ?? [];
    if (entries.length !== 1) throw new Error(entries.length ? `Skill name is ambiguous in source: ${name}` : `Skill not found in source: ${name}`);
    if (!source.resolvedCommit) throw new Error(`Refresh source first: acs source refresh ${source.name}`);
    const entry = entries[0];
    const repositoryPath = [source.path, entry.path === "." ? "" : entry.path].filter(Boolean).join("/") || ".";
    const files = await readGitHubSkillSnapshot(source.repository, source.resolvedCommit, repositoryPath);
    const markdown = files.get("SKILL.md")?.toString("utf8") ?? "";
    const manifest = parseSkillFrontmatter(markdown);
    const issues = validateSkillManifest(manifest);
    if (issues.length || !manifest) throw new Error(`Invalid Skill ${name}: ${issues.map((issue) => issue.message).join("; ")}`);
    result = { files, manifest };
  }
  if (!result) throw new Error(`Skill not found: ${name}`);
  const rating = score(result.files, result.manifest);
  console.log(`${name}: ${rating.total}/100`);
  for (const [label, points, detail] of rating.rows) console.log(`${String(points).padStart(2)}\t${label}\t${detail}`);
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
}

export async function serveDashboard(root = process.cwd(), port = 4173): Promise<Server> {
  const catalog = await buildCatalog(root);
  const rows = catalog.skills.map((skill) => `<tr><td>${escapeHtml(skill.name)}</td><td>${escapeHtml(skill.description)}</td><td>${escapeHtml(skill.ownership)}</td><td>${escapeHtml(skill.license)}</td><td>${escapeHtml(skill.source.name)}</td></tr>`).join("");
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>ACS Skill Catalog</title><style>body{font:16px system-ui;max-width:1100px;margin:3rem auto;padding:0 1rem;color:#1f2937}h1{margin-bottom:.3rem}p{color:#4b5563}table{border-collapse:collapse;width:100%;margin-top:2rem}th,td{text-align:left;padding:.7rem;border-bottom:1px solid #d1d5db}th{background:#f3f4f6}</style><h1>AI Coding Skills</h1><p>${catalog.skills.length} Skills from registered local and GitHub sources.</p><table><thead><tr><th>Name</th><th>Description</th><th>Ownership</th><th>License</th><th>Source</th></tr></thead><tbody>${rows}</tbody></table></html>`;
  const server = createServer((request, response) => {
    if (request.method !== "GET") {
      response.writeHead(405, { "Content-Type": "text/plain; charset=utf-8", Allow: "GET" }).end("Method not allowed");
      return;
    }
    if (request.url === "/api/catalog") {
      response.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }).end(JSON.stringify(catalog));
      return;
    }
    if (request.url === "/") {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'" }).end(html);
      return;
    }
    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("Not found");
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (address && typeof address === "object") console.log(`Dashboard available at http://127.0.0.1:${address.port}`);
  return server;
}
