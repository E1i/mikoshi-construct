---
name: add-client
description: Add a coding agent as a client of the factory by a description and a verification, with no code.
---

Add the client the person names. You write one file, `construct.clients/<id>.json`, and nothing else. You write no code, no script and no wrapper.

1. Read the client's own documentation for its installed version, and its help output. Do not answer from memory. Find: the command that runs one prompt without a window and prints JSON events; how a session is resumed by its id; how its own sandbox and its questions are switched off; its folder and the variables that move it; the hosts it needs; the prefixes of its variables.
2. Write the description with the fields [docs/cli.md](https://github.com/E1i/mikoshi-construct/blob/main/docs/cli.md#the-fields-of-a-client-description) lists. Leave out a value you did not find: it is then unmeasured. When the value is a required part of an object, leave out the whole object. Never put a key, a provider or a model into it.
3. Tell the person that the verification starts the client with a real model and spends tokens, and ask for the model. Then run `construct-intake verify-client <id> --model <model>`.
4. Read each failed row and its evidence, correct the description and run it again. Correct only from the documentation or from what the run showed.
5. Stop and say so when a row needs something a description cannot express, or when the same row fails three times. Do not work around the fence, add a host the client does not need, or ask for a change of the factory to make a row pass.
6. Report: the version, each row with its result, and in plain words what this client cannot do here.
