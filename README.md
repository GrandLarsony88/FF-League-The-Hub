# Fantasy Hub

Every league. One hub.

A read-only fantasy football hub that treats all your Sleeper leagues as one.

Open the page, type the invite code and a Sleeper username, and your leagues load straight from Sleeper's public API. Nothing is written to Sleeper, and no passwords are asked for.

- `index.html`: the door. Invite only for now: it asks for the invite code and opens the hub.
- `hub.enc`: the hub itself, encrypted with the invite code. Without the code it is unreadable.
- `flyer/`: the one-page flyer for league mates. The invite code is sent by text, not printed on it.

Live at: https://grandlarsony88.github.io/FF-League-The-Hub/
