# Releasing

A release is a tag, `vX.Y.Z`, on a commit of `main`, with notes on the repository's releases page. It covers the whole repository: the app and the skill in `skills/opsbot-desk/` go out together under one tag. The tag is the only version number. No file holds a copy of it.

## Cut a release

1. Merge work into `develop` by pull request. Each push to `develop` opens the pull request `Release: vX.Y.Z` into `main`, or refreshes the list of changes in its comment.
2. Set the version in its title. The workflow proposes the last tag with the patch number raised, or `v0.1.0` when there is no tag, and does not change the title later. Raise the minor number when the release has something new for the people or bots that use the Desk.
3. Replace its body with the release notes. No check reads the body, and it is published as it stands. Say what a bot has to do when it updates, and whether anything in `skills/opsbot-desk/templates/` changed.
4. Wait for the checks. GitHub may hold them, because a workflow opened the pull request: select **Approve workflows to run**. They include the tests of the skill's scripts against a real server, and the check that the command table in `SKILL.md` is current.
5. Merge it with a merge commit. That publishes: the workflow makes the tag and the release. The same checks then run again on `main`.

A title like `Release: v1.2.0-rc.1` makes a prerelease.

## What a tag means for a bot

A bot keeps a copy of the skill in its own repository. Installed by its tag, the copy is tied to the release:

```bash
npx skills add 'JarvusInnovations/opsbot-desk#vX.Y.Z' -s opsbot-desk -y
```

`skills-lock.json` then records the tag as `ref`, and the commit it names. Anyone can compare the copy with the release, file by file. Without a tag, the command takes the newest commit of `develop`, released or not.

`npx skills update` stays at the tag in the lock file. To move to another release, run the command above with the new tag.

Update in this order:

1. **The app.** In its checkout: `git fetch --tags`, `git checkout vX.Y.Z`, `bun install --frozen-lockfile`, `bun run build`. Then restart the server's unit. The app goes first because an older one does not know what newer scripts tell it.
2. **The skill**, with the command above and the same tag.
3. **The installed scripts**, when the templates changed. `scripts/opsbot-desk install` says which ones differ. `install --force` replaces them, and any changes of the bot's own in them.
4. Commit, and restart the waker's unit.

The skill has the details in [SKILL.md](../skills/opsbot-desk/SKILL.md), under *Update it*.

## Set up the repository, once

An owner or an admin does this. Workflows cannot.

- [ ] **`main` exists**, and is behind `develop`. Make it from a commit of `develop`. While it is missing, or is level with `develop`, the prepare workflow fails.
- [ ] **`develop` is the default branch**, and stays it.
- [ ] **Merge commits only.** Squash and rebase merges are off.
- [ ] **Head branches are deleted after a merge.**
- [ ] **Rulesets protect `develop` and `main`** from deletion and force-push. Without the one on `develop`, the setting above deletes `develop` when the first release is merged.
- [ ] **GitHub Actions may create pull requests** (Settings, Actions, General).
- [ ] **No token secret is needed.** The publish workflow makes the tag and the release with the built-in token. If a workflow is ever added that must run after a release, list it under `dispatch-workflows` there and give the job `actions: write`, because GitHub does not start workflows from a release the built-in token made.
- [ ] **A ruleset protects tags that start with `v`** from being moved or deleted. Bots rely on a tag staying where it is.
