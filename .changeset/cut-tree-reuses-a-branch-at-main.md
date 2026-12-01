---
"mikoshi-construct": patch
---

Cutting a card's tree no longer refuses a local branch that holds no commit off main. When the card's branch already exists and its tip is an ancestor of `origin/main`, the tree is cut on it, reset to `origin/main`, and the cut says so. A branch with commits of its own is still refused, and the refusal names how many.
