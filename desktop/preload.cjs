// The only thing the page can ask the app to do: store or remove the Claude API key. It can never read it back.
const {contextBridge, ipcRenderer} = require('electron');
contextBridge.exposeInMainWorld('folioDesktop', {setKey: key => ipcRenderer.invoke('set-key', key)});
