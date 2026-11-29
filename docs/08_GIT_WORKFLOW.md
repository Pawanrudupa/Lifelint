# 08. Git and GitHub workflow

Goal: a history that reads like the real, careful build of a product, with many small commits that each stand on their own.

## Principles
1. **One logical change per commit.** The code, its tests and any doc change for it go together. The commit builds and all checks pass.
2. **Commit often, push at the end of every session** (and before any risky refactor).
3. **Never pad.** No empty commits, whitespace commits, backdating or history rewriting after a push. The plan already yields about 90 real commits; a reviewer can tell the difference.
4. **`main` is always green and releasable.** Work happens on short-lived branches.

## Identity (so contributions are credited)
```
git config --global user.name "Your Name"
git config --global user.email "ID+Pawanrudupa@users.noreply.github.com"   # or a verified email on your account
git config user.email   # verify inside the repo
```
GitHub counts a commit on your profile when it is authored with an email linked to your account and it lands on the default branch (or gh-pages) of a non-fork repository. If the repo is private, turn on "Include private contributions on my profile" in your profile settings.
Optional but professional: sign commits so they show "Verified" (SSH signing):
```
git config --global gpg.format ssh
git config --global user.signingkey ~/.ssh/id_ed25519.pub
git config --global commit.gpgsign true
```
and add the same key under GitHub Settings, SSH and GPG keys, as a **signing key**.

## Branching
- `main`: protected. Branch from it, merge back by pull request.
- Names: `type/phase-short-slug`, for example `feat/f-gcal-sync`, `fix/e-merge-journal-race`, `docs/a-readme`, `chore/a-ci`.
- One branch per phase chunk of 3 to 10 related tasks; one pull request per branch. Open the PR as a draft early.

## Commit messages (Conventional Commits)
```
<type>(<scope>): <imperative summary, at most 72 chars>

<why this change, what it does, notable decisions. Wrap at 72.>

Refs: F6
```
Types: `feat`, `fix`, `refactor`, `perf`, `test`, `docs`, `build`, `ci`, `chore`, `style`, `revert`.
Scopes: `domain`, `db`, `api`, `adapters`, `gcal`, `gmail`, `auth`, `extract`, `llm`, `invariants`, `solver`, `drafts`, `policy`, `executor`, `settle`, `audit`, `mcp`, `jobs`, `notify`, `web`, `ui`, `journey`, `loom`, `patch`, `a11y`, `evals`, `ops`, `security`, `privacy`, `repo`, `github`.
The summary line is the line from `07_MASTER_PLAN.md` (task ids like B7 or F6). Add `!` for a breaking change (`feat(api)!: ...`) and explain it in the body.

## Pull requests
- Title: conventional summary. Body: the PR template (what, why, tasks, checks, risks, screenshots for UI).
- CI must pass: lint, types, tests, build, secret scan.
- **Merge method: rebase and merge**, which keeps every commit and a linear history. Disable "squash" and "merge commit" in repository settings, otherwise your many commits collapse into one.
- Delete the branch after merging.

## Tidy before you push
```
git add -p                     # stage hunks that belong to one task
git commit                     # write the message from the plan
git rebase -i origin/main      # reorder or reword your own unpushed commits only
git push -u origin <branch>
```
Amend only unpushed commits. Never force-push `main`. Undo something already pushed with `git revert`.

## A typical session (3 to 8 commits)
1. `git switch main && git pull --rebase && git switch -c feat/phase-slug`
2. Run `/next-task` in Antigravity (or do it by hand). Read the diff yourself.
3. Run `scripts/check` (ruff, pyright, pytest, eslint, tsc, build as relevant).
4. Commit with the exact planned message plus `Refs:`.
5. Repeat for the next task. Push at the end. Open or update the PR.

## Releases
- Annotated tags: `git tag -a v0.1.0 -m "Sandbox product end to end"` then `git push origin v0.1.0`.
- Keep `CHANGELOG.md` (Keep a Changelog format): Added, Changed, Fixed, Security, grouped under each version.
- Create a GitHub Release from the tag using the changelog entry (automated in J6).

## Repository settings checklist
- Default branch `main`; branch protection: require pull request, require status checks (`api`, `web`, `secrets`), require linear history, block force pushes and deletions.
- Allow **rebase merging only**; automatically delete head branches.
- Enable Dependabot alerts and security updates, secret scanning and push protection.
- Labels: `phase:0` to `phase:12`, `type:feat`, `type:fix`, `type:docs`, `type:chore`, `area:backend`, `area:web`, `area:security`, `stretch`, `good-first-task`.
- Milestones: one per release tag in the release map. Issues: one per task group (for example "Phase F: Google integration", its tasks as a checklist). Do not create one issue per task.
- Topics, description, social preview image (1280 by 640), pinned repository.

## AI-assisted development
If an agent writes code, you remain the author: review every diff, run the checks, and be able to explain every module. State the workflow honestly in the README (J10).
