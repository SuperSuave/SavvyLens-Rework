import { Capacitor, registerPlugin } from '@capacitor/core';
import { CANFrame, ConnectionConfig } from '../types';
import { GvretStreamParser, parseWebSocketJsonFrame, formatBitrate } from './canFd';

interface GvretTcpPluginInterface {
  connect(options: { ip: string; port: number }): Promise<void>;
  disconnect(): Promise<void>;
  addListener(eventName: 'onTcpData', listenerFunc: (event: { data: number[] }) => void): Promise<any>;
}

const GvretTcp = registerPlugin<GvretTcpPluginInterface>('GvretTcp');

export class LiveHardwareStreamer {
  private ws: WebSocket | null = null;
  private tcpListener: any = null;
  private reconnectTimer: any = null;
  private isRunning = false;
  private binaryParser = new GvretStreamParser();

  constructor(
    private connection: ConnectionConfig,
    private onFrame: (frame: CANFrame) => void,
    private onError: (msg: string) => void
  ) {}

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
    this.binaryParser.reset();

    const ip = this.connection.ipAddress || '192.168.4.1';
    const port = this.connection.tcpPort || 23; // SuperSuave/can-do defaults to port 23 for raw TCP GVRET stream

    const isElectron = typeof window !== 'undefined' && (window as any).electronAPI !== undefined;
    const isNativeAndroid = Capacitor.isNativePlatform();

    if (port === 23 && isNativeAndroid) {
      this.startTcpAndroid(ip, port);
    } else if (port === 23 && isElectron) {
      this.startTcpElectron(ip, port);
    } else {
      this.startWebSocket(ip, port);
    }
  }

  private async startTcpAndroid(ip: string, port: number) {
    this.onError(`Connecting via Native Android TCP to ${ip}:${port} (${this.describeSpeed()})...`);
    try {
      this.tcpListener = await GvretTcp.addListener('onTcpData', (event: { data: number[] }) => {
        if (event && event.data) {
          const uint8 = new Uint8Array(event.data);
          this.parseBinaryData(uint8);
        }
      });
      await GvretTcp.connect({ ip, port });
      this.onError(`Connected to Android native TCP socket at ${ip}:${port} (${this.describeSpeed()})`);
    } catch (e: any) {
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
    } catch (e) {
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
          this.reconnectTimer = setTimeout(() => this.start(), 3000);
        }
      };
    } catch (e) {
      this.onError(`Failed to open live connection to ${wsUrl}`);
    }
  }

  private parseBinaryData(chunk: ArrayBuffer | Uint8Array) {
    const decodedFrames = this.binaryParser.push(chunk);
    for (const frame of decodedFrames) {
      this.onFrame(frame);
    }
  }

  public stop() {
    this.isRunning = false;
    this.binaryParser.reset();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    if (this.tcpListener && this.tcpListener.remove) {
      this.tcpListener.remove();
      this.tcpListener = null;
    }
    try {
      GvretTcp.disconnect();
    } catch (e) {}
  }
}
