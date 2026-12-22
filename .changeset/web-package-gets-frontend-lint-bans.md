---
"mikoshi-construct": minor
---

The frontend lint bans follow the packages a repository carries, not the preset it chose. In a monorepo, the `eslint.config.mjs` that `construct init --preset monorepo` writes forbids state classes (`classList.add`, `remove`, `toggle`, `replace`) and inline style writes in the `src/` of every web package, beside the restrictions that package already had. A web package added later gets the bans from the next `construct sync --apply`, as long as the file is still the one the construct wrote; a `construct.json` written before this release needs no edit. Without a web package the config does not change, and an `eslint.config.mjs` you wrote yourself is left alone.
