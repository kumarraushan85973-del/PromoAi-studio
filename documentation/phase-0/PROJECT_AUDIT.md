# PromoAI Studio — Existing Project Audit (Phase 0)

## 1. What was inspected

The working directory is `C:\Users\kumar`, i.e. the **Windows user profile root**, not a
project directory. It was inspected non-destructively: directory listing, Git state,
package manifests and the presence of source trees.

## 2. Findings

### 2.1 No existing PromoAI Studio code

- No `frontend/`, `backend/`, `ai-engine/`, `video-engine/`, `shared/`, `database/`,
  `storage/`, `documentation/`, `infrastructure/`, or `scripts/` directory exists.
- No `package.json` describing an application.
- No TypeScript, Next.js, Express or Prisma project of any kind.

**Conclusion: there is no existing PromoAI Studio repository. This is a greenfield build.**
Global Rules 2 and 3 (preserve existing code, never recreate unnecessarily) therefore have
nothing to preserve — and, equally, **nothing in the user profile was overwritten.**

### 2.2 Git state is an accident, not a repository

```
$ git -C . rev-parse --is-inside-work-tree
true
$ git -C . log --oneline
fatal: your current branch 'main' does not have any commits yet
$ git status --short | head
?? .android-studio/   ?? .android/   ?? AppData/   ?? Contacts/ ...
```

The home directory was initialised as a Git repository with **zero commits** and **no remote**.
Untracked output is the entire user profile (AppData, NTUSER.DAT, Downloads, …). This is not a
project repository and must not be used as one.

### 2.3 Incidental items in the profile

| Path | Nature | Relevance |
|---|---|---|
| `package-lock.json` | `{"name":"kumar","lockfileVersion":3,"packages":{}}` — empty stray lockfile | Not a project; ignored |
| `Test/` | Empty directory | Ignored |
| `.ollama/` | Ollama runtime home; blobs ≈ 2.9 GB across two models | Useful — the real LLM backend |
| `.gemini/`, `.copilot/`, `.clixad/`, `.vscode-insiders*/`, `.gradle/`, `.android*/` | Other tooling state | Untouched |
| `AndroidStudioProjects/`, `OneDrive/`, `Documents/`, `Downloads/`, `Music/`, `Videos/` | Personal data | Untouched |

No project-relevant configuration, environment file, or database schema was found.

## 3. Decision

Because the home directory contains personal data, tool state and an accidental empty Git
repository, the PromoAI Studio codebase is created in a **dedicated, self-contained folder**:

```
C:\Users\kumar\PromoAI-Studio\
```

Nothing outside that folder is modified. The folder gets its own `package.json` workspaces,
its own `.git`, and its own `documentation/` tree, satisfying the Phase 1 folder architecture
(`frontend/`, `backend/`, `ai-engine/`, `video-engine/`, `shared/`, `database/`, `storage/`,
`documentation/`, `infrastructure/`, `scripts/`).

## 4. Existing dependencies available for reuse

| Existing asset | Reused by PromoAI | Notes |
|---|---|---|
| Node.js 26 + npm 11 | Frontend, backend, shared, tooling | No npm installs yet |
| Python 3.15 (global) | *Not* reused for the AI engine | Too new for the ML stack; a dedicated venv on 3.11/3.12 is required later |
| Playwright 1.66 (Python) | Optional E2E testing later | Present globally |
| FFmpeg / FFprobe static build | Video engine (Phases 1/5 health checks, Phase 5 rendering) | Full-featured, on `PATH` |
| Ollama + `qwen2.5:1.5b`, `qwen2.5:3b` | LLM adapter (Phases 2–3) | Probed live and working |
