import React, { useEffect, useState } from 'react';
import { Activity, ChevronDown, Copy, Download, Minus, PanelLeftClose, PanelLeftOpen, Pause, Play, Smartphone, Square, Trash2, Upload, X } from 'lucide-react';
import { Button, Chip, Dropdown, Label, ListBox, Select } from '@heroui/react';
import { SavvyLensLogo } from './SavvyLensLogo';

interface HeaderProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  isCapturing: boolean;
  setIsCapturing: React.Dispatch<React.SetStateAction<boolean>>;
  onExportLogs: () => void;
  onExportFilteredLogs?: () => void;
  filteredFrameCount?: number;
  onImportLogs: () => void;
  onClearFrames?: () => void;
  frameCount: number;
  bufferLimit?: number;
  onBufferLimitChange?: (limit: number) => void;
  messageRate?: number;
  isSidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
}

interface ElectronWindowAPI {
  windowMinimize?: () => void;
  windowToggleMaximize?: () => Promise<boolean>;
  windowClose?: () => void;
  windowIsMaximized?: () => Promise<boolean>;
  onWindowMaximizedChange?: (callback: (maximized: boolean) => void) => () => void;
}

const getElectronWindowApi = (): ElectronWindowAPI | undefined => {
  if (typeof window === 'undefined') return undefined;
  return (window as any).electronAPI as ElectronWindowAPI | undefined;
};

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
  isCapturing,
  setIsCapturing,
  onExportLogs,
  onExportFilteredLogs,
  filteredFrameCount,
  onImportLogs,
  onClearFrames,
  frameCount,
  bufferLimit = 50000,
  onBufferLimitChange,
  messageRate = 0,
  isSidebarCollapsed = false,
  onToggleSidebar
}) => {
  const filteredCount = filteredFrameCount ?? frameCount;
  const electronApi = getElectronWindowApi();
  const hasWindowControls = Boolean(
    electronApi?.windowMinimize && electronApi?.windowToggleMaximize && electronApi?.windowClose
  );
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    if (!hasWindowControls || !electronApi) return;
    let isMounted = true;
    electronApi.windowIsMaximized?.()
      .then((value) => {
        if (isMounted) setIsMaximized(Boolean(value));
      })
      .catch(() => {});
    const unsubscribe = electronApi.onWindowMaximizedChange?.((value) => setIsMaximized(value));
    return () => {
      isMounted = false;
      unsubscribe?.();
    };
  }, [hasWindowControls]);

  return (
    <header
      className={`relative flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface px-3.5 py-2 text-foreground select-none ${
        hasWindowControls ? 'app-drag' : ''
      }`}
      style={hasWindowControls ? { paddingRight: 140 } : undefined}
    >
      <div className="flex shrink-0 items-center gap-2.5">
        {onToggleSidebar && (
          <span title={isSidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'} className="app-no-drag inline-flex">
            <Button
              id="collapse-sidebar-toggle-btn"
              isIconOnly
              size="sm"
              variant="ghost"
              aria-label={isSidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              onPress={onToggleSidebar}
            >
              {isSidebarCollapsed ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
            </Button>
          </span>
        )}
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

      <div className="app-no-drag flex flex-wrap items-center gap-2">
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

      {hasWindowControls && (
        <div className="app-no-drag absolute inset-y-0 right-0 flex items-stretch">
          <button
            type="button"
            title="Minimize"
            aria-label="Minimize window"
            onClick={() => electronApi?.windowMinimize?.()}
            className="flex w-11 cursor-pointer items-center justify-center text-muted transition-colors hover:bg-surface-secondary hover:text-foreground"
          >
            <Minus className="size-4" />
          </button>
          <button
            type="button"
            title={isMaximized ? 'Restore' : 'Maximize'}
            aria-label={isMaximized ? 'Restore window' : 'Maximize window'}
            onClick={() => {
              electronApi?.windowToggleMaximize?.()
                .then((value) => setIsMaximized(Boolean(value)))
                .catch(() => {});
            }}
            className="flex w-11 cursor-pointer items-center justify-center text-muted transition-colors hover:bg-surface-secondary hover:text-foreground"
          >
            {isMaximized ? <Copy className="size-3.5" /> : <Square className="size-3.5" />}
          </button>
          <button
            type="button"
            title="Close"
            aria-label="Close window"
            onClick={() => electronApi?.windowClose?.()}
            className="flex w-11 cursor-pointer items-center justify-center text-muted transition-colors hover:bg-danger hover:text-white"
          >
            <X className="size-4" />
          </button>
        </div>
      )}
    </header>
  );
};
