---
'mikoshi-construct': minor
---

Factory: a repository can list extra network hosts for its card sessions in `construct.hosts.json` at its root, `{"hosts": ["registry.example.com"]}`. The factory reads the file only from main, never from a card's tree, the live board shows the hosts in force or why the file is unread, and a pull request that changes the file always stays with the owner.
