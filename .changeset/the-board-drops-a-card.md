---
'mikoshi-construct': minor
---

Factory: the dialog of a card that has not ended carries a drop control with a required reason. It names the open cards that depend on the card and shows the answer of the bus. It writes the same owner word and `owner.drop` request as `construct-answer '#<card>' drop "<reason>"`, through `POST /drop` of the live board, behind the same checks as `/shell`. The factory's keep-alive now starts the board from its own root, `scripts/cli/board-server-root.ts`, which holds the way to the bus. A server started by hand with `construct board` answers `501` and writes nothing.
