# Battle Pets 2D — Multiplayer Edition (Beta)

This is a Node.js web-service version of the latest Battle Pets 2D Elite+ game. It keeps the existing single-player game and local save key, and adds real-time multiplayer using Socket.IO.

## Included multiplayer features

- Public lobby shared by everyone on this deployed server.
- Private rooms with 6-character invite codes (up to 8 players).
- Live player list showing each player's name and active pet.
- Co-op Ancient T-Rex boss battle. Requires at least 2 players in the same lobby; the room shares boss HP and all connected room players receive the victory reward.
- Turn-based PvP duels using the active pets' displayed stats.
- Pet trading: both players must accept the invite, choose one tradeable pet, and lock their offer. Pets on either player's active battle team are not tradeable.

## Run locally

Requires Node.js 20 or newer.

```bash
npm install
npm start
```

Then open `http://localhost:3000` in two browser windows/devices. For two separate devices, both need to be on the same network and open the host computer's local IP address on port 3000.

## Deploy to Render

This project needs a **Render Web Service** (Node.js), not a Static Site, because Socket.IO needs a persistent server process.

1. Put the contents of this folder in a GitHub repository.
2. In Render, create a new **Web Service** connected to that repository.
3. Select the Node runtime. Use build command `npm install` and start command `npm start`.
4. Deploy, then open the service URL. Share that exact URL with your brother so both devices connect to the same lobby server.

A `render.yaml` Blueprint file is included. It names the service `your-army` to match the current `your-army.onrender.com` address where possible. Render may require the existing Static Site to be removed before that name can be reused. Do not remove the old service until you have decided how you will preserve your current save and confirmed the new service can use the same hostname.

## Save data and beta limitations

- Choose one of the two fixed player profiles: `Harin` or `Zahin Pro`. Each profile stores the complete game save on the server, including pets, coins, gems, equipped team, levels, quests, upgrades, and collection progress.
- On the first login for a profile, the game imports the current phone's existing `battlePets2D_save_v1` local save if that cloud profile does not already exist. After that, the cloud save loads on any phone using the same deployed game URL.
- Cloud saves are written to `/var/data/profiles.json`. The included `render.yaml` attaches a 1 GB persistent disk and sets `DATA_DIR=/var/data`. **Persistent disks require a paid Render web service; free web services cannot attach one.** The Blueprint sets a paid `0.5c-512mb` service plan. Do not apply that upgrade unless the account owner approves the cost.
- Browser saves are tied to the exact site origin. If the deployed hostname changes, the old save will not automatically appear on the new hostname. Keep the old site available until the save migration has been confirmed on both phones.
- The profile names are not passwords. Anyone who knows the game URL can select either profile. This is intended for a small private game, not a secure public account system.
- Pet details and stats used by multiplayer are sent from the game client to the server. This beta is not strong anti-cheat protection for a public economy.
- Live rooms, boss fights, duels, and trade sessions clear if the server restarts. The player saves persist on the attached disk.

## Health check

`GET /health` returns a small JSON response. Render uses this route for its health check.

## Pet collection update

- Added Frostfang and Magma Golem (Mythic).
- Added Aurora Serpent and Tempest Roc (Godly).
- Added Emerald Phoenix and Jade Behemoth (Emerald).
- Added Eclipse Pegasus (Celestial).
- Pets upgraded using an Elite Token now display a visible `⭐ ELITE ⭐` label in inventory, pet details, the equipped HUD, battles, multiplayer lobby listings, and trade offers.


## Two-player cloud profile setup

1. Deploy this project as a Render **Web Service** (Node.js), using the included Blueprint settings.
2. Confirm the service has the `battle-pets-saves` persistent disk mounted at `/var/data` and `DATA_DIR` set to `/var/data`.
3. Open the same deployed URL on the phone that already has Harin's old save, open Multiplayer, choose **Harin**, then press **Load & Connect**.
4. On the phone that already has Zahin Pro's old save, choose **Zahin Pro** and press **Load & Connect**.
5. After each profile says its online save is loaded, close and reopen the game once on each phone to confirm its pets remain.

Important: the first time a profile is used, the current browser's local save is imported only if that cloud profile does not already exist. Do not choose the wrong profile on a phone that contains an old save, because the first login creates that profile from the current phone's save.
