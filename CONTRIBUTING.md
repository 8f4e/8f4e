# Contributing to 8f4e

Thanks for helping improve 8f4e.

## Looking for a Place to Start?

Start with the [open good first issues](https://github.com/8f4e/8f4e/labels/good%20first%20issue), which are selected as entry points for new contributors.

Check the issue's assignees, recent comments, and linked pull requests. If the issue is unassigned, go ahead and start
work right away, then leave a comment on the issue saying you've started. Use the issue discussion for questions about
scope or setup.

## Prerequisites

- Use the Node.js version in [`.nvmrc`](.nvmrc) and the exact npm version in [`package.json`](package.json).
  From the repository root, run `nvm install` if you need the pinned Node.js version. After `nvm use`, check `npm --version`
  and install the pinned npm version with `npm install --global npm@<version>` if needed.
- Install Git LFS and run `git lfs install` before cloning. In an existing checkout, `git lfs pull` fetches the screenshot baselines.

## Getting Started

```bash
nvm use
git submodule update --init --recursive
npm ci
npx nx run @8f4e/editor-webapp:dev
```

The editor development target builds and watches its dependencies. The editor runs at <http://localhost:3000>.
To work on the product website and galleries, run `npx nx run @8f4e/8f4e-website:dev` and open <http://localhost:3001>.

For native development, see the setup instructions for the [Linux runtime](apps/runtime-linux/README.md) or
the [Daisy runtime](apps/runtime-daisy/README.md).

## Finding Your Way Around

Find the relevant package in the [workspace map](README.md#workspace-architecture) and check its README for local setup
and tests. See the [repository guidelines](AGENTS.md) for engineering conventions and the [language documentation](docs/README.md)
for 8f4e syntax and behavior.

## Development Workflow

Run checks through Nx from the repository root so it can build workspace dependencies and reuse cached results.
Use `npx nx show project <name>` to see which checks a project provides. The [Nx workflow guide](docs/nx-workflow.md)
has commands for building, linting, type-checking, and testing individual or affected projects.

For browser and screenshot tests, install Chromium with `npx playwright install chromium`.
See the [editor web app guide](apps/editor-webapp/README.md) for offline and update tests and the
[default composition guide](editor/compositions/editor-default/README.md) for editor screenshot tests.

## Commits

Use Conventional Commits.

- `feat(package-name): <summary>` for package-specific features.
- `fix(package-name): <summary>` for package-specific fixes.
- `feat: <summary>` or `fix: <summary>` for root-level or cross-package changes.
- `docs: <summary>` or `docs(scope): <summary>` for documentation-only changes.
- `chore(ci): <summary>` or `chore(tooling): <summary>` for non-release maintenance.

For Nx-managed releases, `fix` selects a patch bump, `feat` a minor bump, and a breaking change a major bump.
Use `fix` for maintenance that should ship. `chore(release)` is reserved for generated commits. See the [release workflow](docs/releasing.md).

## Pull Requests

Include the following in your pull request.

- A concise summary of what changed and why.
- Test notes with exact commands run.
- Linked issues when applicable.
- Screenshots or GIFs for editor or UI changes.
- Documentation updates when behavior, public APIs, examples, or contributor workflows change.

Before opening a PR, run the narrowest useful validation for your change. For shared compiler, editor, or runtime changes, prefer type-checking and testing all affected projects through Nx.

If you find the project useful, consider giving the repository a star on GitHub.
