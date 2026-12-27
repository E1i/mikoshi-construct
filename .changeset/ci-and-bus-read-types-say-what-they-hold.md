---
'mikoshi-construct': patch
---

Factory: three types say what they hold. `CiState` is `RollupState`, `BusReader` of the board is `BoardBusReader`, and `BusReadOnlyPort` is `ReadOnlyBusAccess`. No alias is left for an old name, and a test goes red when one is declared again. Behaviour does not change.
