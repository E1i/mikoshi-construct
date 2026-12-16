---
"mikoshi-construct": patch
---

`scripts/construct/geometry-witness.mjs`, a new carrier beside `browser-witness.mjs`, compares the geometry of a base and a head: the rounded box of every visible element and the scroll width of the document, on every page and width it is given. It exits 0 only when something was compared and no page outside the affected ones differs, 1 when one does, and 127 when a page could not be loaded on either side. It writes a before and an after screenshot of every affected page and of every page that differs.
