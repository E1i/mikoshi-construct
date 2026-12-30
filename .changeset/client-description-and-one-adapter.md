---
"mikoshi-construct": patch
---

A client can join by a description instead of code: a JSON file in `construct.clients/`, named by the id of the client, read by one generic adapter that always runs inside our fence. No session starts on a described client yet: each start is refused as not verified on this machine. A lost connection the client calls retryable, and a client that prints nothing for 30 minutes, make the card wait and count no failure. `construct doctor` no longer names a client as unknown when a description of it stands beside `construct.json`.
