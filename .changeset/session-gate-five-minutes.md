---
'mikoshi-construct': patch
---

The session gate of an XS or S card now has a 5-minute budget: the prepush run takes the narrow selection plus the registry tier and trims it by the measured test weights in `scripts/ci/test-weights.json` to fit 300 s. The card's witnesses are always kept, the direct importers of the change come before the rest, and the trimmed test files are named in the prepush output and left to CI, which still runs the full suite. An M or L card keeps today's gate.
