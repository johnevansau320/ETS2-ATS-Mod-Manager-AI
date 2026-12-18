const { contextBridge, ipcRenderer } = require('electron');
const call = (ch) => (...a) => ipcRenderer.invoke(ch, ...a);
contextBridge.exposeInMainWorld('api', {
  games: call('games'), profiles: call('profiles'), mods: call('mods'),
  loadProfile: call('load-profile'), saveProfile: call('save-profile'),
  folders: call('folders'), addFolder: call('add-folder'), removeFolder: call('remove-folder'),
  gameVersion: call('game-version'), findUpdate: call('find-update'),
  backup: call('backup'), launch: call('launch'), reveal: call('reveal'), deleteMods: call('delete-mods'),
  checkOrder: call('check-order'), orderRules: call('order-rules'), setOrderRules: call('set-order-rules'),
  gameLog: call('game-log'), advisorPreview: call('advisor-preview'), askAdvisor: call('ask-advisor'),
  advisorKeyStatus: call('advisor-key-status'), setAdvisorKey: call('set-advisor-key'),
  importDispatchKey: call('import-dispatch-key'), removeAdvisorKey: call('remove-advisor-key'),
  onCheckProgress: (cb) => { ipcRenderer.removeAllListeners('check-progress'); ipcRenderer.on('check-progress', (_e, p) => cb(p)); },
});
