---
'mikoshi-construct': patch
---

A card session that ends with its pull request can now move on to the next card. When the launch node leases a card and `LaunchNode.nextCard` names it as the continuation of a session that ended cleanly in the last 10 minutes, the launch starter cuts that card's own tree, carries the session's transcript into it, and resumes the same client session there with the card's prompt. Each card still gets its own tree, branch and pull request. A session is taken once. A session that failed, a held-tree relaunch, or a transcript that cannot be carried starts the card fresh, as before. The shift header tells a resumed session that the earlier card is no longer its own.
