---
"mikoshi-construct": patch
---

An amend no longer grows the card body: `intake --admit` removes the "shared with" notes an earlier admission left in the body before it writes its own, and keeps every other line. A shared note about a file under a test root is no longer written to the body; the corrections of the `card.admitted` event still carry it.
