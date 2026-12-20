const { contextBridge, ipcRenderer } = require('electron');

function listen(channel, callback) {
  const handler = (_event, data) => callback(data);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

contextBridge.exposeInMainWorld('pets', {
  init: () => ipcRenderer.invoke('dawanji:init'),
  onShowConsole: (callback) => listen('dawanji:show-console', callback),
  onShowGroup: (callback) => listen('dawanji:show-group', callback),
  groupPage: (active) => ipcRenderer.send('dawanji:group-page', active),
  onState: (callback) => listen('dawanji:state', callback),
  onGroupPreview: (callback) => listen('dawanji:group-preview', callback),
  modify: (id, settings) => ipcRenderer.invoke('dawanji:pet', id, settings),
  play: (id, action) => ipcRenderer.invoke('dawanji:play', id, action),
  walk: (id) => ipcRenderer.invoke('dawanji:walk', id),
  demo: (id) => ipcRenderer.invoke('dawanji:demo-action', id),
  send: (text, group) => ipcRenderer.invoke('dawanji:send', text, group),
  discuss: (text, ids, rounds) => ipcRenderer.invoke('dawanji:discuss', text, ids, rounds),
  stopDiscussion: () => ipcRenderer.invoke('dawanji:stop-discussion'),
  clear: () => ipcRenderer.invoke('dawanji:clear'),
  probe: (values, search) => ipcRenderer.invoke('dawanji:probe', values, search),
  provider: (values) => ipcRenderer.invoke('dawanji:provider', values),
  programSettings: (values) => ipcRenderer.invoke('dawanji:system', values),
  checkUpdate: () => ipcRenderer.invoke('dawanji:check-update'),
  installUpdate: () => ipcRenderer.invoke('dawanji:install-update'),
  cancelUpdate: () => ipcRenderer.invoke('dawanji:cancel-update'),
  openRelease: () => ipcRenderer.invoke('dawanji:open-release'),
  onUpdateProgress: (callback) => listen('dawanji:update-progress', callback),
  openCharacterFolder: () => ipcRenderer.invoke('dawanji:character-folder'),
  roleUpdate: action => ipcRenderer.invoke('dawanji:role-update', action),
  reloadCharacters: () => ipcRenderer.invoke('dawanji:reload-characters'),
  onAction: (callback) => listen('dawanji:action', callback),
  painted: (token) => ipcRenderer.send('dawanji:painted', token),
  drag: (phase, x, y) => ipcRenderer.send('dawanji:drag', phase, [x, y]),
  click: (doubleClick) => ipcRenderer.send('dawanji:click', doubleClick === true),
  openControls: () => ipcRenderer.send('dawanji:open-controls'),
  openTool: (id, kind) => ipcRenderer.invoke('dawanji:open-tool', id, kind),
  continueSpeech: () => ipcRenderer.send('dawanji:continue-speech'),
  onSpeech: (callback) => listen('speech:show', callback),
  onSpeechPosition: (callback) => listen('speech:position', callback),
  toolManifest: () => ipcRenderer.invoke('tool:request', 'manifest'),
  toolPlay: (action) => ipcRenderer.invoke('tool:request', 'play', action),
});

const tool = (name) => async (payload) => {
  try { return await ipcRenderer.invoke('tool:request', name, payload); }
  catch (error) { throw new Error(error.message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '')); }
};
contextBridge.exposeInMainWorld('petApp', {
  getCharacterName: tool('character'),
  getAiSettings: tool('get'), getRoleSettings: tool('get'), saveRoleSettings: tool('save'),
  onPreferencesChanged: (callback) => listen('tool:preferences', callback),
  getPreferences: tool('preferences'), organizePreferences: tool('organize'), removePreference: tool('removePreference'),
  clearPreferences: tool('clearPreferences'), getChatHistory: tool('history'), sendChatMessage: tool('send'),
  clearChatHistory: tool('clear'), readChatFile: tool('file'), openChatOutput: tool('output'), openChatLink: tool('link'),
  listSchedules: tool('list'), listActionChoices: tool('actions'), createSchedule: tool('create'), cancelSchedule: tool('cancel'),
  setScale: tool('set'), closeScalePanel: tool('close'),
  onScheduleUpdated: (callback) => listen('tool:schedules', callback),
  onAiSettingsUpdated: (callback) => listen('tool:settings', callback),
  onChatHistoryUpdated: (callback) => listen('tool:history', callback),
  onChatPreview: (callback) => listen('tool:preview', callback),
  onScaleChanged: (callback) => listen('tool:scale', callback),
});
