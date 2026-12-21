import React, { useState } from 'react';
import {
  Layers, Database, LineChart, Send, Code, Shield, Zap,
  GitBranch, GitCompare, Bookmark, Network, ChevronLeft, ChevronRight, Activity, Wifi, Film, Smartphone
} from 'lucide-react';
import { Button } from '@heroui/react';
import { SavvyLensLogo } from './SavvyLensLogo';

interface NavigationRailProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  defaultCollapsed?: boolean;
}

export const NavigationRail: React.FC<NavigationRailProps> = ({
  activeTab,
  setActiveTab,
  defaultCollapsed = false
}) => {
  const [isCollapsed, setIsCollapsed] = useState(defaultCollapsed);

  const groups = [
    {
      label: 'Capture & Review',
      tabs: [
        { id: 'sniffer', label: 'Live Sniffer', icon: Layers, description: 'Live frame grid & baseline' },
        { id: 'bookmarks', label: 'Bookmarks & Events', icon: Bookmark, description: 'Timeline event correlation' },
        { id: 'playback', label: 'Log Baseline & Replay', icon: Film, description: 'Offline baseline & replay' },
      ],
    },
    {
      label: 'Analyze & Compare',
      tabs: [
        { id: 'bisector', label: 'State Bisector', icon: GitBranch, description: 'Binary search state isolation' },
        { id: 'comparator', label: 'File Comparator', icon: GitCompare, description: 'Trace log diff engine' },
        { id: 'graphing', label: 'Graphing & Signals', icon: LineChart, description: 'Real-time time-series plots' },
      ],
    },
    {
      label: 'Send & Automate',
      tabs: [
        { id: 'sender', label: 'Frame Sender', icon: Send, description: 'Cyclic & manual TX frames' },
        { id: 'fuzzing', label: 'Fuzzing & Sweeper', icon: Zap, description: 'Fuzzing & 64–512 bit matrix' },
        { id: 'scripting', label: 'Scripting Engine', icon: Code, description: 'JavaScript automation & fuzzing' },
      ],
    },
    {
      label: 'Decode',
      tabs: [
        { id: 'dbc', label: 'DBC Manager', icon: Database, description: 'Signal decoders & database' },
        { id: 'uds', label: 'UDS Scanner', icon: Shield, description: 'ECU diagnostics & discovery' },
        { id: 'isotp', label: 'ISO-TP Decoder', icon: Layers, description: 'Multi-frame packet reassembly' },
      ],
    },
    {
      label: 'Connect',
      tabs: [
        { id: 'connections', label: 'Device Detector & Hardware', icon: Wifi, description: 'WiCAN & CAN-Do auto-discovery' },
        { id: 'bridge', label: 'CAN Bridge / Router', icon: Network, description: 'Gateway firewall & routing rules' },
      ],
    },
  ];

  return (
    <nav
      id="sidebar-navigation"
      aria-label="Sidebar Navigation"
      className={`flex shrink-0 flex-col overflow-x-hidden overflow-y-auto border-r border-border bg-surface select-none transition-all duration-200 ${
        isCollapsed ? 'w-16 p-2' : 'w-64 p-3'
      }`}
    >
      {/* Top Header & Collapse Toggle */}
      <div className={`mb-2 flex items-center border-b border-separator pb-2 ${isCollapsed ? 'flex-col gap-2' : 'justify-between px-1'}`}>
        {!isCollapsed ? (
          <div className="flex items-center gap-2">
            <SavvyLensLogo size={22} />
            <span className="text-xs font-semibold tracking-wide text-muted">
              Modules
            </span>
          </div>
        ) : (
          <div className="flex justify-center py-1">
            <SavvyLensLogo size={24} />
          </div>
        )}
        <span title={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'} className="inline-flex">
          <Button
            id="collapse-sidebar-toggle-btn"
            isIconOnly
            size="sm"
            variant="ghost"
            aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            onPress={() => setIsCollapsed(!isCollapsed)}
          >
            {isCollapsed ? <ChevronRight className="size-4" /> : <ChevronLeft className="size-4" />}
          </Button>
        </span>
      </div>

      {/* Nav items list */}
      <div className="space-y-3">
        {groups.map((group, groupIdx) => (
          <div
            key={group.label}
            className={
              groupIdx === 0
                ? ''
                : isCollapsed
                  ? 'border-t border-separator pt-2'
                  : 'pt-1'
            }
          >
            {!isCollapsed && (
              <div className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted/80">
                {group.label}
              </div>
            )}
            <div className="space-y-1">
              {group.tabs.map((tab) => {
                const Icon = tab.icon;
                const isActive = activeTab === tab.id;

                return (
                  <span
                    key={tab.id}
                    title={isCollapsed ? `${tab.label} — ${tab.description}` : undefined}
                    className={isCollapsed ? 'block' : 'block w-full'}
                  >
                    <Button
                      id={`nav-tab-${tab.id}-btn`}
                      fullWidth={!isCollapsed}
                      isIconOnly={isCollapsed}
                      variant="ghost"
                      aria-label={isCollapsed ? tab.label : undefined}
                      aria-current={isActive ? 'page' : undefined}
                      onPress={() => setActiveTab(tab.id)}
                      className={`${
                        isCollapsed
                          ? 'justify-center'
                          : 'h-auto w-full justify-start gap-3 px-3 py-2 text-left'
                      } ${isActive ? 'bg-accent-soft text-accent hover:bg-accent-soft-hover' : ''}`}
                    >
                      {isCollapsed ? (
                        <Icon className="size-4" />
                      ) : (
                        <>
                          <span
                            className={`flex size-7 shrink-0 items-center justify-center rounded-md ${
                              isActive ? 'bg-accent text-accent-foreground' : 'bg-default text-muted'
                            }`}
                          >
                            <Icon className="size-4" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className={`block truncate text-xs font-semibold ${isActive ? 'text-accent' : 'text-foreground'}`}>
                              {tab.label}
                            </span>
                            <span className="mt-0.5 block truncate text-[10px] leading-tight text-muted">
                              {tab.description}
                            </span>
                          </span>
                        </>
                      )}
                    </Button>
                  </span>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {/* Footer Status Widget */}
      <div className="mt-auto border-t border-separator pt-3">
        {isCollapsed ? (
          <div
            title="CAN Bus: Active (Load: 24.5%, Errors: 0)"
            className="flex cursor-pointer items-center justify-center rounded-lg border border-border bg-background p-2 text-success transition hover:bg-surface-secondary"
          >
            <Activity className="size-4" />
          </div>
        ) : (
          <div className="rounded-lg border border-border bg-background p-3 text-xs">
            <div className="mb-1 flex items-center gap-1.5 font-medium text-foreground">
              <Activity className="size-3.5 text-accent" />
              <span>CAN Bus Status</span>
            </div>
            <div className="mb-0.5 flex justify-between text-[11px] text-muted">
              <span>Bus Load:</span>
              <span className="font-mono text-success">24.5%</span>
            </div>
            <div className="flex justify-between text-[11px] text-muted">
              <span>Error Frames:</span>
              <span className="font-mono text-success">0</span>
            </div>
          </div>
        )}
      </div>
    </nav>
  );
};
