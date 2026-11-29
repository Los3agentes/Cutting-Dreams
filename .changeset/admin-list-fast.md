---
'cuttingfloor': patch
---

The admin API's account list answers in seconds instead of almost a minute: each account's files are checked for the watermark together, from the records already read, instead of one file at a time. Listing accounts no longer counts as a use of their media, so it keeps no file past its 7 days. The account list is refreshed from WorkOS behind the answer once it is a minute old, so only the first call waits for it.
