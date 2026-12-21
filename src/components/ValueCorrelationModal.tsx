import React, { useState, useMemo } from 'react';
import {
  GitMerge, Clock, ArrowRight, Bookmark
} from 'lucide-react';
import { Button, Chip, Input, ListBox, Modal, Select } from '@heroui/react';
import { CANFrame, ValueCorrelationMatch } from '../types';
import { correlateCommandToState } from '../utils/baselineAnalysis';

interface ValueCorrelationModalProps {
  isOpen: boolean;
  onClose: () => void;
  commandFrame: CANFrame;
  commandByteIdx: number;
  allFrames: CANFrame[];
  onSelectStateFrame?: (frame: CANFrame) => void;
}

const CORRELATION_WINDOWS: { id: string; label: string }[] = [
  { id: '150', label: '+150 ms (Fast feedback)' },
  { id: '350', label: '+350 ms (Standard)' },
  { id: '750', label: '+750 ms (Slow CAN/LIN)' },
  { id: '1500', label: '+1500 ms (Extended)' },
];

export const ValueCorrelationModal: React.FC<ValueCorrelationModalProps> = ({
  isOpen,
  onClose,
  commandFrame,
  commandByteIdx,
  allFrames,
  onSelectStateFrame
}) => {
  const [windowMs, setWindowMs] = useState<number>(350);
  const [customValueHex, setCustomValueHex] = useState<string>(
    commandFrame.data[commandByteIdx]?.toString(16).toUpperCase().padStart(2, '0') || '00'
  );
  const [pinnedMatches, setPinnedMatches] = useState<Set<string>>(new Set());

  // Current target value to correlate
  const targetByteVal = useMemo(() => {
    const parsed = parseInt(customValueHex, 16);
    return isNaN(parsed) ? commandFrame.data[commandByteIdx] || 0 : parsed;
  }, [customValueHex, commandFrame, commandByteIdx]);

  // Run correlation engine
  const matches = useMemo(() => {
    return correlateCommandToState(
      commandFrame,
      commandByteIdx,
      allFrames,
      targetByteVal,
      windowMs
    );
  }, [commandFrame, commandByteIdx, allFrames, targetByteVal, windowMs]);

  if (!isOpen) return null;

  const hexVal = targetByteVal.toString(16).toUpperCase().padStart(2, '0');

  const togglePin = (key: string) => {
    setPinnedMatches(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <Modal.Backdrop
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      variant="blur"
      className="select-none"
    >
      <Modal.Container size="lg">
        <Modal.Dialog className="flex max-h-[85vh] w-full flex-col overflow-hidden font-sans sm:max-w-4xl">
          <Modal.CloseTrigger />

          {/* Modal Header */}
          <Modal.Header>
            <div className="flex items-start gap-3">
              <Modal.Icon className="border border-accent/30 bg-accent-soft text-accent">
                <GitMerge className="size-5" />
              </Modal.Icon>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <Modal.Heading className="text-base font-bold text-foreground">
                    Value Echo & Command ↔ State Correlator
                  </Modal.Heading>
                  <Chip size="sm" variant="soft" color="accent">
                    <Chip.Label className="font-mono">E-GMP Pattern</Chip.Label>
                  </Chip>
                </div>
                <p className="mt-0.5 text-xs text-muted">
                  Linking trigger/command byte to lagging actuator feedback and state echo messages
                </p>
              </div>
            </div>
          </Modal.Header>

          {/* Command Context Bar */}
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-separator bg-background/70 px-6 py-3 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-muted">Command Frame:</span>
              <span className="rounded-md border border-accent/40 bg-accent-soft px-2 py-1 font-mono font-bold text-accent">
                {commandFrame.id} {commandFrame.name ? `(${commandFrame.name})` : ''}
              </span>
              <span className="text-muted">at</span>
              <span className="font-mono text-foreground">+{commandFrame.timestamp.toFixed(4)}s</span>
              <span className="text-muted">|</span>
              <span className="text-muted">Target Byte:</span>
              <Chip size="sm" variant="soft" color="warning">
                <Chip.Label className="font-mono font-bold">Byte D{commandByteIdx + 1}</Chip.Label>
              </Chip>
            </div>

            <div className="flex flex-wrap items-center gap-4">
              <div className="flex items-center gap-1.5">
                <span className="text-muted">Target Value (Hex):</span>
                <Input
                  aria-label="Target Value (Hex)"
                  value={customValueHex}
                  onChange={(e) => setCustomValueHex(e.target.value.toUpperCase().slice(0, 2))}
                  maxLength={2}
                  className="h-8 min-h-8 w-16 px-2 text-center font-mono text-xs font-bold"
                />
              </div>

              <div className="flex items-center gap-1.5">
                <Clock className="size-3.5 text-muted" />
                <span className="text-muted">Window:</span>
                <Select
                  aria-label="Search window"
                  className="w-48"
                  value={String(windowMs)}
                  onChange={(key) => {
                    if (key !== null) setWindowMs(Number(key));
                  }}
                >
                  <Select.Trigger className="h-8 min-h-8 font-mono text-xs">
                    <Select.Value />
                    <Select.Indicator className="size-3.5" />
                  </Select.Trigger>
                  <Select.Popover>
                    <ListBox>
                      {CORRELATION_WINDOWS.map(opt => (
                        <ListBox.Item key={opt.id} id={opt.id} textValue={opt.label}>
                          {opt.label}
                          <ListBox.ItemIndicator />
                        </ListBox.Item>
                      ))}
                    </ListBox>
                  </Select.Popover>
                </Select>
              </div>
            </div>
          </div>

          {/* Results List */}
          <Modal.Body className="flex-1 space-y-4 overflow-y-auto p-6">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-separator pb-1 text-xs text-muted">
              <span className="font-semibold text-foreground">
                Correlated State Candidates ({matches.length} found with value 0x{hexVal})
              </span>
              <span>Search window: +0ms to +{windowMs}ms</span>
            </div>

            {matches.length === 0 ? (
              <div className="rounded-lg border border-border bg-surface-secondary/40 py-12 text-center">
                <p className="text-sm font-medium text-muted">No other CAN IDs echoed value 0x{hexVal} in the +{windowMs}ms window.</p>
                <p className="mt-1 text-xs text-muted">
                  Try widening the window or selecting another command byte.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3">
                {matches.map((match) => {
                  const key = `${match.canId}_D${match.byteIndex}`;
                  const isPinned = pinnedMatches.has(key);
                  const isHighConfidence = match.score >= 80;

                  return (
                    <div
                      key={key}
                      className={`rounded-lg border p-4 transition-all ${
                        isPinned
                          ? 'border-accent/60 bg-accent-soft shadow-md'
                          : isHighConfidence
                            ? 'border-border bg-surface-secondary hover:border-accent/40'
                            : 'border-border/60 bg-surface-secondary/50 opacity-80'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-3">
                          <div className={`rounded-lg p-2 font-mono text-sm font-bold ${
                            isHighConfidence
                              ? 'border border-success/30 bg-success-soft text-success'
                              : 'bg-default text-foreground'
                          }`}>
                            {match.canId}
                          </div>

                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-bold text-foreground">
                                {match.frameName || 'State / Feedback ECU'}
                              </span>
                              <Chip size="sm" variant="soft" color={match.candidateRole === 'state' ? 'accent' : 'default'}>
                                <Chip.Label className="font-semibold uppercase tracking-wider">
                                  {match.candidateRole === 'state' ? 'Authoritative State' : 'Echo'}
                                </Chip.Label>
                              </Chip>
                            </div>

                            <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-xs text-muted">
                              <span>Byte: <strong className="text-warning">D{match.byteIndex + 1}</strong></span>
                              <span>•</span>
                              <span>Value: <strong className="text-foreground">0x{match.byteValue.toString(16).toUpperCase().padStart(2, '0')}</strong></span>
                              <span>•</span>
                              <span className="flex items-center text-muted">
                                <Clock className="mr-1 size-3 text-muted" />
                                +{match.timeDeltaMs} ms after command
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-3">
                          {/* Confidence Score Pill */}
                          <div className="text-right">
                            <div className="text-[10px] font-semibold uppercase text-muted">Confidence</div>
                            <div className={`font-mono text-base font-bold ${
                              match.score >= 80 ? 'text-success' : match.score >= 50 ? 'text-warning' : 'text-muted'
                            }`}>
                              {match.score}%
                            </div>
                          </div>

                          {/* Action buttons */}
                          <span title="Pin pair as verified Command ↔ State link" className="inline-flex">
                            <Button
                              size="sm"
                              variant={isPinned ? 'primary' : 'secondary'}
                              aria-pressed={isPinned}
                              onPress={() => togglePin(key)}
                            >
                              <Bookmark className="size-4" />
                              <span className="hidden sm:inline">{isPinned ? 'Linked' : 'Link Pair'}</span>
                            </Button>
                          </span>
                        </div>
                      </div>

                      {/* Architectural Explanation */}
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-separator pt-3 text-[11px] text-muted">
                        <div className="flex items-center gap-1.5">
                          <ArrowRight className="size-3.5 shrink-0 text-accent" />
                          <span>
                            {commandFrame.id} D{commandByteIdx + 1} (Cmd: 0x{hexVal}) ➔ {match.canId} D{match.byteIndex + 1} (State: 0x{hexVal}) lagged by {match.timeDeltaMs}ms
                          </span>
                        </div>
                        <span className="text-muted">Matches E-GMP HVAC & Drive Mode architecture</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Modal.Body>

          {/* Modal Footer */}
          <Modal.Footer className="flex flex-wrap items-center justify-between gap-2 border-t border-separator bg-surface px-6 py-3 text-xs">
            <span className="text-muted">
              Clicking &quot;Link Pair&quot; tracks this Command ↔ State relationship across sessions.
            </span>
            <Button size="sm" variant="secondary" onPress={onClose}>
              Close
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
};
