import React, { useState } from 'react';
import { GitBranch, CheckCircle2, XCircle } from 'lucide-react';
import { Button, Card, Chip } from '@heroui/react';
import { BisectorStep } from '../types';

export const BisectorView: React.FC = () => {
  const [steps, setSteps] = useState<BisectorStep[]>([]);

  const handleTestState = (confirmed: boolean) => {
    if (steps.length === 0) {
      setSteps([
        { step: 1, hypothesis: 'Initial candidate space (0x000 - 0x7FF)', remainingCandidates: 2048, status: confirmed ? 'Confirmed' : 'Eliminated' },
        { step: 2, hypothesis: 'Narrowed candidate search space (0x000 - 0x3FF)', remainingCandidates: 1024, status: 'Pending' }
      ]);
      return;
    }
    setSteps(prev => [
      ...prev.map((s, idx) => idx === prev.length - 1 ? { ...s, status: confirmed ? 'Confirmed' : 'Eliminated' } as BisectorStep : s),
      { step: prev.length + 1, hypothesis: `Narrowed candidate search space`, remainingCandidates: Math.max(4, Math.floor(prev[prev.length - 1].remainingCandidates / 2)), status: 'Pending' }
    ]);
  };

  return (
    <div className="flex flex-1 flex-col overflow-y-auto bg-background p-6 text-foreground">
      <div className="mx-auto w-full max-w-6xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-separator pb-4">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-foreground">
              <GitBranch className="size-5 text-accent" />
              <span>CAN Bus Bisector & State Finder</span>
            </h2>
            <p className="mt-0.5 text-xs text-muted">Isolate specific frame IDs and byte triggers using systematic binary search bisection</p>
          </div>

          <div className="flex items-center gap-2">
            <Button size="sm" variant="primary" onPress={() => handleTestState(true)}>
              <CheckCircle2 className="size-4" />
              State Active (Yes)
            </Button>
            <Button size="sm" variant="secondary" onPress={() => handleTestState(false)}>
              <XCircle className="size-4" />
              State Inactive (No)
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <Card className="space-y-4 p-5">
            <h3 className="text-sm font-bold text-foreground">Bisection Progress</h3>
            <div className="space-y-3 rounded-lg border border-border bg-background p-4">
              <div className="flex justify-between text-xs">
                <span className="text-muted">Remaining Candidates</span>
                <span className="font-mono font-bold text-accent">{steps.length > 0 ? steps[steps.length - 1].remainingCandidates : 2048} IDs</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-default">
                <div className="h-full bg-accent transition-all duration-300" style={{ width: `${Math.max(5, 100 - (steps.length * 15))}%` }} />
              </div>
            </div>
            <p className="text-[11px] leading-relaxed text-muted">
              Bisection splits the current candidate pool in half. Trigger the vehicle state you are investigating, observe whether it occurs, and click Yes or No to narrow down the exact CAN ID.
            </p>
          </Card>

          <Card className="flex flex-col p-5 lg:col-span-2">
            <h3 className="mb-3 text-sm font-bold text-foreground">Bisector Step History</h3>
            <div className="space-y-2">
              {steps.map((step, idx) => (
                <div key={idx} className="flex items-center justify-between gap-3 rounded-lg border border-border bg-background p-3.5">
                  <div className="flex items-center gap-3">
                    <span className="flex size-6 items-center justify-center rounded-md border border-accent/30 bg-accent-soft font-mono text-xs font-bold text-accent">
                      {step.step}
                    </span>
                    <div>
                      <div className="text-xs font-semibold text-foreground">{step.hypothesis}</div>
                      <div className="mt-0.5 font-mono text-[11px] text-muted">Candidates remaining: {step.remainingCandidates}</div>
                    </div>
                  </div>
                  <Chip
                    size="sm"
                    variant="soft"
                    color={
                      step.status === 'Confirmed' ? 'success' :
                      step.status === 'Eliminated' ? 'danger' :
                      'warning'
                    }
                  >
                    <Chip.Label>{step.status}</Chip.Label>
                  </Chip>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
};
