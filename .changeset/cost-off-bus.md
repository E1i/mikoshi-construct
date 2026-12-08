---
'mikoshi-construct': patch
---

`construct cost` and `construct doctor --factory` read the bus only through a port the program injects at its root: the cost readers (`readLedger`, `readBusTasks`, `readCheapTasks`, `cheapForecastOf`, `readCheapClasses`, `endedCards`) take a `CostBus`, and `factoryLiveness` and `factoryChecklist` take a `LivenessBus`. The cost, ledger, liveness and factory-checklist files no longer import any file the bus owns, and the liveness query no longer carries SQL of its own. Command output does not change.
