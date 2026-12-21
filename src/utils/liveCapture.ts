import { Capacitor, registerPlugin } from '@capacitor/core';
import type { CANFrame, ConnectionConfig } from '../types';
import { GvretStreamParser, parseWebSocketJsonFrame, formatBitrate } from './canFd';
import {
  buildGvretHandshakeBytes,
  buildGvretKeepAliveBytes,
  buildGvretTxFrameBytes,
  decodeTcpEventPayload,
  encodeBase64,
  type GvretTcpDataEvent,
  type GvretTxFrameInput,
} from './gvretProtocol';
import { buildGvretSetBusParamsBytes } from './busManager';

export interface PluginListenerHandle {
  remove: () => Promise<void> | void;
}

export interface GvretTcpPluginInterface {
  probe?(options: { ip: string; port: number; timeoutMs?: number }): Promise<{ reachable: boolean; latencyMs?: number; error?: string }>;
  connect(options: { ip: string; port: number; timeoutMs?: number }): Promise<{ ip?: string; port?: number; connected?: boolean } | void>;
  send(options: { data?: string; bytes?: number[] }): Promise<{ bytesWritten?: number } | void>;
  disconnect(): Promise<void>;
  isConnected?(): Promise<{ connected: boolean }>;
  addListener(eventName: 'onTcpData', listenerFunc: (event: GvretTcpDataEvent) => void): Promise<PluginListenerHandle>;
  addListener(eventName: 'onTcpDisconnected', listenerFunc: (event: { reason?: string }) => void): Promise<PluginListenerHandle>;
  addListener(eventName: 'onTcpStatus', listenerFunc: (event: { status?: string; ip?: string; port?: number }) => void): Promise<PluginListenerHandle>;
}

export interface ElectronTcpApiInterface {
  connectTcp(ip: string, port: number, timeoutMs?: number): Promise<{ ip?: string; port?: number; connected?: boolean } | void>;
  sendTcp(bytes: Uint8Array | number[]): Promise<{ bytesWritten?: number } | void>;
  disconnectTcp(): Promise<void> | void;
  onTcpData(callback: (chunk: Uint8Array | ArrayBuffer) => void): () => void;
  onTcpDisconnected(callback: (event: { reason?: string }) => void): () => void;
  onTcpError?(callback: (message: string) => void): () => void;
}

export interface LiveHardwareStreamerOptions {
  isNativeAndroid?: boolean;
  isElectron?: boolean;
  tcpPlugin?: GvretTcpPluginInterface;
  electronApi?: ElectronTcpApiInterface;
  keepAliveIntervalMs?: number;
  reconnectDelayMs?: number;
}

export const GvretTcp = registerPlugin<GvretTcpPluginInterface>('GvretTcp');

export function resolveTcpEndpoint(connection: ConnectionConfig): { ip: string; port: number } {
  let ip = connection.ipAddress?.trim() || '';
  let port = connection.tcpPort;

  if ((!ip || !port) && connection.port) {
    const cleaned = connection.port.trim().split(/\s+/)[0];
    const match = cleaned.match(/^([^:]+):(\d+)$/);
    if (match) {
      if (!ip) ip = match[1];
      if (!port) port = Number(match[2]);
    }
  }

  return {
    ip: ip || '192.168.4.1',
    port: port && port > 0 && port <= 65535 ? port : 23,
  };
}

export function shouldUseAndroidNativeTcp(connection: ConnectionConfig, isNativeAndroid: boolean): boolean {
  if (!isNativeAndroid) return false;
  const { port } = resolveTcpEndpoint(connection);
  return connection.type === 'GVRET_IP' || port === 23;
}

export function shouldUseElectronNativeTcp(connection: ConnectionConfig, isElectron: boolean): boolean {
  if (!isElectron) return false;
  const { port } = resolveTcpEndpoint(connection);
  return connection.type === 'GVRET_IP' || port === 23;
}

export class LiveHardwareStreamer {
  private ws: WebSocket | null = null;
  private tcpDataListener: PluginListenerHandle | null = null;
  private tcpDisconnectListener: PluginListenerHandle | null = null;
  private electronUnsubscribers: Array<() => void> = [];
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private keepAliveTimer: ReturnType<typeof setInterval> | null = null;
  private isRunning = false;
  private isAndroidTcpConnected = false;
  private usedAndroidTcp = false;
  private isElectronTcpConnected = false;
  private usedElectronTcp = false;
  private binaryParser = new GvretStreamParser();

  private readonly tcpPlugin: GvretTcpPluginInterface;
  private readonly electronApiOverride?: ElectronTcpApiInterface;
  private readonly keepAliveIntervalMs: number;
  private readonly reconnectDelayMs: number;
  private readonly isNativeAndroidOverride?: boolean;
  private readonly isElectronOverride?: boolean;

  constructor(
    private connection: ConnectionConfig,
    private onFrame: (frame: CANFrame) => void,
    private onError: (msg: string) => void,
    options?: LiveHardwareStreamerOptions
  ) {
    this.tcpPlugin = options?.tcpPlugin ?? GvretTcp;
    this.electronApiOverride = options?.electronApi;
    this.keepAliveIntervalMs = options?.keepAliveIntervalMs ?? 2000;
    this.reconnectDelayMs = options?.reconnectDelayMs ?? 3000;
    this.isNativeAndroidOverride = options?.isNativeAndroid;
    this.isElectronOverride = options?.isElectron;
  }

  private getElectronApi(): ElectronTcpApiInterface | undefined {
    if (this.electronApiOverride) return this.electronApiOverride;
    if (typeof window !== 'undefined') {
      return (window as any).electronAPI as ElectronTcpApiInterface | undefined;
    }
    return undefined;
  }

  private describeSpeed(): string {
    if (this.connection.buses && this.connection.buses.length > 1) {
      return this.connection.buses
        .map(ch => {
          const speed = ch.canFdEnabled
            ? `FD ${formatBitrate(ch.baudRate)}/${formatBitrate(ch.dataBitrate || 2000000)}`
            : `Classic ${formatBitrate(ch.baudRate)}`;
          return `ch${ch.localBusIndex}: ${speed}${ch.enabled ? '' : ' [off]'}`;
        })
        .join(', ');
    }
    if (this.connection.canFdEnabled) {
      const dataSpeed = formatBitrate(this.connection.dataBitrate || 2000000);
      return `${formatBitrate(this.connection.baudRate)} / ${dataSpeed} CAN FD`;
    }
    return `${formatBitrate(this.connection.baudRate)} Classic CAN`;
  }

  public start() {
    if (this.isRunning) return;
    this.isRunning = true;
    this.connectTransport();
  }

  private connectTransport() {
    if (!this.isRunning) return;
    this.binaryParser.reset();

    const { ip, port } = resolveTcpEndpoint(this.connection);

    const electronApi = this.getElectronApi();
    const isElectron = this.isElectronOverride ?? (electronApi !== undefined && typeof electronApi.connectTcp === 'function');
    const isNativeAndroid = this.isNativeAndroidOverride ?? Capacitor.isNativePlatform();

    if (shouldUseAndroidNativeTcp(this.connection, isNativeAndroid)) {
      void this.startTcpAndroid(ip, port);
    } else if (shouldUseElectronNativeTcp(this.connection, isElectron)) {
      void this.startTcpElectron(ip, port);
    } else if (this.connection.type !== 'GVRET_IP') {
      this.onError(`${this.connection.name} (${this.connection.type}) is in browser standby mode. Use Desktop/Android or GVRET_IP for live hardware I/O.`);
    } else {
      this.startWebSocket(ip, port);
    }
  }

  private async removeAndroidListeners() {
    if (this.tcpDataListener) {
      try {
        await this.tcpDataListener.remove();
      } catch {
        // Ignore cleanup errors
      }
      this.tcpDataListener = null;
    }
    if (this.tcpDisconnectListener) {
      try {
        await this.tcpDisconnectListener.remove();
      } catch {
        // Ignore cleanup errors
      }
      this.tcpDisconnectListener = null;
    }
  }

  private removeElectronListeners() {
    for (const unsub of this.electronUnsubscribers) {
      try {
        unsub();
      } catch {
        // Ignore cleanup errors
      }
    }
    this.electronUnsubscribers = [];
  }

  private clearTimers() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.keepAliveTimer) {
      clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
  }

  private scheduleReconnect() {
    if (!this.isRunning || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.isRunning) {
        this.connectTransport();
      }
    }, this.reconnectDelayMs);
  }

  private async startTcpAndroid(ip: string, port: number) {
    this.usedAndroidTcp = true;
    this.isAndroidTcpConnected = false;
    this.clearTimers();
    await this.removeAndroidListeners();

    this.onError(`Connecting via Native Android GVRET TCP to ${ip}:${port} (${this.describeSpeed()})...`);
    try {
      this.tcpDataListener = await this.tcpPlugin.addListener('onTcpData', (event: GvretTcpDataEvent) => {
        try {
          const bytes = decodeTcpEventPayload(event);
          if (bytes.length > 0) {
            this.parseBinaryData(bytes);
          }
        } catch (err) {
          console.error('Error decoding Android TCP payload:', err);
        }
      });

      this.tcpDisconnectListener = await this.tcpPlugin.addListener('onTcpDisconnected', (event) => {
        this.isAndroidTcpConnected = false;
        this.clearTimers();
        if (this.isRunning) {
          this.onError(`Android GVRET TCP disconnected (${event?.reason || 'socket closed'}). Reconnecting...`);
          this.scheduleReconnect();
        }
      });

      await this.tcpPlugin.connect({ ip, port, timeoutMs: 5000 });
      if (!this.isRunning) {
        await this.tcpPlugin.disconnect();
        return;
      }

      this.isAndroidTcpConnected = true;

      // Switch GVRET adapter into binary mode (0xE7 0xE7 + info/time-sync/validation)
      const handshake = buildGvretHandshakeBytes();
      await this.tcpPlugin.send({ data: encodeBase64(handshake) });

      // Configure per-bus Classic CAN / CAN FD parameters only when explicit bus channels exist
      if (this.connection.buses && this.connection.buses.length > 0) {
        const busParams = buildGvretSetBusParamsBytes(this.connection.buses);
        if (busParams.length > 0) {
          await this.tcpPlugin.send({ data: encodeBase64(busParams) });
        }
      }

      if (this.keepAliveIntervalMs > 0) {
        const keepAliveBase64 = encodeBase64(buildGvretKeepAliveBytes());
        this.keepAliveTimer = setInterval(() => {
          if (this.isRunning && this.isAndroidTcpConnected) {
            void this.tcpPlugin.send({ data: keepAliveBase64 }).catch(() => {
              // Disconnect event will handle socket drop
            });
          }
        }, this.keepAliveIntervalMs);
      }

      this.onError(`Connected to GVRET over Android TCP at ${ip}:${port} (${this.describeSpeed()})`);
    } catch (e: any) {
      this.isAndroidTcpConnected = false;
      this.clearTimers();
      this.onError(`Android TCP connection error: ${e?.message || e}`);
      if (this.isRunning) {
        this.scheduleReconnect();
      }
    }
  }

  private async startTcpElectron(ip: string, port: number) {
    const electronAPI = this.getElectronApi();
    if (!electronAPI || typeof electronAPI.connectTcp !== 'function') {
      this.startWebSocket(ip, port);
      return;
    }

    this.usedElectronTcp = true;
    this.isElectronTcpConnected = false;
    this.clearTimers();
    this.removeElectronListeners();

    this.onError(`Connecting via Electron GVRET TCP to ${ip}:${port} (${this.describeSpeed()})...`);
    try {
      this.electronUnsubscribers.push(
        electronAPI.onTcpData((chunk: Uint8Array | ArrayBuffer) => {
          try {
            if (chunk && (chunk instanceof Uint8Array ? chunk.length > 0 : chunk.byteLength > 0)) {
              this.parseBinaryData(chunk);
            }
          } catch (err) {
            console.error('Error decoding Electron TCP payload:', err);
          }
        })
      );

      this.electronUnsubscribers.push(
        electronAPI.onTcpDisconnected((event) => {
          this.isElectronTcpConnected = false;
          this.clearTimers();
          if (this.isRunning) {
            this.onError(`Electron GVRET TCP disconnected (${event?.reason || 'socket closed'}). Reconnecting...`);
            this.scheduleReconnect();
          }
        })
      );

      if (typeof electronAPI.onTcpError === 'function') {
        this.electronUnsubscribers.push(
          electronAPI.onTcpError((err: string) => {
            if (this.isRunning) {
              this.onError(`Electron TCP error: ${err}`);
            }
          })
        );
      }

      await electronAPI.connectTcp(ip, port, 5000);
      if (!this.isRunning) {
        await electronAPI.disconnectTcp();
        return;
      }

      this.isElectronTcpConnected = true;

      // Switch GVRET adapter into binary mode (0xE7 0xE7 + info/time-sync/validation)
      const handshake = buildGvretHandshakeBytes();
      await electronAPI.sendTcp(handshake);

      // Configure per-bus Classic CAN / CAN FD parameters only when explicit bus channels exist
      if (this.connection.buses && this.connection.buses.length > 0) {
        const busParams = buildGvretSetBusParamsBytes(this.connection.buses);
        if (busParams.length > 0) {
          await electronAPI.sendTcp(busParams);
        }
      }

      if (this.keepAliveIntervalMs > 0) {
        const keepAliveBytes = buildGvretKeepAliveBytes();
        this.keepAliveTimer = setInterval(() => {
          if (this.isRunning && this.isElectronTcpConnected) {
            void electronAPI.sendTcp(keepAliveBytes).catch(() => {
              // Disconnect event will handle socket drop
            });
          }
        }, this.keepAliveIntervalMs);
      }

      this.onError(`Connected to GVRET over Electron TCP at ${ip}:${port} (${this.describeSpeed()})`);
    } catch (e: any) {
      this.isElectronTcpConnected = false;
      this.clearTimers();
      this.onError(`Electron TCP connection error: ${e?.message || e}`);
      if (this.isRunning) {
        this.scheduleReconnect();
      }
    }
  }

  private startWebSocket(ip: string, port: number) {
    const targetPort = port === 23 ? 80 : port;
    const wsUrl = (targetPort === 80 || !targetPort) ? `ws://${ip}/ws` : `ws://${ip}:${targetPort}/ws`;
    this.onError(`Connecting via WebSocket to ${wsUrl} (${this.describeSpeed()})...`);

    try {
      this.ws = new WebSocket(wsUrl);
      this.ws.binaryType = 'arraybuffer';

      this.ws.onopen = () => {
        this.binaryParser.reset();
        if (this.connection.type === 'GVRET_IP' && this.ws && this.ws.readyState === WebSocket.OPEN) {
          try {
            this.ws.send(buildGvretHandshakeBytes());
            if (this.connection.buses && this.connection.buses.length > 0) {
              const busParams = buildGvretSetBusParamsBytes(this.connection.buses);
              if (busParams.length > 0) {
                this.ws.send(busParams);
              }
            }
          } catch {
            // Ignore handshake send errors on JSON-only WebSocket bridges
          }
        }
        this.onError(`Connected to live hardware at ${ip}:${port} (${this.describeSpeed()})`);
      };

      this.ws.onmessage = (event) => {
        try {
          if (typeof event.data === 'string') {
            const raw = JSON.parse(event.data);
            const parsed = parseWebSocketJsonFrame(raw);
            if (parsed) {
              this.onFrame(parsed);
            }
          } else if (event.data instanceof ArrayBuffer) {
            this.parseBinaryData(event.data);
          }
        } catch (e) {
          console.error('Error parsing live frame:', e);
        }
      };

      this.ws.onerror = (err) => {
        console.warn('Live hardware WebSocket error:', err);
        this.onError(`Hardware connection error to ${ip}:${port}.`);
      };

      this.ws.onclose = () => {
        if (this.isRunning) {
          this.scheduleReconnect();
        }
      };
    } catch {
      this.onError(`Failed to open live connection to ${wsUrl}`);
    }
  }

  public async sendFrame(frame: GvretTxFrameInput): Promise<boolean> {
    if (!this.isRunning) return false;
    const packet = buildGvretTxFrameBytes(frame);

    if (this.isAndroidTcpConnected) {
      try {
        await this.tcpPlugin.send({ data: encodeBase64(packet) });
        return true;
      } catch (e: any) {
        this.onError(`Android GVRET TX error: ${e?.message || e}`);
        return false;
      }
    }

    if (this.isElectronTcpConnected) {
      const electronAPI = this.getElectronApi();
      if (electronAPI && typeof electronAPI.sendTcp === 'function') {
        try {
          await electronAPI.sendTcp(packet);
          return true;
        } catch (e: any) {
          this.onError(`Electron GVRET TX error: ${e?.message || e}`);
          return false;
        }
      }
    }

    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(packet);
        return true;
      } catch (e: any) {
        this.onError(`WebSocket TX error: ${e?.message || e}`);
        return false;
      }
    }

    return false;
  }

  private parseBinaryData(chunk: ArrayBuffer | Uint8Array) {
    const decodedFrames = this.binaryParser.push(chunk);
    for (const frame of decodedFrames) {
      this.onFrame(frame);
    }
  }

  public stop() {
    this.isRunning = false;
    this.isAndroidTcpConnected = false;
    this.isElectronTcpConnected = false;
    this.binaryParser.reset();
    this.clearTimers();

    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }

    void this.removeAndroidListeners();
    this.removeElectronListeners();

    if (this.usedAndroidTcp) {
      this.usedAndroidTcp = false;
      void this.tcpPlugin.disconnect().catch(() => {
        // Ignore teardown errors
      });
    }

    if (this.usedElectronTcp) {
      this.usedElectronTcp = false;
      const electronAPI = this.getElectronApi();
      if (electronAPI && typeof electronAPI.disconnectTcp === 'function') {
        void Promise.resolve(electronAPI.disconnectTcp()).catch(() => {
          // Ignore teardown errors
        });
      }
    }
  }
}
