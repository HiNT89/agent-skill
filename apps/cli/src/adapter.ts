import { copyFile, lstat, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseYaml } from "@acs/core";

type Agent = "codex" | "claude-code";
interface InstalledSkill {
  name: string;
  description: string;
  directory: string;
}

const markerName = ".acs-managed";
const startMarker = "<!-- acs:generated-skills:start -->";
const endMarker = "<!-- acs:generated-skills:end -->";

async function readInstalledSkills(root: string): Promise<InstalledSkill[]> {
  const directory = path.join(root, ".agents", "skills");
  let entries: string[];
  try {
    entries = await readdir(directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const skills: InstalledSkill[] = [];
  try {
    const rootInfo = await lstat(directory);
    if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) throw new Error(`Installed Skill root must be a real directory: ${directory}`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  for (const name of entries.sort()) {
    const skillDirectory = path.join(directory, name);
    const info = await lstat(skillDirectory);
    if (!info.isDirectory() || info.isSymbolicLink()) continue;
    let marker: Record<string, unknown>;
    try {
      marker = JSON.parse(await readFile(path.join(skillDirectory, markerName), "utf8")) as Record<string, unknown>;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    if (marker.managedBy !== "acs") continue;
    const markdown = await readFile(path.join(skillDirectory, "SKILL.md"), "utf8");
    const frontmatter = markdown.match(/^---\s*\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1] ?? "";
    const doc = parseYaml(frontmatter);
    const manifest = doc && typeof doc === "object" && !Array.isArray(doc) ? doc as Record<string, unknown> : {};
    skills.push({
      name,
      description: typeof manifest.description === "string" ? manifest.description.replace(/[\r\n\t]+/g, " ").replace(/[<>`]/g, "").trim() : "",
      directory: skillDirectory,
    });
  }
  return skills;
}

function generatedBlock(agent: Agent, skills: InstalledSkill[]): string {
  const location = agent === "codex" ? ".agents/skills" : ".claude/skills";
  const entries = skills.length
    ? skills.map((skill) => `- \`${skill.name}\`${skill.description ? `: ${skill.description}` : ""}`).join("\n")
    : "- No ACS-managed Skills are installed yet.";
  return `${startMarker}\n## ACS-managed Skills\n\nWhen a task matches an installed Skill, read and follow its SKILL.md under ${location}/<skill-name>/.\n\n${entries}\n${endMarker}`;
}

async function writeInstructionFile(file: string, block: string): Promise<void> {
  let current = "";
  try {
    if ((await lstat(file)).isSymbolicLink()) throw new Error(`Refusing to edit a symbolic link: ${file}`);
    current = await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const start = current.indexOf(startMarker);
  const end = current.indexOf(endMarker);
  let next: string;
  if (start >= 0 || end >= 0) {
    if (start < 0 || end < start || current.indexOf(startMarker, start + startMarker.length) >= 0 || current.indexOf(endMarker, end + endMarker.length) >= 0) {
      throw new Error(`Generated ACS instruction markers are unbalanced in ${file}.`);
    }
    next = `${current.slice(0, start)}${block}${current.slice(end + endMarker.length)}`;
  } else {
    next = `${current.trimEnd()}${current ? "\n\n" : ""}${block}\n`;
  }
  const temp = `${file}.${process.pid}.tmp`;
  await writeFile(temp, next, "utf8");
  await rename(temp, file);
}

async function ensureTreeHasNoSymlinks(directory: string): Promise<void> {
  const info = await lstat(directory);
  if (info.isSymbolicLink()) throw new Error(`Symbolic links are not supported in adapter source: ${directory}`);
  if (!info.isDirectory()) return;
  for (const entry of await readdir(directory)) await ensureTreeHasNoSymlinks(path.join(directory, entry));
}

async function copyTree(source: string, destination: string): Promise<void> {
  await ensureTreeHasNoSymlinks(source);
  await mkdir(destination, { recursive: true });
  for (const entry of await readdir(source)) {
    const from = path.join(source, entry);
    const to = path.join(destination, entry);
    const info = await lstat(from);
    if (info.isDirectory()) await copyTree(from, to);
    else if (info.isFile()) await copyFile(from, to);
    else throw new Error(`Unsupported file type in adapter source: ${from}`);
  }
}

async function isManaged(directory: string): Promise<boolean> {
  try {
    const info = await lstat(directory);
    if (info.isSymbolicLink() || !info.isDirectory()) throw new Error(`Refusing to overwrite non-directory adapter target: ${directory}`);
    const marker = JSON.parse(await readFile(path.join(directory, markerName), "utf8")) as Record<string, unknown>;
    if (marker.managedBy !== "acs") throw new Error(`Refusing to overwrite unmanaged adapter Skill: ${directory}`);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      try {
        await lstat(directory);
        throw new Error(`Refusing to overwrite unmanaged adapter Skill: ${directory}`);
      } catch (statError) {
        if ((statError as NodeJS.ErrnoException).code === "ENOENT") return false;
        throw statError;
      }
    }
    if (error instanceof SyntaxError) throw new Error(`Invalid ACS marker in ${directory}.`);
    throw error;
  }
}

async function generateClaudeSkills(root: string, skills: InstalledSkill[]): Promise<void> {
  const destinationRoot = path.join(root, ".claude", "skills");
  await mkdir(destinationRoot, { recursive: true });
  const rootInfo = await lstat(destinationRoot);
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) throw new Error(`Claude Skill target must be a real directory: ${destinationRoot}`);
  for (const skill of skills) {
    if (skill.name === "synced" || skill.name === "anthropic-skills") {
      throw new Error(`Claude Code reserves the Skill name "${skill.name}"; rename it before generating the Claude adapter.`);
    }
    const destination = path.join(destinationRoot, skill.name);
    const exists = await isManaged(destination);
    const stage = `${destination}.acs-stage-${process.pid}`;
    await rm(stage, { recursive: true, force: true });
    await copyTree(skill.directory, stage);
    if (!exists) {
      await rename(stage, destination);
      continue;
    }
    const backup = `${destination}.acs-backup-${process.pid}`;
    await rename(destination, backup);
    try {
      await rename(stage, destination);
    } catch (error) {
      await rename(backup, destination).catch(() => undefined);
      throw error;
    }
    await rm(backup, { recursive: true, force: true });
  }
}

export async function generateAdapters(root = process.cwd(), requested?: string): Promise<void> {
  if (requested && !["codex", "claude-code", "all"].includes(requested)) {
    throw new Error("--agent must be codex, claude-code, or all.");
  }
  let parsed: unknown;
  try {
    parsed = parseYaml(await readFile(path.join(root, ".ai-skills", "config.yaml"), "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new Error("Initialize this project first with: acs init");
    throw error;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Project config must be a YAML object.");
  const config = parsed as Record<string, unknown>;
  const configured = config.agents && typeof config.agents === "object" ? config.agents as Record<string, unknown> : {};
  const selected: Agent[] = requested === "codex" ? ["codex"] : requested === "claude-code" ? ["claude-code"] : ["codex", "claude-code"];
  const skills = await readInstalledSkills(root);
  for (const agent of selected) {
    const enabled = agent === "codex" ? configured.codex !== false : configured["claude-code"] !== false;
    if (!enabled) {
      console.log(`Skipped ${agent}: disabled in project config.`);
      continue;
    }
    if (agent === "claude-code") await generateClaudeSkills(root, skills);
    const instructionFile = agent === "codex" ? "AGENTS.md" : "CLAUDE.md";
    await writeInstructionFile(path.join(root, instructionFile), generatedBlock(agent, skills));
    console.log(`Generated ${agent} adapter (${skills.length} Skills).`);
  }
}
