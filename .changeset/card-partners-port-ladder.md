---
'mikoshi-construct': patch
---

The four ladder CLIs (`approve`, `brief-finish-cli`, `hash`, `morse-approve`) no longer read card bodies through `busCardBodies(busPath)`: each binds the read-only bus port `readOnlyBusAt(defaultBusPath(), BUS_CONTRACT.openReadOnly)` at its own root — the binding from `scripts/core/bus-readings.ts`, the opener injected from the bus adapter contract, so the readings the product bundles import no SQLite opener — and passes it to `cardBodyReaderOf` in `scripts/intake/parking-reads.ts`, which also gains `cardBodiesOf` and `parkedDependsOf` over the same port; the card-body SQL stays in parking-reads. The path forms stay, now delegating to the port forms, for the importers whose slices have not moved yet; gate:bus measures 667, unchanged.
