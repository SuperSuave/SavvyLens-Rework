import React from 'react';
import { Activity, ChevronDown, Download, Upload, Play, Pause, Cpu, Smartphone, Trash2 } from 'lucide-react';
import { Button, Chip, Dropdown, Label, ListBox, Select } from '@heroui/react';
import { ConnectionConfig } from '../types';
import { SavvyLensLogo } from './SavvyLensLogo';
import { formatBitrate } from '../utils/canFd';
import { buildGlobalBusMap, getBusBadgeClass, GlobalBusDescriptor } from '../utils/busManager';

interface HeaderProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  connections: ConnectionConfig[];
  globalBuses?: GlobalBusDescriptor[];
  isCapturing: boolean;
  setIsCapturing: React.Dispatch<React.SetStateAction<boolean>>;
  onOpenConnections: () => void;
  onExportLogs: () => void;
  onExportFilteredLogs?: () => void;
  filteredFrameCount?: number;
  onImportLogs: () => void;
  onClearFrames?: () => void;
  frameCount: number;
  bufferLimit?: number;
  onBufferLimitChange?: (limit: number) => void;
  messageRate?: number;
}

const BUFFER_LIMITS = [
  { id: '10000', label: '10k' },
  { id: '25000', label: '25k' },
  { id: '50000', label: '50k (Std)' },
  { id: '100000', label: '100k' },
  { id: '250000', label: '250k' },
  { id: '0', label: 'Unlimited' },
];

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  setActiveTab,
  connections,
  globalBuses,
  isCapturing,
  setIsCapturing,
  onOpenConnections,
  onExportLogs,
  onExportFilteredLogs,
  filteredFrameCount,
  onImportLogs,
  onClearFrames,
  frameCount,
  bufferLimit = 50000,
  onBufferLimitChange,
  messageRate = 0
}) => {
  const connectedConns = connections.filter(c => c.status === 'Connected');
  const activeConn = connectedConns[0] || connections[0];
  const isConnected = connectedConns.length > 0;
  const buses = globalBuses ?? buildGlobalBusMap(connections);
  const visibleBuses = buses.slice(0, 3);
  const extraBusCount = Math.max(0, buses.length - visibleBuses.length);
  const primaryLabel = connectedConns.length > 1
    ? `${connectedConns.length} Interfaces`
    : (activeConn?.name || 'No Connection');
  const filteredCount = filteredFrameCount ?? frameCount;

  return (
    <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface px-3.5 py-2 text-foreground select-none">
      <div className="flex shrink-0 items-center gap-2.5">
        <SavvyLensLogo size={32} />
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-base font-bold tracking-tight">SavvyLens</h1>
            <Chip size="sm" variant="soft">
              <Chip.Label>v2.5 Pro</Chip.Label>
            </Chip>
          </div>
          <p className="hidden text-[11px] text-muted 2xl:block">Automotive CAN Bus Reverse Engineering Studio</p>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2 rounded-lg border border-border bg-background px-2.5 py-1 text-xs">
        <div className="flex items-center gap-2">
          <span className={`size-2.5 shrink-0 rounded-full ${isConnected ? 'bg-success' : 'bg-warning'}`} />
          <span className="font-medium whitespace-nowrap">{primaryLabel}</span>
          <div className="hidden items-center gap-1 xl:flex">
            {visibleBuses.map(bus => {
              const badgeCls = getBusBadgeClass(bus.globalBus, bus.canFdEnabled);
              const speedLabel = bus.canFdEnabled
                ? `FD ${formatBitrate(bus.dataBitrate || 2000000)}`
                : 'Classic';
              const online = bus.connectionStatus === 'Connected' && bus.enabled;
              return (
                <span
                  key={bus.globalBus}
                  title={`can${bus.globalBus} (${bus.connectionName}) · ${bus.label} · ${bus.canFdEnabled ? `CAN FD ${formatBitrate(bus.baudRate)}/${formatBitrate(bus.dataBitrate || 2000000)}` : `Classic CAN ${formatBitrate(bus.baudRate)}`}${!bus.enabled ? ' [Disabled]' : online ? ' [Online]' : ' [Standby]'}`}
                  className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold whitespace-nowrap ${badgeCls} ${!bus.enabled ? 'opacity-45' : ''}`}
                >
                  <span>can{bus.globalBus}</span>
                  <span className="font-normal opacity-90">{speedLabel}</span>
                </span>
              );
            })}
            {extraBusCount > 0 && (
              <span className="font-mono text-[10px] text-muted">+{extraBusCount}</span>
            )}
          </div>
        </div>
        <span className="h-4 w-px bg-border" />
        <Button
          size="sm"
          variant="ghost"
          onPress={onOpenConnections}
          className="h-6 gap-1 px-1.5 text-xs font-medium text-accent whitespace-nowrap"
        >
          <Cpu className="size-3.5" />
          Buses ({buses.length})
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {/* Performance & Frame Buffer Indicator */}
        <div className="flex h-8 min-w-28 items-center gap-2 rounded-lg border border-border bg-background px-2.5 font-mono text-xs">
          <Activity className="size-3.5 shrink-0 text-accent" />
          <span>
            <strong className="font-semibold text-foreground">{frameCount.toLocaleString()}</strong>
            {bufferLimit > 0 && (
              <span className="text-[10px] text-muted"> / {bufferLimit >= 1000 ? `${bufferLimit / 1000}k` : bufferLimit}</span>
            )}
          </span>
          {messageRate > 0 && (
            <Chip size="sm" variant="soft" color="success">
              <Chip.Label>{messageRate} msg/s</Chip.Label>
            </Chip>
          )}
        </div>

        {/* Ring Buffer Capacity Selector for High-Speed captures */}
        {onBufferLimitChange && (
          <span title="Ring buffer frame limit to optimize RAM consumption" className="inline-flex">
            <Select
              aria-label="Ring buffer frame limit"
              className="w-28"
              value={String(bufferLimit)}
              onChange={(key) => {
                if (key !== null) onBufferLimitChange(Number(key));
              }}
            >
              <Select.Trigger className="h-8 min-h-8 rounded-lg px-2.5 font-mono text-xs">
                <Select.Value />
                <Select.Indicator className="size-3.5" />
              </Select.Trigger>
              <Select.Popover>
                <ListBox>
                  {BUFFER_LIMITS.map(opt => (
                    <ListBox.Item key={opt.id} id={opt.id} textValue={opt.label}>
                      {opt.label}
                      <ListBox.ItemIndicator />
                    </ListBox.Item>
                  ))}
                </ListBox>
              </Select.Popover>
            </Select>
          </span>
        )}

        <span
          title={isCapturing ? "Pause live CAN capture (enables bottom playback bar)" : "Resume live CAN capture (disables bottom playback bar)"}
          className="inline-flex"
        >
          <Button
            size="sm"
            variant={isCapturing ? 'secondary' : 'primary'}
            onPress={() => setIsCapturing(!isCapturing)}
          >
            {isCapturing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
            {isCapturing ? 'Pause Capture' : 'Resume Capture'}
          </Button>
        </span>

        <span title="Export captured CAN frames to SavvyCAN CSV" className="inline-flex">
        <Dropdown>
          <Button
            id="header-export-button"
            size="sm"
            variant="secondary"
          >
            <Download className="size-3.5" />
            Export
            <ChevronDown className="size-3.5 opacity-70" />
          </Button>
          <Dropdown.Popover>
            <Dropdown.Menu
              disabledKeys={filteredCount === 0 ? ['filtered'] : []}
              onAction={(key) => {
                if (key === 'all') onExportLogs();
                else if (key === 'filtered') onExportFilteredLogs?.();
              }}
            >
              <Dropdown.Item id="all" textValue={`Export All (${frameCount.toLocaleString()})`}>
                <Label>Export All ({frameCount.toLocaleString()})</Label>
              </Dropdown.Item>
              {onExportFilteredLogs && (
                <Dropdown.Item id="filtered" textValue={`Export Filtered (${filteredCount.toLocaleString()})`}>
                  <Label>Export Filtered ({filteredCount.toLocaleString()})</Label>
                </Dropdown.Item>
              )}
            </Dropdown.Menu>
          </Dropdown.Popover>
        </Dropdown>
        </span>

        <span
          title="Import CAN Trace Logs (.csv, .trc, .log, .asc) or DBC Database"
          className="inline-flex"
        >
          <Button
            id="header-import-button"
            size="sm"
            variant="primary"
            onPress={onImportLogs}
          >
            <Upload className="size-3.5" />
            Import
          </Button>
        </span>

        {onClearFrames && (
          <span title="Clear sniffer frame buffer" className="inline-flex">
            <Button
              id="header-clear-button"
              size="sm"
              variant="secondary"
              onPress={onClearFrames}
            >
              <Trash2 className="size-3.5 text-danger" />
              <span className="hidden sm:inline">Clear</span>
            </Button>
          </span>
        )}

        {activeTab === 'mobile-companion' ? (
          <span title="Exit Mobile View / Return to Desktop" className="inline-flex">
            <Button
              size="sm"
              variant="danger"
              onPress={() => setActiveTab('sniffer')}
            >
              <Smartphone className="size-3.5" />
              Exit Mobile View
            </Button>
          </span>
        ) : (
          <span title="Switch to Mobile Companion View (Touch Optimized)" className="inline-flex md:hidden">
            <Button
              size="sm"
              variant="secondary"
              onPress={() => setActiveTab('mobile-companion')}
            >
              <Smartphone className="size-3.5" />
              Mobile Mode
            </Button>
          </span>
        )}
      </div>
    </header>
  );
};
