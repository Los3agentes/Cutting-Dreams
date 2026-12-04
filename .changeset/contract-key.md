---
"cuttingfloor": minor
---

Every tool call carries the contract key from the tool list the app holds. A call from an out-of-date tool list (another key, or none) is refused with `tools_outdated` and asks the user to refresh the cuttingfloor connection, so a change to the tools never runs with an old caller's arguments.
