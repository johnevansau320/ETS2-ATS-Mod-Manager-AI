<p align="center"><img src="docs/logo.png" width="640" alt="Truck Mod Manager AI"></p>

A compact mod manager for **Euro Truck Simulator 2** and **American Truck Simulator** on Windows. It shows every mod you have installed next to your profile's load order, so you can sort, enable and disable mods faster than in the game's own Mod Manager.

![Truck Mod Manager AI](docs/screenshot.png)

**New in 1.3.2:** the cost shown before Ask AI sends is now realistic (it was about half the real cost).

**New in 1.3.1:** an **Ask AI** button in the top bar opens the Game log and asks in one click.

**New in 1.3.0:** this is *Truck Mod Manager AI*, a separate app from Truck Mod Manager (which keeps *Check order* without AI). Both can be installed side by side. On its first start the AI app copies Truck Mod Manager's settings (extra mod folders, rules); after that each app keeps its own. *Log* reads the game's last `game.log.txt` and shows its errors grouped by mod, incompatible mods, and what changed since the previous run. *Ask AI* (optional, with your own Claude API key) suggests load-order changes you can apply with one click.

**New in 1.2.0:** *Check order* finds mods that override each other, mods that have no effect, and fixes or patches that sit below the mod they change.

## Features

* **ETS2 and ATS**, with every profile (local and Steam Cloud) in a drop-down.
* **Two lists**: *Available* (all installed mods, from the mod folder and the Steam Workshop) and *Load order* (the profile's active mods, top = highest priority).
* **Sort the load order** by dragging, with ▲ ▼ / Top / Bottom, multi-select (Ctrl/Shift-click) and double-click to add or remove. **Undo / Redo** (Ctrl+Z / Ctrl+Y).
* **Version check**: mods made for an older game version are marked *Incompatible*; the ⚠ button counts the active ones and filters the list to them. The ⟳ button looks for an update (Workshop page, Workshop search or a web search).
* **Names for every mod**: from the mod's manifest, from what your other profiles saved, or from the Steam Workshop title.
* **Right-click a mod** to add it to or remove it from the load order, show it in its folder, or **delete** it: local mod files go to the Recycle Bin after you confirm (and leave this profile's load order). Workshop mods are removed by unsubscribing, so the menu opens their Workshop page instead.
* **Check order** reads the file list of every active mod and tags the load order:
  * **OVERRIDES**: this mod replaces files of a mod below it (often what you want). Hover to see which mods and files.
  * **NO EFFECT**: every file of this mod is replaced by mods above it, so it changes nothing in the game.
  * **MOVE?**: a fix, patch, compatibility or `zz` mod sits below a mod it changes, or one of your own rules is broken. The **↑** button on the tag moves it straight above that mod (Undo puts it back).
  * **CAN'T CHECK**: the mod's file names are hidden on purpose (locked mods), so it can't be compared.

  Right-click a mod and choose **Keep above…**, then click another mod, to make your own rule. The ⚑ button filters the list to mods with problems. Nothing moves unless you click, and nothing is saved until *Save load order*. Results update as you reorder. The first check reads every active mod; after that, unchanged mods are remembered. The check compares files with the same path: two mods that change the same truck from differently named files are not detected.
* **Log** opens the *Game log* panel (in place of *Available*) for the selected game. It reads `game.log.txt` from the game's Documents folder (read only) and shows:
  * when the log was written, how long the session ran, and the error and warning counts;
  * whether the mods the game loaded match the profile shown (and which profile the log was made with if it was another one);
  * mods the game reported as incompatible;
  * errors that name a mod's files, grouped by mod (click a name to find it in the load order);
  * all other errors and warnings, folded and grouped by kind. Big map setups always have many of these; most are harmless;
  * the change since the previous run, once you have played again.
* **Ask AI** (the cyan button in the top bar, or in the Game log panel) sends a summary to Claude and lists suggested changes (move above, move below, deactivate, find update, look at), each with its reason and the log lines or mod description it rests on. Click a suggestion to apply it; Undo puts it back; nothing is saved until *Save load order*.
  * **What is sent:** the load order (mod ids, names, versions, *Check order* findings), your own rules, the log summary, and each mod's own description text. **Removed first:** your profile name, Windows user name and folder paths. The app asks before each send and shows the size and rough cost.
  * **Your own key:** Ask AI uses your own Claude API key and your own Anthropic account, billed there (typically about $0.20–0.40 per question with Claude Opus 5.5, depending on how many mods you have; the app shows its estimate before sending). No key ships with the app. Click **Key…** and paste a key from [console.anthropic.com](https://console.anthropic.com), or **Use TS Dispatch's key** if TS Dispatch on this PC already has one. The key is stored encrypted for your Windows account and is never shown again. Without a key, everything except Ask AI works.
  * The AI can be wrong, especially about specific map mods: the mod authors' own load-order instructions come first.
* **Extra mod folders** (*Folders…*) for mods kept outside the game's own mod folder.
* **Safe saving**: *Save load order* writes the profile's active-mod list only and makes a backup of `profile.sii` first. *Backup* saves a copy wherever you choose.
* **Launch** starts the game through Steam.

## Install

Download **TruckModManagerAISetup-<version>.exe** from the [latest release](../../releases/latest) and run it, or use the portable zip (unzip anywhere and run `Truck Mod Manager AI.exe`).

The installer isn't code-signed, so Windows SmartScreen may say *Windows protected your PC*: click **More info**, then **Run anyway**.

## Use

1. Close the game (it rewrites the profile when it exits).
2. Choose **ETS2** or **ATS** and your profile.
3. Add, remove and reorder mods (click **Check order** to spot conflicts, **Log** to see what the game reported last time), then click **Save load order**.
4. Start the game; the Mod Manager in the game shows the new order.

If a profile is saved in the game's binary format, the app says so: set `g_save_format "2"` in the game's `config.cfg`, load the profile in the game once, then try again.

Steam Cloud profiles: the game may download the cloud copy over your change. If that happens, turn off Steam Cloud for the profile in the game, or save the load order again after the game has synced.

## Build from source

Needs Node.js 20 or later.

```
npm install
npm start            # run
npm test             # unit tests
# optional, against a real log:  TMM_REAL_LOG=".../game.log.txt" npm test
npm run installer    # dist\ (portable) and release\ (installer)
```

## Support

These apps are free and stay free. If they've made your hauls better and you'd like to say thanks, you can [buy me a coffee](https://buymeacoffee.com/johnevansau320). More apps and mods: [johnevansau.com](https://johnevansau.com).

## Licence

MIT. Not affiliated with SCS Software. Inspired by the GMC Mod Manager; no code from it is used.
