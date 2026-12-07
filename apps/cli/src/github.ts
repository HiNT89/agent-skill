import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  parseSkillFrontmatter,
  parseYaml,
  validateSkillManifest,
  validateSkillMetadata,
  type GitHubSkillEntry,
  type GitHubSkillSource,
} from "@acs/core";

const gitTimeout = 120_000;

export function normalizeGitHubRepository(value: string): string {
  const trimmed = value.trim();
  let owner: string | undefined;
  let repository: string | undefined;
  const ssh = trimmed.match(/^(?:git@github\.com:|ssh:\/\/git@github\.com\/)([^/]+)\/([^/]+?)(?:\.git)?$/i);
  if (ssh) {
    [, owner, repository] = ssh;
  } else {
    const candidate = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(trimmed) ? trimmed : `https://github.com/${trimmed}`;
    let url: URL;
    try {
      url = new URL(candidate);
    } catch {
      throw new Error(`Invalid GitHub repository: ${value}`);
    }
    if (url.protocol !== "https:" || url.hostname.toLowerCase() !== "github.com" || url.username || url.password || url.search || url.hash) {
      throw new Error("External sources must use an https://github.com/<owner>/<repo> repository URL.");
    }
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts.length !== 2) throw new Error("GitHub repository must have the form <owner>/<repo>.");
    [owner, repository] = parts;
  }
  repository = repository?.replace(/\.git$/i, "");
  if (!owner || !repository || !/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repository)) {
    throw new Error(`Invalid GitHub owner/repository: ${value}`);
  }
  return `https://github.com/${owner}/${repository}.git`;
}

export function validateGitRef(ref: string): void {
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(ref) || ref.includes("..") || ref.includes("//") || ref.endsWith("/") || ref.endsWith(".lock") || ref.includes("@{")) {
    throw new Error(`Invalid Git reference: ${ref}`);
  }
}

function git(directory: string, args: string[]): string {
  try {
    return execFileSync("git", args, {
      cwd: directory,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: gitTimeout,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
    }).trim();
  } catch (error) {
    const detail = error && typeof error === "object" && "stderr" in error
      ? String((error as { stderr?: unknown }).stderr ?? "").trim()
      : "";
    throw new Error(detail || `git ${args[0]} failed.`);
  }
}

function gitBytes(directory: string, args: string[]): Buffer {
  try {
    return execFileSync("git", args, {
      cwd: directory,
      stdio: ["ignore", "pipe", "pipe"],
      timeout: gitTimeout,
      maxBuffer: 100 * 1024 * 1024,
      windowsHide: true,
    });
  } catch (error) {
    const detail = error && typeof error === "object" && "stderr" in error
      ? String((error as { stderr?: unknown }).stderr ?? "").trim()
      : "";
    throw new Error(detail || `git ${args[0]} failed.`);
  }
}

function licenseId(text: string): string {
  const spdx = text.match(/^\s*SPDX-License-Identifier:\s*([^\r\n]+)/im)?.[1]?.trim();
  if (spdx) return spdx;
  if (/MIT License/i.test(text)) return "MIT";
  if (/Apache License[\s\S]{0,100}Version 2\.0/i.test(text)) return "Apache-2.0";
  if (/GNU GENERAL PUBLIC LICENSE[\s\S]{0,120}Version 3/i.test(text)) return "GPL-3.0-only";
  if (/BSD 3-Clause License/i.test(text)) return "BSD-3-Clause";
  if (/BSD 2-Clause License/i.test(text)) return "BSD-2-Clause";
  if (/The Unlicense/i.test(text)) return "Unlicense";
  return "NOASSERTION";
}

export async function refreshGitHubSource(source: GitHubSkillSource): Promise<GitHubSkillSource> {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "acs-source-"));
  try {
    git(tempRoot, ["init", "--quiet"]);
    git(tempRoot, ["remote", "add", "origin", source.repository]);
    const ref = source.ref || "HEAD";
    validateGitRef(ref);
    git(tempRoot, ["fetch", "--quiet", "--depth=1", "origin", ref]);
    const commit = git(tempRoot, ["rev-parse", "FETCH_HEAD"]);
    const files = git(tempRoot, ["ls-tree", "-r", "--name-only", commit]).split(/\r?\n/).filter(Boolean);
    const subtree = source.path?.replace(/^\/+|\/+$/g, "");
    const skillFiles = files.filter((file) => {
      if (!file.endsWith("/SKILL.md") && file !== "SKILL.md") return false;
      return !subtree || file.startsWith(`${subtree}/`);
    });
    if (skillFiles.length > 10_000) throw new Error("Repository contains too many SKILL.md files (limit: 10,000).");

    const licenseFile = files.find((file) => {
      if (file.includes("/")) return false;
      return /^(LICENSE|LICENCE|COPYING|UNLICENSE)(\.(MD|TXT))?$/i.test(file);
    });
    const repositoryLicense = licenseFile ? licenseId(git(tempRoot, ["show", `${commit}:${licenseFile}`])) : "NOASSERTION";
    const skills: GitHubSkillEntry[] = [];
    for (const file of skillFiles) {
      const manifest = parseSkillFrontmatter(git(tempRoot, ["show", `${commit}:${file}`]));
      const issues = validateSkillManifest(manifest);
      if (issues.length || !manifest) continue;
      const skillPath = file === "SKILL.md" ? "." : path.posix.dirname(file);
      if (subtree && skillPath !== subtree && !skillPath.startsWith(`${subtree}/`)) continue;
      const sourceRelativePath = subtree && skillPath.startsWith(`${subtree}/`)
        ? skillPath.slice(subtree.length + 1)
        : skillPath;
      let toolCompatibility: GitHubSkillEntry["toolCompatibility"];
      const metadataPath = path.posix.join(path.posix.dirname(file), "skill.yaml");
      if (files.includes(metadataPath)) {
        const metadata = parseYaml(git(tempRoot, ["show", `${commit}:${metadataPath}`]));
        const metadataIssues = validateSkillMetadata(metadata);
        if (metadataIssues.length) throw new Error(`Invalid skill metadata at ${metadataPath}: ${metadataIssues.map((issue) => issue.message).join("; ")}`);
        toolCompatibility = (metadata as { compatibility?: GitHubSkillEntry["toolCompatibility"] }).compatibility;
      }
      skills.push({
        name: String(manifest.name),
        description: String(manifest.description),
        path: sourceRelativePath,
        license: typeof manifest.license === "string" ? manifest.license : repositoryLicense,
        ...(typeof manifest.version === "string" ? { version: manifest.version } : {}),
        ...(Array.isArray(manifest.dependencies) ? { dependencies: manifest.dependencies as string[] } : {}),
        ...(typeof manifest.compatibility === "string" ? { compatibility: manifest.compatibility } : {}),
        ...(toolCompatibility ? { toolCompatibility } : {}),
      });
    }

    return {
      ...source,
      resolvedCommit: commit,
      checkedAt: new Date().toISOString(),
      license: repositoryLicense,
      ...(licenseFile ? { licenseFile } : {}),
      skills: skills.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
    };
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
}

export async function readGitHubSkillSnapshot(
  repository: string,
  commit: string,
  skillPath: string,
): Promise<Map<string, Buffer>> {
  if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error("External Skill snapshot requires a full commit SHA.");
  if (skillPath.startsWith("/") || skillPath.includes("\\") || skillPath.split("/").includes("..")) {
    throw new Error(`Invalid repository Skill path: ${skillPath}`);
  }
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "acs-install-"));
  try {
    git(tempRoot, ["init", "--quiet"]);
    git(tempRoot, ["remote", "add", "origin", repository]);
    git(tempRoot, ["fetch", "--quiet", "--depth=1", "origin", commit]);
    const resolved = git(tempRoot, ["rev-parse", "FETCH_HEAD"]);
    if (resolved !== commit) throw new Error(`Git returned ${resolved} while fetching locked commit ${commit}.`);
    const entries = git(tempRoot, ["ls-tree", "-r", "-z", "--full-tree", commit, "--", skillPath])
      .split("\0")
      .filter(Boolean);
    if (!entries.length) throw new Error(`Skill path not found at ${commit}: ${skillPath}`);
    if (entries.length > 10_000) throw new Error("Skill snapshot contains too many files (limit: 10,000).");
    const files = new Map<string, Buffer>();
    let totalBytes = 0;
    for (const entry of entries) {
      const separator = entry.indexOf("\t");
      const metadata = entry.slice(0, separator).split(" ");
      const filePath = entry.slice(separator + 1);
      if (separator < 0 || metadata[1] !== "blob") throw new Error(`Unsupported Git tree entry in Skill snapshot: ${filePath}`);
      if (metadata[0] === "120000") throw new Error(`Symbolic links are not allowed in Skill snapshots: ${filePath}`);
      const prefix = skillPath === "." ? "" : `${skillPath.replace(/\/$/, "")}/`;
      const relative = prefix && filePath.startsWith(prefix) ? filePath.slice(prefix.length) : filePath;
      if (!relative || path.posix.isAbsolute(relative) || relative.split("/").includes("..") || relative.split("/").includes(".git")) {
        throw new Error(`Unsafe file path in Skill snapshot: ${filePath}`);
      }
      const data = gitBytes(tempRoot, ["show", `${commit}:${filePath}`]);
      totalBytes += data.byteLength;
      if (totalBytes > 100 * 1024 * 1024) throw new Error("Skill snapshot exceeds the 100 MB size limit.");
      files.set(relative, data);
    }
    return files;
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
}
