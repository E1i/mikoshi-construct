---
"mikoshi-construct": patch
---

The consumer smoke no longer stalls a release. Its consumer and role trees live at fixed paths under the smoke directory, cleaned on every run, and are recorded as trusted once in the client's config, so the client applies their permissions. A command that runs outside the sandbox, such as browser-lab, gets no allowed domains, and every role session starts with the account token, so `gh` reads the same repositories in answer and review as in launch. The status goes to the repository named by the checkout's origin remote, and a post that fails leaves the status `failure` with GitHub's answer, never `pending`.
