---
'mikoshi-construct': patch
---

A card whose session the bus ends as undriven (no push, no release and no live process in its tree past the round time) no longer stays in work with no session, no PR and no stop. Beside the session end, the bus records a fault stop that names the start event and the dead tree, and readmits the card from its latest admission, so the launch node takes it again. A session end after a push or a release writes no stop, and the stop and the readmission are written once per start.
