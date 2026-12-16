# FF-The Hub

A read-only fantasy football hub that treats all your Sleeper leagues as one.

Open the page, type a Sleeper username, and your leagues load straight from Sleeper's public API. Nothing is written to Sleeper, and no passwords are asked for.

- `index.html`: the door. Invite only for now: it asks for the invite code and opens the hub.
- `hub.enc`: the hub itself, encrypted with the invite code. Without the code it is unreadable.
- `owner.lock.json`: the owner's money data, encrypted with the owner PIN. Without the PIN it is unreadable.

Live at: https://grandlarsony88.github.io/FF-League-The-Hub/
