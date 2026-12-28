---
'mikoshi-construct': minor
---

Browser lab: `hands --digest <selector>` saves the raw output in the evidence directory and prints a short digest in its place: the node count and value of each selector, the console lines with a count of repeats, the dialogs, and the requests to the host of the opened page. With `--evidence` the lab also keeps a network journal that survives a navigation, and `hands close` writes it to `network.json`. The journal holds no headers and no cookies, and each value in a query or a body is replaced by its length unless `--test-data <text>` names it.
