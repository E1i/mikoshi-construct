# The MCP server: a guest works a card

`construct-intake mcp` lets an agent the factory did not start work one card: take it, read its rules,
run the check, hand in the evidence, ask a question. The level is Guest: the server adds no table, no
queue and no state, and a guest can write nothing the CLI could not write.

What the level leaves out:

- A guest has no session the bus knows, so a pull request returned to its session is refused, not
  resumed.
- The bus launches the queued cards of the shift. A guest that took one would work beside the bus, so
  `take_card`, `run_check` and `hand_in_evidence` refuse a card of the shift until someone holds it.
  The hold has to stay until the evidence is handed in.
- One request is answered at a time. The check can take many minutes, and until it ends the server
  answers nothing else, a `ping` included.
- Outside the factory's own checkout the check is the harness command recorded for the repository. It
  writes nothing to the bus: `gate.run` comes only from the factory's own pre-push gate.

The window is no guest. In a session the miko loop started, the server also offers `bus_request`,
`write_handoff` and `read_board`. Each is one call of what `pnpm bus:request`, `pnpm handoff:write` and
`pnpm board` run, with the same refusals. A guest sees the five tools and no trace of these. Two moves of
the window belong to the loop and have no tool: to wait for the bus and to end the session. The laws the
window keeps on a client without hooks stand in `scripts/window/window-laws.ts`.

The flow below is rendered from [composition/mcp.yaml](composition/mcp.yaml). Edit the model, then run
`pnpm composition:render`; `pnpm composition:check` fails when the diagram and the model drift apart.

<!-- composition:mcp -->
`runMcp(ui, ports, version, streams)` in `src/commands/mcp/index.ts` serves five tools to one MCP client over stdio, and each tool is one call the factory already had. The published CLI holds no port to a bus, so with no `ports` it refuses, names `construct-intake mcp` and exits 2. That bin resolves the bus, refuses with none, and loads `scripts/supervisor/mcp-root.ts`, which works in any repository that `init` or `attach` set up. There the check of a card is the harness command `construct.json` or `.construct/attach.json` records, run in the tree of the card, and it is refused when neither records one; in the factory's own checkout it is the pre-push gate. The pull request starts from the package. `replyTo` in `src/commands/mcp/protocol.ts` answers one JSON-RPC line at a time. While it serves, stdout carries the protocol only: whatever a port writes there goes to stderr. `mcpPortsOf` in `scripts/cli/mcp-ports.ts` holds the one rule of a guest: it takes, checks and hands in only a card that is held or is not the shift's, since the bus could launch or be running any other. A session the miko loop started, known by the marks of the loop in its environment, sees three tools more, the moves of the window: a request to the bus, the handoff and the board. A request sent so is signed by the loop and never carries the word of the owner. The server keeps no state and writes nothing of its own; every event comes from the call behind the tool.

```mermaid
flowchart LR
  subgraph b_entry["Entry"]
    bin["construct-intake mcp · the bus, or a refusal"]
    published["construct mcp · no ports"]
    refused["refused, construct-intake mcp named, exit 2"]
  end
  subgraph b_protocol["Protocol · JSON-RPC 2.0, one JSON per line"]
    serve["runMcp · one line in, at most one line out"]
    reply["replyTo · initialize, ping, tools/list, tools/call"]
  end
  subgraph b_ports["Ports · one tool, one existing call"]
    root["mcpPortsAt · the real calls in this repository"]
    guest["mcpPortsOf · a guest works only a card that is held or not the shift's"]
  end
  subgraph b_bus["What each call writes"]
    take["take_card · startTask, card.started"]
    rules["card_rules · runCard with the intake contract, a read"]
    check["run_check · the recorded harness command in the tree of the card, or our own prepush with gate.run"]
    evidence["hand_in_evidence · runTreePr, pr.opened"]
    question["ask_question · requestFromWindow, window.request"]
    request["bus_request · the window alone, requestThroughATool, window.request"]
    handoff["write_handoff · the window alone, runHandoffWrite, the handoff file"]
    board["read_board · the window alone, printBoard, a read"]
  end
  published --> refused
  bin --> root
  root --> guest
  guest --> serve
  serve --> reply
  reply -->|"take_card"| take
  reply -->|"card_rules"| rules
  reply -->|"run_check"| check
  reply -->|"hand_in_evidence"| evidence
  reply -->|"ask_question"| question
  reply -->|"bus_request"| request
  reply -->|"write_handoff"| handoff
  reply -->|"read_board"| board
```
<!-- /composition:mcp -->
