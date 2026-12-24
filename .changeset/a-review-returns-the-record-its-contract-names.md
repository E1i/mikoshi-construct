---
'mikoshi-construct': patch
---

Factory: the verdict file of a review by the bus has a schema, `contract/contours/bus-review.schema.json`, and the contract of the review role names it. The review node checks the file with that schema and names the field that does not fit, and the prompt line that asks for the file is built from the same schema.
