---
'mikoshi-construct': patch
---

Host vitals are sampled once, by the supervisor. Its heartbeat, every 30 s, is the only place that runs `notifyutil` for thermal pressure, and it writes the sample to `vitals.json` in the machine directory beside `limit.json`. `ps -U <uid>` runs only when load per core or thermal pressure crossed its line, or at most every 5 minutes. `sysctl -n kern.maxprocperuid` runs once per supervisor start. Node heartbeats sample nothing. The launch HostGate reads thermal pressure from the stored sample and spawns nothing of its own. It still holds launches on heavy pressure and halves free slots on moderate. A sample older than 2 minutes reads as `unknown`, so a silent supervisor never holds launches on an old reading.
