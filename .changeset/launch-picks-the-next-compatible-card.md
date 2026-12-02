---
'mikoshi-construct': patch
---

When a card's session ends, the launch node can now say whether that session should move on to another card. `LaunchNode.nextCard` picks the first card in start order that has no file collision with the ending card (checked by `overlapPath`), touches the same module or one in the same layer (checked by `modulesOf`, ignoring test and changeset paths), and whose dependencies are met. It names that card as the continuation. The session exits instead when it has reached its context line or when no such card is queued. This adds the decision only: the bus does not act on it yet. Starting the session in the next card's tree is #2526, and the composition model changes with it.
