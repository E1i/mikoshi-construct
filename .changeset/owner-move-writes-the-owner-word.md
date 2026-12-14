---
"mikoshi-construct": patch
---

An owner move (`owner.launch`, `owner.requeue`, `owner.stop`, `owner.takeover`) run as a request from the owner's own shell writes the owner's word for that move into the owner channel itself, so `miko request owner.requeue --task …` from the installed package goes through without a separate `construct say` naming a pnpm line the repository does not have. Run from an agent, window or card session, it writes no word and the bus refuses the move as before.
