---
'mikoshi-construct': patch
---

Factory: the Operator role is gone from the bus, and the only role left is miko. Old Operator events stay in the journal and are skipped: they give no row and no rejection. The first start after the update rebuilds the projections once, which removes the Operator's row. On the board, the health of the window is now the health of Miko: alive while the window's last event is at most 10 minutes old, and otherwise what the role record of miko says.
