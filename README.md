# AI Coding Skills Library

A TypeScript monorepo for organizing reusable AI coding skills across projects and assistants.

## Getting started

Requires Node.js 20+ and pnpm 9+.

```sh
pnpm install
pnpm build
pnpm --filter @acs/cli start -- init
```

The CLI currently supports:

- `acs init` to create `.ai-skills/config.yaml` and `.ai-skills/lock.yaml`.
- `acs source add personal ./skills` to register a local skills directory. The registry is stored in `.acs/sources.yaml`.
- `acs source add anthropic anthropics/skills --path skills` to register a GitHub source; `--ref <branch-or-tag>` can pin discovery to a chosen ref.
- `acs source list` to show registered sources and whether their directories are available.
- `acs source refresh [source-name]` to resolve source refs to commit SHAs, discover Skills, and record repository and Skill license metadata.
- `acs skill create api-design --source personal --description "Design consistent REST APIs"` to scaffold a Personal Skill.
- `acs skill list` (optionally `--source personal`) to discover valid Skills in registered sources.
- `acs skill reference <name> --source <source-name>` to add a discovered external Skill to project config and record its repository path, commit, ref, and license in `.ai-skills/references.yaml`.
- `acs add <name> --source <local-source>` to select a Personal Skill for the project.
- `acs install` to resolve dependencies, verify a deterministic SHA-256 lockfile, and materialize Skills under `.agents/skills/`.
- `acs adapter generate [--agent codex|claude-code|all]` to sync managed Skills and maintain generated instruction blocks in `AGENTS.md` and `CLAUDE.md`.
- `acs analyze` to detect a project type and recommend a preset; `acs preset list/apply` to manage standard Skill selections.
- `acs skill import` to snapshot an External Skill locally, `acs skill fork` to create an attributed Personal Fork, and `acs skill compare` to inspect upstream changes.
- `acs skill search <query>` to search discovered local and external Skills.
- `acs validate` and `acs doctor` to check project configuration, sources, Skill manifests, and setup.
- `acs skill score <name> --source <source>` to show a transparent 100-point quality rubric.
- `acs compatibility [--agent codex|claude-code]` to check structured `skill.yaml` compatibility against the project and enabled agents.
- `acs catalog export [--output file]` to create a shareable metadata-only registry index; use `--force` to replace an existing export.
- `acs dashboard [--port 4173]` to serve a read-only catalog page and JSON endpoint on localhost.
- `acs skill validate <path-to-SKILL.md>` to validate required Agent Skills frontmatter fields.

Each local source contains one folder per skill, with a `SKILL.md` file at the top level of that folder.

External source refreshes use the installed Git CLI and do not check out or execute repository files. Skills without a recognizable license are recorded as `NOASSERTION` for review.

Codex project Skills are stored in `.agents/skills/`; Claude Code project Skills are copied to `.claude/skills/`. Adapter generation preserves existing instruction-file content and updates only the marked ACS section.

Run `pnpm test` to build the workspace and run the CLI and source-manager integration tests.

Optional `skill.yaml` compatibility metadata uses this shape:

```yaml
schemaVersion: 1
compatibility:
  agents: [codex, claude-code]
  projectTypes: [react, nextjs]
  minCliVersion: 0.1.0
```

See [docs.md](./docs.md) for product scope and architecture.
