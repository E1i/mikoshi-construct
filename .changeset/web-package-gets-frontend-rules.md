---
"mikoshi-construct": minor
---

The frontend rules follow the packages a repository carries, not the preset it chose. When the repository root, or a package directly under `apps/`, `packages/`, `libs/` or `services/`, shows a web sign (an `index.html`, or a dependency such as `vite`, `vue`, `react-dom` or `astro`), `construct init` writes the CSS rules whatever the preset, so a monorepo with `apps/web` gets them. In a repository that already has a construct, `construct sync` lists the file and `construct sync --apply` writes it. The file is `.claude/rules/css.md`, or `.cursor/rules/css.mdc` with `--ai cursor`. A package anywhere else is not read. `construct soulkill --json` names the signs of each workspace package it reads in `workspacePackages[].webSigns`.
