import { Capacitor, registerPlugin } from '@capacitor/core';
import { CANFrame, ConnectionConfig } from '../types';
import { GvretStreamParser, parseWebSocketJsonFrame, formatBitrate } from './canFd';
import {
  buildGvretHandshakeBytes,
  buildGvretKeepAliveBytes,
  buildGvretTxFrameBytes,
  decodeTcpEventPayload,
  encodeBase64,
  GvretTcpDataEvent,
  GvretTxFrameInput,
} from './gvretProtocol';

export interface PluginListenerHandle {
  remove: () => Promise<void> | void;
}

export interface GvretTcpPluginInterface {
  connect(options: { ip: string; port: number; timeoutMs?: number }): Promise<{ ip?: string; port?: number; connected?: boolean } | void>;
  send(options: { data?: string; bytes?: number[] }): Promise<{ bytesWritten?: number } | void>;
  disconnect(): Promise<void>;
  isConnected?(): Promise<{ connected: boolean }>;
  addListener(eventName: 'onTcpData', listenerFunc: (event: GvretTcpDataEvent) => void): Promise<PluginListenerHandle>;
  addListener(eventName: 'onTcpDisconnected', listenerFunc: (event: { reason?: string }) => void): Promise<PluginListenerHandle>;
  addListener(eventName: 'onTcpStatus', listenerFunc: (event: { status?: string; ip?: string; port?: number }) => void): Promise<PluginListenerHandle>;
}

export interface LiveHardwareStreamerOptions {
  isNativeAndroid?: boolean;
  tcpPlugin?: GvretTcpPluginInterface;
  keepAliveIntervalMs?: number;
  reconnectDelayMs?: number;
}

const GvretTcp = registerPlugin<GvretTcpPluginInterface>('GvretTcp');

export function shouldUseAndroidNativeTcp(connection: ConnectionConfig, isNativeAndroid: boolean): boolean {
  if (!isNativeAndroid) return false;
  const port = connection.tcpPort || 23;
  return connection.type === 'GVRET_IP' || port === 23;
}

export class LiveHardwareStreamer {
  private ws: WebSocket | null = null;
  private tcpDataListener: PluginListenerHandle | null = null;
  private tcpDisconnectListener: PluginListenerHandle | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private keepAliveTimer: ReturnType<typeof setInterval> | null = null;
  private isRunning = false;
  private isAndroidTcpConnected = false;
  private usedAndroidTcp = false;
  private binaryParser = new GvretStreamParser();

  private readonly tcpPlugin: GvretTcpPluginInterface;
  private readonly keepAliveIntervalMs: number;
  private readonly reconnectDelayMs: number;
  private readonly isNativeAndroidOverride?: boolean;

  constructor(
    private connection: ConnectionConfig,
    private onFrame: (frame: CANFrame) => void,
    private onError: (msg: string) => void,
    options?: LiveHardwareStreamerOptions
  ) {
    this.tcpPlugin = options?.tcpPlugin ?? GvretTcp;
    this.keepAliveIntervalMs = options?.keepAliveIntervalMs ?? 2000;
    this.reconnectDelayMs = options?.reconnectDelayMs ?? 3000;
    this.isNativeAndroidOverride = options?.isNativeAndroid;
  }

  private describeSpeed(): string {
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

    const ip = this.connection.ipAddress || '192.168.4.1';
    const port = this.connection.tcpPort || 23; // GVRET over TCP defaults to port 23

    const isElectron = typeof window !== 'undefined' && (window as any).electronAPI !== undefined;
    const isNativeAndroid = this.isNativeAndroidOverride ?? Capacitor.isNativePlatform();

    if (shouldUseAndroidNativeTcp(this.connection, isNativeAndroid)) {
      void this.startTcpAndroid(ip, port);
    } else if (port === 23 && isElectron) {
      this.startTcpElectron(ip, port);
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
    }
  }

  private startTcpElectron(ip: string, port: number) {
    this.onError(`Connecting via Electron raw TCP to ${ip}:${port} (${this.describeSpeed()})...`);
    try {
      const electronAPI = (window as any).electronAPI;
      if (electronAPI && electronAPI.connectTcp) {
        electronAPI.connectTcp(ip, port, (buffer: ArrayBuffer) => {
          this.parseBinaryData(buffer);
        });
        electronAPI.onTcpError((err: string) => {
          this.onError(`TCP connection error: ${err}`);
        });
      } else {
        this.startWebSocket(ip, 81);
      }
    } catch {
      this.onError(`Failed to establish TCP connection to ${ip}:${port}`);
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
    this.binaryParser.reset();
    this.clearTimers();

    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }

    void this.removeAndroidListeners();

    if (this.usedAndroidTcp) {
      this.usedAndroidTcp = false;
      void this.tcpPlugin.disconnect().catch(() => {
        // Ignore teardown errors
      });
    }
  }
}
