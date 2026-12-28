---
'mikoshi-construct': patch
---

Factory: the bus now reads the result of every finished night run of the mutations, the oldest first, and knows after a restart which nights it has read. A mutation that a night killed, let survive or found gone gets that outcome in the bus; one the bus had no record of is recorded first, with the card of its pull request, also when that card is already in the archive. A pull request with no known card is printed and raises the alarm of an unread artifact, and a mutation that stays unchecked for the same reason writes nothing.
