const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  probeTcp: (ip, port, timeoutMs = 800) =>
    ipcRenderer.invoke('tcp:probe', { ip, port, timeoutMs }),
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
  windowMinimize: () => ipcRenderer.send('window:minimize'),
  windowToggleMaximize: () => ipcRenderer.invoke('window:toggle-maximize'),
  windowClose: () => ipcRenderer.send('window:close'),
  windowIsMaximized: () => ipcRenderer.invoke('window:is-maximized'),
  onWindowMaximizedChange: (callback) => {
    const listener = (_event, maximized) => callback(Boolean(maximized));
    ipcRenderer.on('window:maximized-change', listener);
    return () => ipcRenderer.removeListener('window:maximized-change', listener);
  },
});
