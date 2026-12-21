const net = require('net');

/**
 * Opens a short-lived TCP connection to check if a host/port is reachable.
 * Never throws: resolves { reachable, latencyMs } or { reachable: false, error }.
 */
function probeTcp(ip, port, timeoutMs = 800) {
  return new Promise((resolve) => {
    const targetIp = typeof ip === 'string' ? ip.trim() : '';
    const targetPort = Number(port);

    if (!targetIp) {
      resolve({ reachable: false, error: 'IP address is required' });
      return;
    }
    if (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
      resolve({ reachable: false, error: `Invalid TCP port: ${port}` });
      return;
    }

    const budgetMs = Math.max(50, Number(timeoutMs) || 800);
    const startedAt = Date.now();
    const socket = new net.Socket();
    let settled = false;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      socket.removeAllListeners();
      socket.destroy();
      resolve(result);
    };

    socket.setTimeout(budgetMs, () => {
      finish({ reachable: false, error: `Timed out after ${budgetMs}ms` });
    });

    socket.once('connect', () => {
      finish({ reachable: true, latencyMs: Math.max(0, Date.now() - startedAt) });
    });

    socket.once('error', (err) => {
      finish({ reachable: false, error: err && err.message ? err.message : String(err) });
    });

    socket.connect(targetPort, targetIp);
  });
}

module.exports = { probeTcp };
