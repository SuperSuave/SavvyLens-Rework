const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  connectTcp: (ip, port, timeoutMs = 5000) =>
    ipcRenderer.invoke('tcp:connect', { ip, port, timeoutMs }),
  sendTcp: (bytes) =>
    ipcRenderer.invoke('tcp:send', bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes)),
  disconnectTcp: () =>
    ipcRenderer.invoke('tcp:disconnect'),
  onTcpData: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('tcp:data', listener);
    return () => ipcRenderer.removeListener('tcp:data', listener);
  },
  onTcpDisconnected: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('tcp:disconnected', listener);
    return () => ipcRenderer.removeListener('tcp:disconnected', listener);
  },
  onTcpError: (callback) => {
    const listener = (_event, message) => callback(message);
    ipcRenderer.on('tcp:error', listener);
    return () => ipcRenderer.removeListener('tcp:error', listener);
  },
});
