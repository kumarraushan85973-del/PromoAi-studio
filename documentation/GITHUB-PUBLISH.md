# Publishing PromoAI Studio on GitHub

This is the checklist for putting the project on GitHub so that **someone else can clone
it on their own laptop, double-click `start.bat`, and have a working app** — no manual
toolchain setup, no "install PostgreSQL first, then read step 4".

The repository is already configured for
<https://github.com/kumarraushan85973-del/PromoAi-studio>.

---

## 1. What must never be committed

Already in `.gitignore`, listed here so it stays that way:

| Path | Why |
|---|---|
| `node_modules/` | recreated by `npm ci` |
| `infrastructure/pgdata/` | a live PostgreSQL data directory: 1,300+ files, machine specific, ~65 MB |
| `.env`, `.env.local` | real secrets (JWT secret, database password) |
| `ai-engine/.venv/` | recreated by `start.bat` |
| `storage/` | uploads and rendered MP4s |
| `.promoai-setup.json` | records what this particular laptop installed |
| `storage/models/` | downloaded Piper voices and model weights |

Check before pushing:

```powershell
git status --short
git ls-files | Select-String -Pattern 'pgdata|node_modules|\.env$|\.venv'
```

The second command must print nothing except `.env.example` files.

## 2. Remove the local database directory from git tracking

The first commit tracked `infrastructure/pgdata`. The files stay on disk, they are just
no longer part of the repository:

```powershell
git rm -r --cached infrastructure/pgdata
git commit -m "Stop tracking the local PostgreSQL data directory"
git push
```

`.gitignore` now excludes it, so it cannot come back.

### Optional: purge it from history too

The directory is still inside the old commits (about 65 MB of clone size). Only needed if
you care about repository size:

```powershell
winget install --id GitHub.GitLFS --exact   # optional, not required
pip install git-filter-repo
git filter-repo --path infrastructure/pgdata --invert-paths
git remote add origin https://github.com/kumarraushan85973-del/PromoAi-studio.git
git push --force
```

`git filter-repo` rewrites every commit hash — fine for a repository with one author and
no collaborators.

## 3. Verify a clean checkout works

The real test of "someone else can run it" is a fresh clone into a new folder:

```powershell
cd $env:TEMP
git clone https://github.com/kumarraushan85973-del/PromoAi-studio.git promoai-test
cd promoai-test
.\start.bat --setup-only
```

Expected result: it installs or confirms Node.js, PostgreSQL, Python and FFmpeg, then
reports `Setup complete - everything is in place.` Start it afterwards with
`.\start.bat`.

Useful failure probes:

```powershell
.\start.bat --help              # flag list, no work done
.\start.bat --no-install        # report missing tools without downloading
.\start.bat --setup --yes       # full re-run, no prompts
```

## 4. What a new user sees

`README.md` opens with the one-command quick start, the table of what gets downloaded, the
flag list and the manual steps for people who prefer (or need) to do it by hand. Keep that
section accurate: it is the first thing anyone reads.

## 5. Optional: continuous integration

A workflow is included at `.github/workflows/ci.yml`. It runs on Windows, installs the npm
dependencies, generates the Prisma client, typechecks and builds — proving on every push
that a clean checkout compiles without a database or any local setup.

Nothing in CI needs secrets: `.env` files are created from the `.example` templates with
placeholder values, and the tests that need a database are not part of the workflow.

## 6. Licence

There is deliberately no `LICENSE` file yet. Without one, the code is "all rights
reserved" — people may read and run it, not reuse it. If you want others to reuse it, add
a licence (MIT and Apache-2.0 are the usual choices for this kind of project) and mention
it in the README. Third-party model weights keep their own licences either way.
