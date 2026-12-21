const { app, BrowserWindow, ipcMain } = require('electron');
const net = require('net');
const path = require('path');
const { probeTcp } = require('./tcpProbe.cjs');

let currentClientSocket = null;
let tcpSessionCounter = 0;

function closeActiveTcpSocket() {
  if (currentClientSocket) {
    const sock = currentClientSocket;
    currentClientSocket = null;
    sock.removeAllListeners();
    sock.destroy();
  }
}

ipcMain.handle('tcp:probe', async (_event, { ip, port, timeoutMs } = {}) => {
  return probeTcp(ip, port, timeoutMs);
});

ipcMain.handle('tcp:connect', (event, { ip, port, timeoutMs = 5000 } = {}) => {
  const trimmedIp = typeof ip === 'string' ? ip.trim() : '';
  const targetPort = Number(port) || 23;
  const connectTimeoutMs = Math.max(500, Number(timeoutMs) || 5000);

  if (!trimmedIp) {
    return Promise.reject(new Error('IP address is required'));
  }
  if (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
    return Promise.reject(new Error(`Invalid TCP port: ${port}`));
  }

  const sessionId = ++tcpSessionCounter;
  closeActiveTcpSocket();

  return new Promise((resolve, reject) => {
    let settled = false;
    let lastError = null;
    const client = new net.Socket();
    client.setNoDelay(true);
    client.setKeepAlive(true, 10000);

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        if (tcpSessionCounter === sessionId) {
          closeActiveTcpSocket();
        } else {
          client.destroy();
        }
        reject(new Error(`Connection timed out after ${connectTimeoutMs}ms`));
      }
    }, connectTimeoutMs);

    client.once('connect', () => {
      clearTimeout(timer);
      if (tcpSessionCounter !== sessionId) {
        client.destroy();
        if (!settled) {
          settled = true;
          reject(new Error('Connection superseded'));
        }
        return;
      }

      currentClientSocket = client;
      settled = true;
      console.log(`[Electron TCP] Connected to ${trimmedIp}:${targetPort}`);
      resolve({ ip: trimmedIp, port: targetPort, connected: true });
    });

    client.on('data', (chunk) => {
      if (tcpSessionCounter !== sessionId || event.sender.isDestroyed()) return;
      event.sender.send('tcp:data', new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength));
    });

    client.on('error', (err) => {
      clearTimeout(timer);
      const message = err && err.message ? err.message : String(err);
      lastError = message;
      console.error('[Electron TCP Error]', message);

      if (!settled) {
        settled = true;
        if (tcpSessionCounter === sessionId) {
          closeActiveTcpSocket();
        } else {
          client.destroy();
        }
        reject(new Error(message));
      } else if (tcpSessionCounter === sessionId && !event.sender.isDestroyed()) {
        event.sender.send('tcp:error', message);
      }
    });

    client.on('close', (hadError) => {
      clearTimeout(timer);
      if (tcpSessionCounter !== sessionId) return;

      if (currentClientSocket === client) {
        currentClientSocket = null;
      }
      console.log('[Electron TCP] Connection closed');

      if (settled && !event.sender.isDestroyed()) {
        const reason = lastError
          ? `Socket error: ${lastError}`
          : hadError
            ? 'Socket closed with error'
            : 'Remote host closed connection';
        event.sender.send('tcp:disconnected', { reason });
      }
    });

    client.connect(targetPort, trimmedIp);
  });
});

ipcMain.handle('tcp:send', (_event, payload) => {
  return new Promise((resolve, reject) => {
    if (!currentClientSocket || currentClientSocket.destroyed) {
      reject(new Error('TCP socket is not connected'));
      return;
    }

    let buf;
    if (Buffer.isBuffer(payload)) {
      buf = payload;
    } else if (payload instanceof Uint8Array) {
      buf = Buffer.from(payload.buffer, payload.byteOffset, payload.byteLength);
    } else if (ArrayBuffer.isView(payload)) {
      buf = Buffer.from(payload.buffer, payload.byteOffset, payload.byteLength);
    } else if (payload instanceof ArrayBuffer) {
      buf = Buffer.from(payload);
    } else if (Array.isArray(payload)) {
      buf = Buffer.from(payload);
    } else {
      reject(new Error('Unsupported TCP payload type'));
      return;
    }

    if (buf.length === 0) {
      resolve({ bytesWritten: 0 });
      return;
    }

    currentClientSocket.write(buf, (err) => {
      if (err) {
        reject(new Error(`Send failed: ${err.message}`));
      } else {
        resolve({ bytesWritten: buf.length });
      }
    });
  });
});

ipcMain.handle('tcp:disconnect', () => {
  tcpSessionCounter += 1;
  closeActiveTcpSocket();
});

const getWindowFromEvent = (event) => BrowserWindow.fromWebContents(event.sender);

ipcMain.on('window:minimize', (event) => {
  getWindowFromEvent(event)?.minimize();
});

ipcMain.handle('window:toggle-maximize', (event) => {
  const win = getWindowFromEvent(event);
  if (!win) return false;
  if (win.isMaximized()) {
    win.unmaximize();
  } else {
    win.maximize();
  }
  return win.isMaximized();
});

ipcMain.on('window:close', (event) => {
  getWindowFromEvent(event)?.close();
});

ipcMain.handle('window:is-maximized', (event) => {
  return Boolean(getWindowFromEvent(event)?.isMaximized());
});

function createWindow() {
  const mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    backgroundColor: '#030712',
    title: 'SavvyLens - CAN Bus Reverse Engineering',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: false,
      preload: path.join(__dirname, 'preload.cjs'),
    },
    autoHideMenuBar: true,
    frame: false,
  });

  mainWindow.on('maximize', () => {
    mainWindow.webContents.send('window:maximized-change', true);
  });
  mainWindow.on('unmaximize', () => {
    mainWindow.webContents.send('window:maximized-change', false);
  });

  // Enable F12 and Ctrl+Shift+I to toggle DevTools for diagnostics
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i')) {
      mainWindow.webContents.toggleDevTools();
      event.preventDefault();
    }
  });

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    console.error(`[Electron] Failed to load ${validatedURL}: ${errorDescription} (${errorCode})`);
  });

  mainWindow.on('closed', () => {
    tcpSessionCounter += 1;
    closeActiveTcpSocket();
  });

  const isDev = process.env.NODE_ENV === 'development' || !app.isPackaged;

  if (isDev) {
    mainWindow.loadURL('http://localhost:3000');
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }
}

app.whenReady().then(() => {
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('before-quit', () => {
  tcpSessionCounter += 1;
  closeActiveTcpSocket();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
