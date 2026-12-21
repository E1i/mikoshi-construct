---
"mikoshi-construct": patch
---

An amend that carries new owner words (`--owner-words`) now restarts a pull request stopped at the review round limit. The bus starts one answer session on the new card body, reviews the push that follows, and merges only after a pass on it. An amend without new owner words still reopens nothing.
