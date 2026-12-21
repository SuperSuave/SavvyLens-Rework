import React, { useState } from 'react';
import {
  Network, ArrowRight, ArrowRightLeft, Plus, Trash2, RotateCcw, Zap, Pause, Play
} from 'lucide-react';
import {
  Alert, Button, Card, Chip, Input, Label, ListBox, Select, Switch, TextField
} from '@heroui/react';
import { BridgeRule } from '../types';
import { getBusBadgeClass, GlobalBusDescriptor } from '../utils/busManager';
import { formatBitrate } from '../utils/canFd';

interface CanBridgeViewProps {
  globalBuses?: GlobalBusDescriptor[];
  bridgeRules?: BridgeRule[];
  setBridgeRules?: React.Dispatch<React.SetStateAction<BridgeRule[]>>;
  onInjectTestFrame?: (bus: number, idHex: string) => void;
}

const ACTION_OPTIONS: { id: 'Forward' | 'Drop'; label: string }[] = [
  { id: 'Forward', label: 'Forward' },
  { id: 'Drop', label: 'Drop (Firewall)' },
];

export const CanBridgeView: React.FC<CanBridgeViewProps> = ({
  globalBuses = [],
  bridgeRules: externalRules,
  setBridgeRules: setExternalRules,
  onInjectTestFrame,
}) => {
  const [localRules, setLocalRules] = useState<BridgeRule[]>([]);
  const bridgeRules = externalRules ?? localRules;
  const setBridgeRules = setExternalRules ?? setLocalRules;

  const firstBus = globalBuses[0]?.globalBus ?? 0;
  const secondBus = globalBuses[1]?.globalBus ?? (firstBus + 1);

  const [sourceBus, setSourceBus] = useState<number>(firstBus);
  const [destBus, setDestBus] = useState<number>(secondBus);
  const [idFilter, setIdFilter] = useState<string>('*');
  const [action, setAction] = useState<'Forward' | 'Drop'>('Forward');
  const [bidirectional, setBidirectional] = useState<boolean>(false);

  const [testBus, setTestBus] = useState<number>(firstBus);
  const [testId, setTestId] = useState<string>('0x123');

  const isSameBus = sourceBus === destBus;
  const totalForwarded = bridgeRules.reduce((sum, r) => sum + (r.forwardedCount || 0), 0);
  const activeRuleCount = bridgeRules.filter(r => r.enabled).length;

  const busOptions = globalBuses.length > 0
    ? globalBuses
    : [
        {
          globalBus: 0,
          connectionId: 'default',
          connectionName: 'Default',
          connectionType: 'GVRET_IP' as const,
          connectionStatus: 'Disconnected' as const,
          localBusIndex: 0,
          label: 'Classic CAN',
          enabled: true,
          listenOnly: false,
          baudRate: 500000,
          canFdEnabled: false,
        },
        {
          globalBus: 1,
          connectionId: 'default',
          connectionName: 'Default',
          connectionType: 'GVRET_IP' as const,
          connectionStatus: 'Disconnected' as const,
          localBusIndex: 1,
          label: 'CAN FD',
          enabled: true,
          listenOnly: false,
          baudRate: 500000,
          canFdEnabled: true,
          dataBitrate: 2000000,
        },
      ];

  const getBusMeta = (busNum: number) => busOptions.find(b => b.globalBus === busNum);

  const handleAddRule = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSameBus) return;
    const newRule: BridgeRule = {
      id: 'rule-' + Date.now(),
      sourceBus,
      destBus,
      idFilter: idFilter.trim() || '*',
      action,
      bidirectional,
      enabled: true,
      forwardedCount: 0,
    };
    setBridgeRules(prev => [newRule, ...prev]);
    setIdFilter('*');
  };

  const handleToggleRule = (id: string) => {
    setBridgeRules(prev =>
      prev.map(r => (r.id === id ? { ...r, enabled: !r.enabled } : r))
    );
  };

  const handleDeleteRule = (id: string) => {
    setBridgeRules(prev => prev.filter(r => r.id !== id));
  };

  const handleResetCounts = () => {
    setBridgeRules(prev => prev.map(r => ({ ...r, forwardedCount: 0 })));
  };

  return (
    <div className="flex flex-1 flex-col overflow-y-auto bg-background p-6 text-foreground">
      <div className="mx-auto w-full max-w-6xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-separator pb-4">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-foreground">
              <Network className="size-5 text-accent" />
              <span>CAN Bridge & Multi-Bus Gateway Router</span>
            </h2>
            <p className="mt-0.5 text-xs text-muted">
              Route, filter, and bridge CAN frames between Classic CAN, CAN FD, and multi-adapter buses
            </p>
          </div>

          <div className="flex items-center gap-2 font-mono text-xs">
            <Chip size="sm" variant="soft" color={activeRuleCount > 0 ? 'success' : 'default'}>
              <Chip.Label>{activeRuleCount} active rule{activeRuleCount === 1 ? '' : 's'}</Chip.Label>
            </Chip>
            <Chip size="sm" variant="soft" color="accent">
              <Chip.Label>Forwarded: {totalForwarded}</Chip.Label>
            </Chip>
            <Button size="sm" variant="secondary" onPress={handleResetCounts}>
              <RotateCcw className="size-3.5" />
              Reset Counts
            </Button>
          </div>
        </div>

        {/* Rule Creation Form */}
        <Card className="space-y-4 p-5">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-foreground">Create Routing Rule</h3>
            <span className="font-mono text-[11px] text-muted">
              Filter supports *, single ID (0x123), list (0x123, 0x201), or range (0x100-0x2FF)
            </span>
          </div>

          <form onSubmit={handleAddRule} className="space-y-3">
            <div className="grid grid-cols-1 items-end gap-3 md:grid-cols-12">
              <div className="md:col-span-3">
                <Select
                  aria-label="Source Bus"
                  className="w-full"
                  value={String(sourceBus)}
                  onChange={(key) => {
                    if (key !== null) setSourceBus(Number(key));
                  }}
                >
                  <Label>Source Bus</Label>
                  <Select.Trigger className="font-mono text-xs">
                    <Select.Value />
                    <Select.Indicator />
                  </Select.Trigger>
                  <Select.Popover>
                    <ListBox>
                      {busOptions.map(b => {
                        const mode = b.canFdEnabled
                          ? `FD ${formatBitrate(b.dataBitrate || 2000000)}`
                          : `Classic ${formatBitrate(b.baudRate)}`;
                        const label = `can${b.globalBus} — ${mode}`;
                        return (
                          <ListBox.Item key={b.globalBus} id={String(b.globalBus)} textValue={label}>
                            {label}
                            <ListBox.ItemIndicator />
                          </ListBox.Item>
                        );
                      })}
                    </ListBox>
                  </Select.Popover>
                </Select>
              </div>

              <div className="md:col-span-3">
                <Select
                  aria-label="Destination Bus"
                  className="w-full"
                  value={String(destBus)}
                  onChange={(key) => {
                    if (key !== null) setDestBus(Number(key));
                  }}
                >
                  <Label>Destination Bus</Label>
                  <Select.Trigger className="font-mono text-xs">
                    <Select.Value />
                    <Select.Indicator />
                  </Select.Trigger>
                  <Select.Popover>
                    <ListBox>
                      {busOptions.map(b => {
                        const mode = b.canFdEnabled
                          ? `FD ${formatBitrate(b.dataBitrate || 2000000)}`
                          : `Classic ${formatBitrate(b.baudRate)}`;
                        const label = `can${b.globalBus} — ${mode}`;
                        return (
                          <ListBox.Item key={b.globalBus} id={String(b.globalBus)} textValue={label}>
                            {label}
                            <ListBox.ItemIndicator />
                          </ListBox.Item>
                        );
                      })}
                    </ListBox>
                  </Select.Popover>
                </Select>
              </div>

              <div className="md:col-span-2">
                <TextField fullWidth value={idFilter} onChange={setIdFilter}>
                  <Label>ID Filter</Label>
                  <Input placeholder="* or 0x123" className="font-mono text-xs" />
                </TextField>
              </div>

              <div className="md:col-span-2">
                <Select
                  aria-label="Rule Action"
                  className="w-full"
                  value={action}
                  onChange={(key) => {
                    if (key !== null) setAction(String(key) as 'Forward' | 'Drop');
                  }}
                >
                  <Label>Action</Label>
                  <Select.Trigger className="text-xs">
                    <Select.Value />
                    <Select.Indicator />
                  </Select.Trigger>
                  <Select.Popover>
                    <ListBox>
                      {ACTION_OPTIONS.map(opt => (
                        <ListBox.Item key={opt.id} id={opt.id} textValue={opt.label}>
                          {opt.label}
                          <ListBox.ItemIndicator />
                        </ListBox.Item>
                      ))}
                    </ListBox>
                  </Select.Popover>
                </Select>
              </div>

              <div className="md:col-span-2">
                <Button type="submit" fullWidth size="sm" variant="primary" isDisabled={isSameBus}>
                  <Plus className="size-4" />
                  Add Rule
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <Switch size="sm" isSelected={bidirectional} onChange={setBidirectional}>
                <Switch.Content>
                  <Switch.Control>
                    <Switch.Thumb />
                  </Switch.Control>
                  <Label className="text-xs">Bidirectional routing (forward in both directions)</Label>
                </Switch.Content>
              </Switch>
            </div>

            {isSameBus && (
              <Alert status="warning">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Description>
                    Source and destination buses must be different to prevent routing loops.
                  </Alert.Description>
                </Alert.Content>
              </Alert>
            )}
          </form>
        </Card>

        {/* Active Routing Table */}
        <Card className="flex flex-col p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-foreground">Active Bridge Routing Table</h3>
            <span className="font-mono text-xs text-muted">{bridgeRules.length} configured</span>
          </div>

          <div className="overflow-auto">
            <table className="w-full text-left font-mono text-xs">
              <thead className="border-b border-border bg-background text-muted">
                <tr>
                  <th className="px-3 py-2.5">Source Bus</th>
                  <th className="px-3 py-2.5 text-center">Direction</th>
                  <th className="px-3 py-2.5">Destination Bus</th>
                  <th className="px-3 py-2.5">ID Filter</th>
                  <th className="px-3 py-2.5">Action</th>
                  <th className="px-3 py-2.5 text-right">Forwarded</th>
                  <th className="px-3 py-2.5 text-right">Status</th>
                  <th className="px-3 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-separator">
                {bridgeRules.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-3 py-10 text-center font-sans text-muted">
                      No routing rules configured. Add a rule above to forward or filter traffic between buses.
                    </td>
                  </tr>
                ) : (
                  bridgeRules.map(rule => {
                    const srcMeta = getBusMeta(rule.sourceBus);
                    const dstMeta = getBusMeta(rule.destBus);
                    return (
                      <tr key={rule.id} className="hover:bg-background/40">
                        <td className="px-3 py-2.5">
                          <span className={`inline-flex rounded border px-1.5 py-0.5 text-[11px] font-bold ${getBusBadgeClass(rule.sourceBus, srcMeta?.canFdEnabled)}`}>
                            can{rule.sourceBus}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-center text-muted">
                          {rule.bidirectional ? (
                            <ArrowRightLeft className="inline size-4 text-accent" />
                          ) : (
                            <ArrowRight className="inline size-4" />
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          <span className={`inline-flex rounded border px-1.5 py-0.5 text-[11px] font-bold ${getBusBadgeClass(rule.destBus, dstMeta?.canFdEnabled)}`}>
                            can{rule.destBus}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-foreground">{rule.idFilter}</td>
                        <td className="px-3 py-2.5 font-sans">
                          <Chip size="sm" variant="soft" color={rule.action === 'Forward' ? 'accent' : 'danger'}>
                            <Chip.Label>{rule.action}</Chip.Label>
                          </Chip>
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-foreground">
                          {rule.forwardedCount || 0}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <Chip size="sm" variant="soft" color={rule.enabled ? 'success' : 'default'}>
                            <Chip.Label>{rule.enabled ? 'Active' : 'Paused'}</Chip.Label>
                          </Chip>
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <div className="inline-flex items-center gap-1">
                            <Button
                              size="sm"
                              variant="secondary"
                              onPress={() => handleToggleRule(rule.id)}
                              className="h-7 min-h-0 px-2 text-[11px]"
                            >
                              {rule.enabled ? <Pause className="size-3" /> : <Play className="size-3" />}
                              {rule.enabled ? 'Pause' : 'Enable'}
                            </Button>
                            <Button
                              isIconOnly
                              size="sm"
                              variant="ghost"
                              aria-label={`Delete rule ${rule.id}`}
                              onPress={() => handleDeleteRule(rule.id)}
                              className="size-7 min-h-0 min-w-0"
                            >
                              <Trash2 className="size-3.5" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </Card>

        {/* Test Bridge Injector */}
        {onInjectTestFrame && (
          <Card className="p-5">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="space-y-1">
                <h3 className="flex items-center gap-2 text-sm font-bold text-foreground">
                  <Zap className="size-4 text-accent" />
                  <span>Test Bridge Rule</span>
                </h3>
                <p className="text-xs text-muted">
                  Inject a simulated RX frame on a source bus to verify matching bridge rules forward to the destination bus in Live Sniffer.
                </p>
              </div>

              <div className="flex flex-wrap items-end gap-2.5">
                <Select
                  aria-label="Test Source Bus"
                  className="w-40"
                  value={String(testBus)}
                  onChange={(key) => {
                    if (key !== null) setTestBus(Number(key));
                  }}
                >
                  <Label>Inject Bus</Label>
                  <Select.Trigger className="h-8 min-h-8 font-mono text-xs">
                    <Select.Value />
                    <Select.Indicator className="size-3.5" />
                  </Select.Trigger>
                  <Select.Popover>
                    <ListBox>
                      {busOptions.map(b => (
                        <ListBox.Item key={b.globalBus} id={String(b.globalBus)} textValue={`can${b.globalBus}`}>
                          can{b.globalBus}
                          <ListBox.ItemIndicator />
                        </ListBox.Item>
                      ))}
                    </ListBox>
                  </Select.Popover>
                </Select>

                <TextField value={testId} onChange={setTestId} className="w-32">
                  <Label>Test CAN ID</Label>
                  <Input placeholder="0x123" className="h-8 font-mono text-xs" />
                </TextField>

                <Button
                  size="sm"
                  variant="primary"
                  onPress={() => onInjectTestFrame(testBus, testId)}
                >
                  <Zap className="size-3.5" />
                  Inject on can{testBus}
                </Button>
              </div>
            </div>
          </Card>
        )}
      </div>
    </div>
  );
};
