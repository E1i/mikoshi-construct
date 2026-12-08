---
'mikoshi-construct': patch
---

browser lab: `browser-lab.mjs` reads its flags from one table of setters instead of a switch, which brings the file under the 800-line limit. Every flag and its usage error stays as it was.
