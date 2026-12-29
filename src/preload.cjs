const { contextBridge, ipcRenderer } = require('electron');

const call = async (method, ...args) => {
  const { value, error } = await ipcRenderer.invoke('call', method, args);
  if (error) throw new Error(error);
  return value;
};

contextBridge.exposeInMainWorld('api', {
  call,
  on: (channel, fn) => {
    if (channel === 'library' || channel === 'meta' || channel === 'error' || channel === 'download' || channel === 'export' || channel === 'gate') ipcRenderer.on(channel, (_e, data) => fn(data));
  },
});
