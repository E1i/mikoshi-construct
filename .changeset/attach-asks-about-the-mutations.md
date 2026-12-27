---
'mikoshi-construct': minor
---

`construct attach` asks whether the CI of the repository runs the mutations, `ci` or `off`, with `off` chosen first; `--mutations <ci|off>` and `--mutation-minutes <n>` answer it, and under `--yes` without the flag the answer is `off`. The answer is recorded as `mutations` in `.construct/attach.json`. For `ci` attach writes `.github/workflows/mutations.yml`, the one file it leaves visible to git, for a person to commit; a file of that name already there is left as it is. `construct detach` removes the workflow only while it is as written and git does not track it, and `construct attach --upgrade` renews it only while it is as written.
