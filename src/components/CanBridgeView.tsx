import React, { useState } from 'react';
import { Network, ArrowRightLeft, Plus } from 'lucide-react';
import { Button, Card, Chip } from '@heroui/react';

export const CanBridgeView: React.FC = () => {
  const [bridgeRules, setBridgeRules] = useState<any[]>([]);

  return (
    <div className="flex flex-1 flex-col overflow-y-auto bg-background p-6 text-foreground">
      <div className="mx-auto w-full max-w-6xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-separator pb-4">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-foreground">
              <Network className="size-5 text-accent" />
              <span>CAN Bridge & Gateway Firewall Router</span>
            </h2>
            <p className="mt-0.5 text-xs text-muted">Route, filter, and bridge CAN frames between virtual and hardware bus interfaces with zero-copy packet forwarding</p>
          </div>

          <Button size="sm" variant="primary">
            <Plus className="size-4" />
            Add Routing Rule
          </Button>
        </div>

        <Card className="flex flex-col p-5">
          <h3 className="mb-3 text-sm font-bold text-foreground">Active Bridge Routing Table</h3>

          <div className="overflow-auto">
            <table className="w-full text-left font-mono text-xs">
              <thead className="border-b border-border bg-background text-muted">
                <tr>
                  <th className="px-3 py-2.5">Source Bus</th>
                  <th className="px-3 py-2.5 text-center">Direction</th>
                  <th className="px-3 py-2.5">Destination Bus</th>
                  <th className="px-3 py-2.5">ID Filter / Range</th>
                  <th className="px-3 py-2.5">Action</th>
                  <th className="px-3 py-2.5 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-separator">
                {bridgeRules.map(rule => (
                  <tr key={rule.id} className="hover:bg-background/40">
                    <td className="px-3 py-2.5 font-bold text-accent">{rule.sourceBus}</td>
                    <td className="px-3 py-2.5 text-center text-muted">
                      <ArrowRightLeft className="inline size-4" />
                    </td>
                    <td className="px-3 py-2.5 font-bold text-success">{rule.destBus}</td>
                    <td className="px-3 py-2.5 text-foreground">{rule.filterId}</td>
                    <td className="px-3 py-2.5 font-sans text-foreground">{rule.action}</td>
                    <td className="px-3 py-2.5 text-right">
                      <Chip size="sm" variant="soft" color={rule.active ? 'success' : 'default'}>
                        <Chip.Label>{rule.active ? 'Active' : 'Disabled'}</Chip.Label>
                      </Chip>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </div>
  );
};
