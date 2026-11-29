---
'mikoshi-construct': patch
---

Board header labels. The model reading `model v<N>` reads `ghost protocol v<N>`, from the same `modelVersion`; the UI reading `ui v<N>` reads `board v<N>`, from the same `ui-version.json`; and `refresh <period> · next in <s>s` reads `refresh in <s>s`, the existing countdown and nothing else. The rest of the header is unchanged.
