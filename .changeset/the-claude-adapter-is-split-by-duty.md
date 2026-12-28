---
'mikoshi-construct': patch
---

Factory: the adapter of the Claude client is split by duty. `transcript.ts` reads the transcripts of the client, `session-journal.ts` parses the journal a session prints, and `adapter.ts` keeps the settings and the commands and binds the two into the contract of a client. The command line, the settings, the environment and the counters of a session stay the same.
