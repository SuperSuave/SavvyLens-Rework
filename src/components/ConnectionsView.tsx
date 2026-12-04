import React, { useState } from 'react';
import { 
  Cpu, Radio, Plus, Trash2, CheckCircle2, AlertCircle, Wifi, 
  Settings2, Activity, ArrowRight, Shield, Zap, Cable, Play, Pause, Smartphone
} from 'lucide-react';
import { ConnectionConfig } from '../types';
import { NetworkDeviceDetector } from './NetworkDeviceDetector';
import { CAN_FD_DATA_BITRATES, formatBitrate } from '../utils/canFd';

interface ConnectionsViewProps {
  connections: ConnectionConfig[];
  setConnections: React.Dispatch<React.SetStateAction<ConnectionConfig[]>>;
  onConnectDevice: (connection: ConnectionConfig) => void;
  onDisconnectDevice: (connectionId: string) => void;
  onNavigateToSniffer: () => void;
  onSwitchToMobile?: () => void;
}

export const ConnectionsView: React.FC<ConnectionsViewProps> = ({
  connections,
  setConnections,
  onConnectDevice,
  onDisconnectDevice,
  onNavigateToSniffer,
  onSwitchToMobile
}) => {
  const [showManualForm, setShowManualForm] = useState(false);
  const [newConnName, setNewConnName] = useState('');
  const [newConnType, setNewConnType] = useState<ConnectionConfig['type']>('GVRET_IP');
  const [newPort, setNewPort] = useState('/dev/ttyUSB0');
  const [newIpAddress, setNewIpAddress] = useState('192.168.4.1');
  const [newTcpPort, setNewTcpPort] = useState(23);
  const [newBaud, setNewBaud] = useState(500000);
  const [newCanFdEnabled, setNewCanFdEnabled] = useState(false);
  const [newDataBitrate, setNewDataBitrate] = useState(2000000);

  const handleManualAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newConnName.trim()) return;

    const newConn: ConnectionConfig = {
      id: 'conn-' + Date.now(),
      name: newConnName.trim(),
      type: newConnType,
      status: 'Connected',
      baudRate: newBaud,
      canFdEnabled: newCanFdEnabled,
      dataBitrate: newCanFdEnabled ? newDataBitrate : undefined,
      port: newConnType === 'GVRET_IP' ? `${newIpAddress}:${newTcpPort}` : newPort,
      ipAddress: newConnType === 'GVRET_IP' ? newIpAddress : undefined,
      tcpPort: newConnType === 'GVRET_IP' ? newTcpPort : undefined,
      isLogging: true
    };

    onConnectDevice(newConn);
    setNewConnName('');
    setShowManualForm(false);
  };

  const handleUpdateConnFd = (connId: string, canFdEnabled: boolean, dataBitrate?: number) => {
    setConnections(prev => prev.map(c =>
      c.id === connId
        ? { ...c, canFdEnabled, dataBitrate: canFdEnabled ? (dataBitrate ?? c.dataBitrate ?? 2000000) : c.dataBitrate }
        : c
    ));
  };

  const activeConnection = connections.find(c => c.status === 'Connected');

  return (
    <div className="flex-1 flex flex-col bg-slate-950 text-slate-100 p-6 overflow-y-auto font-sans">
      <div className="max-w-6xl mx-auto w-full space-y-6">
        {/* View Header */}
        <div className="flex flex-wrap items-center justify-between pb-4 border-b border-slate-800 gap-4">
          <div>
            <h1 className="text-xl font-bold text-white flex items-center space-x-2.5">
              <Cpu className="w-6 h-6 text-blue-400" />
              <span>Hardware Interfaces & Network Device Hub</span>
            </h1>
            <p className="text-xs text-slate-400 mt-1">
              Painless auto-discovery and zero-config pairing for WiCAN OBD-II (ESP32-C3) running CAN-Do (SuperSuave) or stock MeatPi firmware via GVRET over IP.
            </p>
          </div>

          <div className="flex items-center space-x-3">
            {onSwitchToMobile && (
              <button
                onClick={onSwitchToMobile}
                className="px-3 py-2 bg-indigo-900/40 hover:bg-indigo-900/70 text-indigo-200 border border-indigo-700/60 rounded-xl text-xs font-semibold flex items-center space-x-1.5 transition"
                title="Switch to Mobile Companion View"
              >
                <Smartphone className="w-4 h-4 text-indigo-400" />
                <span>Mobile UI Mode</span>
              </button>
            )}

            {activeConnection && (
              <button
                onClick={onNavigateToSniffer}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-semibold flex items-center space-x-2 transition shadow-sm"
              >
                <span>Go to Live Sniffer</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            )}

            <button
              onClick={() => setShowManualForm(!showManualForm)}
              className="px-3 py-2 bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700 rounded-xl text-xs font-semibold flex items-center space-x-1.5 transition"
            >
              <Plus className="w-4 h-4 text-blue-400" />
              <span>{showManualForm ? 'Hide Manual Form' : 'Add Custom Port'}</span>
            </button>
          </div>
        </div>

        {/* SECTION 1: Automated Network Device Detector for WiCAN & CAN-Do */}
        <NetworkDeviceDetector
          connections={connections}
          onConnectDevice={onConnectDevice}
          onDisconnectDevice={onDisconnectDevice}
        />

        {/* SECTION 2: Manual Custom Connection Form (collapsible) */}
        {showManualForm && (
          <form onSubmit={handleManualAdd} className="bg-slate-900 border border-slate-800 p-5 rounded-2xl space-y-4 shadow-lg">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white flex items-center space-x-2">
                <Cable className="w-4 h-4 text-blue-400" />
                <span>Manual Interface Configuration</span>
              </h3>
              <button 
                type="button" 
                onClick={() => setShowManualForm(false)} 
                className="text-slate-400 hover:text-white text-xs"
              >
                Cancel
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Interface Name</label>
                <input
                  type="text"
                  placeholder="e.g. WiCAN Shop WiFi or CAN-Do USB"
                  value={newConnName}
                  onChange={e => setNewConnName(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500"
                  required
                />
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">Protocol / Hardware Driver</label>
                <select
                  value={newConnType}
                  onChange={e => setNewConnType(e.target.value as any)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500"
                >
                  <option value="GVRET_IP">GVRET over IP (WiCAN / EVTV / Wireless)</option>
                  <option value="GVRET">GVRET / SavvyCAN Serial USB</option>
                  <option value="SocketCAN">SocketCAN (Linux native can0/can1)</option>
                  <option value="Lawicel">Lawicel / CANtact / SLCAN</option>
                  <option value="MQTT">MQTT CAN Bus Telemetry Bridge</option>

                </select>
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">Bus Bitrate</label>
                <select
                  value={newBaud}
                  onChange={e => setNewBaud(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-500 font-mono"
                >
                  <option value={500000}>500,000 bps (Standard Automotive)</option>
                  <option value={250000}>250,000 bps (Heavy Duty / J1939)</option>
                  <option value={1000000}>1,000,000 bps (1 Mbps High-Speed)</option>
                  <option value={125000}>125,000 bps (Body / Comfort CAN)</option>
                </select>
              </div>
            </div>

            {newConnType === 'GVRET_IP' ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">IP Address / mDNS Hostname</label>
                  <input
                    type="text"
                    value={newIpAddress}
                    onChange={e => setNewIpAddress(e.target.value)}
                    placeholder="192.168.4.1 or wican.local"
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">TCP Port</label>
                  <input
                    type="number"
                    value={newTcpPort}
                    onChange={e => setNewTcpPort(Number(e.target.value))}
                    placeholder="23 (WiCAN) or 10001 (CAN-Do)"
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>
            ) : (
              <div>
                <label className="block text-xs text-slate-400 mb-1">Serial Port / Device Node</label>
                <input
                  type="text"
                  value={newPort}
                  onChange={e => setNewPort(e.target.value)}
                  placeholder="/dev/ttyUSB0 or COM3"
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-blue-500"
                />
              </div>
            )}

            {/* CAN FD Dual-Bitrate Configuration */}
            <div className="bg-slate-950 border border-slate-800 rounded-xl p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="flex items-center space-x-2 text-xs cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={newCanFdEnabled}
                    onChange={e => setNewCanFdEnabled(e.target.checked)}
                    className="rounded border-slate-700 bg-slate-900 text-cyan-500 focus:ring-0"
                  />
                  <span className={`font-semibold ${newCanFdEnabled ? 'text-cyan-300' : 'text-slate-300'}`}>
                    Enable CAN FD (Flexible Data-Rate, up to 64 bytes)
                  </span>
                </label>

                {newCanFdEnabled && (
                  <div className="flex items-center space-x-2">
                    <label className="text-xs text-slate-400 whitespace-nowrap">Data Phase Bitrate:</label>
                    <select
                      aria-label="Data Phase Bitrate"
                      value={newDataBitrate}
                      onChange={e => setNewDataBitrate(Number(e.target.value))}
                      className="bg-slate-900 border border-cyan-500/40 rounded-lg px-2.5 py-1 text-xs text-cyan-200 font-mono focus:outline-none focus:border-cyan-400"
                    >
                      {CAN_FD_DATA_BITRATES.map(opt => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {newCanFdEnabled && (
                <div className="flex items-start space-x-2 text-[11px] text-amber-300/90 bg-amber-950/20 border border-amber-500/30 rounded-lg p-2.5">
                  <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <span>
                    <strong>Hardware Requirement:</strong> Stock ESP32-C3 WiCAN adapters use a Classic CAN TWAI controller and cannot receive CAN FD frames. Use a CAN FD-capable interface such as <strong>WiCAN Pro</strong>, <strong>MCP2518FD GVRET</strong>, <strong>PCAN-USB FD</strong>, or <strong>SocketCAN FD</strong>.
                  </span>
                </div>
              )}
            </div>

            <button
              type="submit"
              className="px-5 py-2.5 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-semibold transition shadow-sm cursor-pointer"
            >
              Add and Activate Interface
            </button>
          </form>
        )}

        {/* SECTION 3: Configured Interfaces List */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-white flex items-center space-x-2">
                <Settings2 className="w-4 h-4 text-blue-400" />
                <span>Configured Hardware Interfaces</span>
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Switch between connected hardware devices or virtual loopbacks
              </p>
            </div>
            <span className="text-xs text-slate-400 font-mono">
              {connections.length} configured
            </span>
          </div>

          <div className="space-y-3">
            {connections.map(conn => {
              const isConn = conn.status === 'Connected';
              return (
                <div
                  key={conn.id}
                  className={`p-4 rounded-xl border flex flex-wrap items-center justify-between gap-3 transition ${
                    isConn
                      ? 'bg-slate-950 border-emerald-500/40 shadow-sm'
                      : 'bg-slate-950/60 border-slate-800/80 hover:border-slate-800'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex items-center space-x-2.5">
                      <span className={`w-2.5 h-2.5 rounded-full ${isConn ? 'bg-emerald-400 animate-pulse' : 'bg-slate-600'}`} />
                      
                      {conn.deviceFamily && (
                        <span className={`text-[10px] px-2 py-0.5 rounded-md font-bold uppercase tracking-wider ${
                          conn.deviceFamily === 'WiCAN'
                            ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                            : 'bg-indigo-500/15 text-indigo-300 border border-indigo-500/30'
                        }`}>
                          {conn.deviceFamily}
                        </span>
                      )}

                      <span className="font-bold text-sm text-white">{conn.name}</span>
                      <span className="text-[10px] bg-blue-600/15 text-blue-300 border border-blue-500/30 px-2 py-0.5 rounded-md font-mono">
                        {conn.type}
                      </span>

                      {conn.canFdEnabled && (
                        <span className="text-[10px] bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 px-2 py-0.5 rounded-md font-mono font-bold">
                          CAN FD ({formatBitrate(conn.dataBitrate || 2000000)})
                        </span>
                      )}

                      <span className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${
                        isConn ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30' : 'bg-slate-800 text-slate-400'
                      }`}>
                        {conn.status}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-400 font-mono">
                      <span>Port: <strong className="text-slate-300">{conn.port}</strong></span>
                      <span>•</span>
                      <span>
                        Nominal: <strong className="text-slate-300">{formatBitrate(conn.baudRate)}</strong>
                        {conn.canFdEnabled && (
                          <> / Data: <strong className="text-cyan-300">{formatBitrate(conn.dataBitrate || 2000000)}</strong></>
                        )}
                      </span>
                      {conn.macAddress && (
                        <>
                          <span>•</span>
                          <span>MAC: <strong className="text-slate-300">{conn.macAddress}</strong></span>
                        </>
                      )}
                      {conn.firmwareVersion && (
                        <>
                          <span>•</span>
                          <span>FW: <strong className="text-slate-300">{conn.firmwareVersion}</strong></span>
                        </>
                      )}
                      {conn.batteryVoltage && (
                        <>
                          <span>•</span>
                          <span className="text-emerald-400 font-bold">{conn.batteryVoltage.toFixed(1)}V</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <label className="flex items-center space-x-1.5 text-[11px] bg-slate-900 border border-slate-800 px-2.5 py-1.5 rounded-xl cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={Boolean(conn.canFdEnabled)}
                        onChange={e => handleUpdateConnFd(conn.id, e.target.checked, conn.dataBitrate || 2000000)}
                        className="rounded border-slate-700 bg-slate-950 text-cyan-500 focus:ring-0"
                      />
                      <span className={conn.canFdEnabled ? 'text-cyan-300 font-semibold font-mono' : 'text-slate-400 font-mono'}>
                        CAN FD
                      </span>
                    </label>

                    {conn.canFdEnabled && (
                      <select
                        aria-label={`Data Bitrate for ${conn.name}`}
                        value={conn.dataBitrate || 2000000}
                        onChange={e => handleUpdateConnFd(conn.id, true, Number(e.target.value))}
                        className="bg-slate-900 border border-cyan-500/30 text-cyan-300 rounded-xl px-2 py-1.5 text-[11px] font-mono focus:outline-none"
                      >
                        {CAN_FD_DATA_BITRATES.map(opt => (
                          <option key={opt.value} value={opt.value}>{formatBitrate(opt.value)}</option>
                        ))}
                      </select>
                    )}

                    <button
                      onClick={() => {
                        if (isConn) {
                          onDisconnectDevice(conn.id);
                        } else {
                          onConnectDevice(conn);
                        }
                      }}
                      className={`px-4 py-2 rounded-xl text-xs font-semibold transition cursor-pointer ${
                        isConn
                          ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30 hover:bg-rose-500/25'
                          : 'bg-blue-600 hover:bg-blue-500 text-white shadow-sm'
                      }`}
                    >
                      {isConn ? 'Disconnect' : 'Connect'}
                    </button>

                    {connections.length > 1 && (
                      <button
                        onClick={() => setConnections(prev => prev.filter(c => c.id !== conn.id))}
                        className="p-2 rounded-xl text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 transition"
                        title="Remove Interface"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
