import { parse, stringify } from "yaml";

export type SkillOwnership = "personal" | "external";

export interface LocalSkillSource {
  name: string;
  type: "local";
  path: string;
}

export interface GitHubSkillEntry {
  name: string;
  description: string;
  path: string;
  license: string;
  version?: string;
  dependencies?: string[];
  compatibility?: string;
  toolCompatibility?: SkillMetadata["compatibility"];
}

export interface GitHubSkillSource {
  name: string;
  type: "github";
  repository: string;
  ref?: string;
  path?: string;
  resolvedCommit?: string;
  checkedAt?: string;
  license?: string;
  licenseFile?: string;
  skills?: GitHubSkillEntry[];
}

export type SkillSource = LocalSkillSource | GitHubSkillSource;

export interface SourceRegistry {
  schemaVersion: 1;
  sources: SkillSource[];
}

export interface SkillManifest {
  name: string;
  description: string;
  version?: string;
  category?: string;
  tags?: string[];
  ownership?: SkillOwnership;
  license?: string;
  dependencies?: string[];
  compatibility?: string;
}

export interface SkillMetadata {
  schemaVersion: 1;
  compatibility?: {
    agents?: string[];
    projectTypes?: string[];
    minCliVersion?: string;
  };
}

export interface ValidationIssue {
  field: string;
  message: string;
}

export function validateSkillMetadata(value: unknown): ValidationIssue[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [{ field: "metadata", message: "Expected a YAML object." }];
  const metadata = value as Record<string, unknown>;
  const issues: ValidationIssue[] = [];
  if (metadata.schemaVersion !== 1) issues.push({ field: "schemaVersion", message: "Expected schema version 1." });
  if (metadata.compatibility !== undefined) {
    if (!metadata.compatibility || typeof metadata.compatibility !== "object" || Array.isArray(metadata.compatibility)) {
      issues.push({ field: "compatibility", message: "Expected a compatibility object." });
    } else {
      const compatibility = metadata.compatibility as Record<string, unknown>;
      for (const key of ["agents", "projectTypes"]) {
        const value = compatibility[key];
        if (value !== undefined && (!Array.isArray(value) || value.some((item) => typeof item !== "string" || !item.trim()))) {
          issues.push({ field: `compatibility.${key}`, message: "Expected a list of non-empty strings." });
        }
      }
      if (compatibility.minCliVersion !== undefined && (typeof compatibility.minCliVersion !== "string" || !/^\d+\.\d+\.\d+$/.test(compatibility.minCliVersion))) {
        issues.push({ field: "compatibility.minCliVersion", message: "Expected a semantic version such as 1.2.3." });
      }
    }
  }
  return issues;
}

export function parseYaml(text: string): unknown {
  return parse(text, { uniqueKeys: true });
}

export function stringifyYaml(value: unknown): string {
  return stringify(value, { lineWidth: 0 });
}

export function validateSourceRegistry(value: unknown): ValidationIssue[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return [{ field: "registry", message: "Expected a YAML object." }];
  }
  const registry = value as Record<string, unknown>;
  const issues: ValidationIssue[] = [];
  if (registry.schemaVersion !== 1) issues.push({ field: "schemaVersion", message: "Expected schema version 1." });
  if (!Array.isArray(registry.sources)) return [...issues, { field: "sources", message: "Expected a list of sources." }];
  const names = new Set<string>();
  registry.sources.forEach((item, index) => {
    const field = `sources[${index}]`;
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      issues.push({ field, message: "Expected a source object." });
      return;
    }
    const source = item as Record<string, unknown>;
    if (typeof source.name !== "string" || !kebabCaseName.test(source.name)) {
      issues.push({ field: `${field}.name`, message: "Use lowercase letters, numbers, and single hyphens." });
    } else if (names.has(source.name)) {
      issues.push({ field: `${field}.name`, message: `Duplicate source name: ${source.name}.` });
    } else names.add(source.name);
    if (source.type === "local") {
      if (typeof source.path !== "string" || !source.path.trim()) issues.push({ field: `${field}.path`, message: "A source path is required." });
    } else if (source.type === "github") {
      if (typeof source.repository !== "string" || !/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\.git$/.test(source.repository)) {
        issues.push({ field: `${field}.repository`, message: "Expected a normalized GitHub HTTPS repository URL." });
      }
      if (source.ref !== undefined && (typeof source.ref !== "string" || !source.ref.trim())) issues.push({ field: `${field}.ref`, message: "Git reference must be a non-empty string." });
      if (source.path !== undefined && (typeof source.path !== "string" || source.path.startsWith("/") || source.path.split("/").includes(".."))) {
        issues.push({ field: `${field}.path`, message: "Repository path must be relative and stay inside the repository." });
      }
      if (source.resolvedCommit !== undefined && (typeof source.resolvedCommit !== "string" || !/^[a-f0-9]{40}$/.test(source.resolvedCommit))) {
        issues.push({ field: `${field}.resolvedCommit`, message: "Resolved commit must be a full 40-character SHA." });
      }
      if (source.skills !== undefined && !Array.isArray(source.skills)) issues.push({ field: `${field}.skills`, message: "Expected a list of discovered skills." });
    } else {
      issues.push({ field: `${field}.type`, message: "Source type must be local or github." });
    }
  });
  return issues;
}

const kebabCaseName = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Validate the frontmatter fields required by the Agent Skills format. */
export function validateSkillManifest(value: unknown): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return [{ field: "manifest", message: "Expected a YAML object." }];
  }

  const manifest = value as Record<string, unknown>;
  if (typeof manifest.name !== "string" || !manifest.name.trim()) {
    issues.push({ field: "name", message: "A non-empty name is required." });
  } else if (manifest.name.length > 64 || !kebabCaseName.test(manifest.name)) {
    issues.push({ field: "name", message: "Use 1–64 lowercase letters, numbers, and single hyphens." });
  }

  if (typeof manifest.description !== "string" || !manifest.description.trim()) {
    issues.push({ field: "description", message: "A non-empty description is required." });
  } else if (manifest.description.length > 1024) {
    issues.push({ field: "description", message: "Description must be 1024 characters or fewer." });
  }

  if (manifest.version !== undefined && (typeof manifest.version !== "string" || !manifest.version.trim())) {
    issues.push({ field: "version", message: "Version must be a non-empty string when provided." });
  }
  if (manifest.compatibility !== undefined && (typeof manifest.compatibility !== "string" || !manifest.compatibility.trim() || manifest.compatibility.length > 500)) {
    issues.push({ field: "compatibility", message: "Compatibility must be a non-empty string of at most 500 characters." });
  }
  if (manifest.dependencies !== undefined) {
    if (!Array.isArray(manifest.dependencies) || manifest.dependencies.some((dependency) => typeof dependency !== "string" || !kebabCaseName.test(dependency))) {
      issues.push({ field: "dependencies", message: "Dependencies must be a list of kebab-case Skill names." });
    }
  }

  return issues;
}

export function parseSkillFrontmatter(markdown: string): Record<string, unknown> | null {
  const normalized = markdown.replace(/^\uFEFF/, "");
  const match = normalized.match(/^---\s*\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) return null;
  let result: unknown;
  try {
    result = parse(match[1], { uniqueKeys: true });
  } catch {
    return null;
  }
  return result && typeof result === "object" && !Array.isArray(result)
    ? result as Record<string, unknown>
    : null;
}

