'use strict';
// A trimmed game.log.txt built from real ATS lines (paths, names and shapes as the game writes them).
const FIX = [
  '00:00:00.000 : [sys] Command line:  D:\\SteamLibrary\\steamapps\\common\\American Truck Simulator\\bin\\win_x64\\amtrucks.exe -unlimitedlog',
  '00:00:06.429 : [zipfs] Alaska_Expansion_Promods_Canada_Connections_v1.2.3.scs: Created, 210 entries',
  '00:00:07.100 : <WARNING> [mods] Incompatible mod - EMMN Expansion',
  '00:00:07.276 : <WARNING> [mods] Incompatible mod - Trucksmap USA 1.7pa1',
  "00:00:12.144 : Set profile finished: 'Demo-Driver_77'",
  '00:00:29.935 : [mods] Active 4 mods (local: 2, workshop: 2)',
  '00:00:29.935 : [mods] Active local mod Trucksmap USA 1.7.1.62 (name: Trucksmap USA 1.7.1.62, version: 1.7.1.62, author: Stoppable Trucking)',
  '00:00:29.935 : [mods] Active local mod CanaMania_v2.61.4 (name: CanaMania v2.61.4, version: 2.61.4, author: ManiaX)',
  '00:00:29.936 : [mods] Active workshop mod ID 3803861130 (name: Allan’s America Background Map 16K – Dark, version: 3.0, author: Allan)',
  '00:00:29.936 : [mods] Active workshop mod ID 3217770606 (name: Weather_3.9_16k, version: 2.0, author: Juninho944)',
  "00:00:34.874 : <ERROR> [unit] File '<D:/Game Docs/American Truck Simulator/mod/CanaMania_v2.61.4.scs | >/def/world/vegetation.canada.sii', line 8:",
  "00:00:34.874 :     Unknown attribute 'foo'",
  "00:00:35.281 : <WARNING> [unit] The pointer to 'traffic_rule.limit_10k' looks like dangling pointer.",
  "00:00:35.281 : <ERROR> [unit] The unit 'sign.can10' of type 'sign_model' has dangling pointer (to 'traffic_rule.limit_10k') in the attribute named 'traffic_rule'.",
  "00:00:42.449 : <ERROR> Unable to find 'sign.can100' for 'Sign' 0x5CA77DB10E800001",
  "00:00:42.449 : <ERROR> Unable to find 'sign.can100' for 'Sign' 0x5DAE9B54F7800001",
  '00:00:47.196 : Map base sectors successfully loaded.',
  '00:04:48.358 : [sys] Process manager shutdown.',
].join('\r\n') + '\r\n';

const FIX_DLC = FIX + "00:04:49.000 : <ERROR> [unit] File '<D:/SteamLibrary/steamapps/common/American Truck Simulator/dlc_arizona.scs | >/def/x.sii', line 3:\r\n";

function many(n) {
  let s = FIX;
  for (let i = 0; i < n; i++) s += `00:01:00.000 : <ERROR> Unable to find 'item.${i}' for 'Sign' 0x${i.toString(16)}\r\n`;
  return s;
}

const MODS = [
  { id: 'Trucksmap USA 1.7.1.62', file: 'D:\\Game Docs\\American Truck Simulator\\mod\\Trucksmap USA 1.7.1.62.scs', source: 'FILE', name: 'Trucksmap USA' },
  { id: 'CanaMania_v2.61.4', file: 'D:\\Game Docs\\American Truck Simulator\\mod\\CanaMania_v2.61.4.scs', source: 'FILE', name: 'CanaMania v2.61.4' },
  { id: 'mod_workshop_package.00000000E2BAFE4A', file: 'D:\\SteamLibrary\\steamapps\\workshop\\content\\270880\\3803861130\\universal.scs', source: 'STEAM', workshopId: '3803861130', name: 'Allan’s America Background Map' },
  { id: 'mod_workshop_package.00000000BFB1B32E', file: 'D:\\SteamLibrary\\steamapps\\workshop\\content\\270880\\3217770606\\universal.scs', source: 'STEAM', workshopId: '3217770606', name: 'Weather' },
];
// The log lists active mods bottom-up (as the profile file stores them); IDS is the app's top -> bottom order.
const IDS = MODS.map((m) => m.id).reverse();

module.exports = { FIX, FIX_DLC, many, MODS, IDS };
