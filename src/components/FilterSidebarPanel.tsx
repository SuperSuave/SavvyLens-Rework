import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  Filter,
  X,
  Download,
  Upload,
  CheckSquare,
  Square,
  Search,
  RotateCcw,
  HelpCircle,
  Activity,
  Repeat,
  ShieldOff,
} from 'lucide-react';
import { Alert, Button, Checkbox, ListBox, Select } from '@heroui/react';
import {
  BehaviorFilterConfig,
  BehaviorAnalysisResult,
  RuleActionMode,
  DetectorMode,
  normalizeCanIdKey,
  serializeFilterPreset,
  deserializeFilterPreset,
  DEFAULT_BEHAVIOR_FILTER_CONFIG,
} from '../utils/canBehaviorFilter';

export interface DiscoveredCanIdItem {
  idKey: string; // normalized lowercase e.g. "0x448"
  displayId: string; // e.g. "0x448"
  decimalId: number;
  name?: string;
  count: number;
}

interface FilterSidebarPanelProps {
  config: BehaviorFilterConfig;
  onChangeConfig: (next: BehaviorFilterConfig) => void;
  analysis: BehaviorAnalysisResult;
  discoveredIds: DiscoveredCanIdItem[];
  onClose: () => void;
  onNotify?: (message: string) => void;
  embedded?: boolean;
}

const DETECTOR_MODES: { id: DetectorMode; label: string }[] = [
  { id: 'off', label: 'Off' },
  { id: 'highlight', label: 'Highlight' },
  { id: 'show_only', label: 'Show Only' },
  { id: 'exclude', label: 'Exclude' },
];

const ModeSelect: React.FC<{ label: string; value: DetectorMode; onChange: (mode: DetectorMode) => void }> = ({
  label,
  value,
  onChange,
}) => (
  <Select
    aria-label={label}
    className="w-32"
    value={value}
    onChange={(key) => {
      if (key !== null) onChange(String(key) as DetectorMode);
    }}
  >
    <Select.Trigger className="h-7 min-h-7 px-2 text-xs">
      <Select.Value />
      <Select.Indicator className="size-3.5" />
    </Select.Trigger>
    <Select.Popover>
      <ListBox>
        {DETECTOR_MODES.map(opt => (
          <ListBox.Item key={opt.id} id={opt.id} textValue={opt.label}>
            {opt.label}
            <ListBox.ItemIndicator />
          </ListBox.Item>
        ))}
      </ListBox>
    </Select.Popover>
  </Select>
);

export const FilterSidebarPanel: React.FC<FilterSidebarPanelProps> = ({
  config,
  onChangeConfig,
  analysis,
  discoveredIds,
  onClose,
  onNotify,
  embedded = false,
}) => {
  const [draftRuleText, setDraftRuleText] = useState(config.ruleText);
  const [showSyntaxHelp, setShowSyntaxHelp] = useState(false);
  const [idSearchText, setIdSearchText] = useState('');
  const [presetError, setPresetError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Sync draft rule text when config.ruleText changes externally (e.g., right-click mute or preset load)
  useEffect(() => {
    setDraftRuleText(config.ruleText);
  }, [config.ruleText]);

  const applyDraftRules = () => {
    const trimmed = draftRuleText.trim();
    const quickExclude = /^[!-]/.test(trimmed);
    onChangeConfig({
      ...config,
      ruleText: draftRuleText,
      ruleMode: quickExclude ? 'exclude' : config.ruleMode,
    });
  };

  const clearRules = () => {
    setDraftRuleText('');
    onChangeConfig({
      ...config,
      ruleText: '',
    });
  };

  const handleRuleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      applyDraftRules();
    }
  };

  const setRuleMode = (mode: RuleActionMode) => {
    onChangeConfig({
      ...config,
      ruleText: draftRuleText,
      ruleMode: mode,
    });
  };

  // ID Checklist filtering based on multi-line / comma / space ID search box
  const idSearchTerms = useMemo(() => {
    if (!idSearchText.trim()) return [];
    return idSearchText
      .split(/[\n,\s]+/)
      .map(s => s.trim().toLowerCase())
      .filter(Boolean);
  }, [idSearchText]);

  const visibleChecklistIds = useMemo(() => {
    if (idSearchTerms.length === 0) return discoveredIds;
    return discoveredIds.filter(item => {
      const hexNoPrefix = item.displayId.toLowerCase().replace(/^0x/, '');
      const fullHex = item.displayId.toLowerCase();
      const decStr = item.decimalId.toString();
      const nameLower = (item.name || '').toLowerCase();
      return idSearchTerms.some(term => {
        const cleanTerm = term.replace(/^0x/, '');
        return (
          hexNoPrefix.includes(cleanTerm) ||
          fullHex.includes(term) ||
          decStr.includes(term) ||
          (nameLower && nameLower.includes(term))
        );
      });
    });
  }, [discoveredIds, idSearchTerms]);

  const uncheckedSet = useMemo(() => new Set(config.uncheckedIds.map(normalizeCanIdKey)), [config.uncheckedIds]);
  const checkedSet = useMemo(() => new Set(config.checkedIds.map(normalizeCanIdKey)), [config.checkedIds]);

  const isIdChecked = (idKey: string): boolean => {
    return config.idSelectionMode === 'subset' ? checkedSet.has(idKey) : !uncheckedSet.has(idKey);
  };

  const checkedCount = useMemo(() => {
    return discoveredIds.filter(item => isIdChecked(item.idKey)).length;
  }, [discoveredIds, config.idSelectionMode, uncheckedSet, checkedSet]);

  const handleToggleId = (idKey: string) => {
    if (config.idSelectionMode === 'subset') {
      const next = new Set(checkedSet);
      if (next.has(idKey)) next.delete(idKey);
      else next.add(idKey);
      onChangeConfig({
        ...config,
        checkedIds: Array.from(next),
      });
    } else {
      const next = new Set(uncheckedSet);
      if (next.has(idKey)) next.delete(idKey);
      else next.add(idKey);
      onChangeConfig({
        ...config,
        uncheckedIds: Array.from(next),
      });
    }
  };

  const handleSelectAllIds = () => {
    onChangeConfig({
      ...config,
      idSelectionMode: 'all',
      uncheckedIds: [],
      checkedIds: [],
    });
  };

  const handleSelectNoneIds = () => {
    onChangeConfig({
      ...config,
      idSelectionMode: 'subset',
      checkedIds: [],
      uncheckedIds: [],
    });
  };

  const handleFilterToSearch = () => {
    const matchingKeys = visibleChecklistIds.map(item => item.idKey);
    onChangeConfig({
      ...config,
      idSelectionMode: 'subset',
      checkedIds: matchingKeys,
      uncheckedIds: [],
    });
    onNotify?.(`Filtered to ${matchingKeys.length} matching CAN ID${matchingKeys.length === 1 ? '' : 's'}`);
  };

  const handleSavePreset = () => {
    setPresetError(null);
    const json = serializeFilterPreset(
      { ...config, ruleText: draftRuleText },
      `SavvyLens Filter (${new Date().toLocaleDateString()})`
    );
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `savvylens_filters_${Date.now()}.flt.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    onNotify?.('Saved SavvyLens filter preset (.flt.json)');
  };

  const handleLoadPresetFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPresetError(null);

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const text = typeof reader.result === 'string' ? reader.result : '';
        const { config: loaded, name } = deserializeFilterPreset(text);
        setDraftRuleText(loaded.ruleText);
        onChangeConfig(loaded);
        onNotify?.(`Loaded filter preset: ${name}`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Invalid filter preset file.';
        setPresetError(msg);
      }
    };
    reader.readAsText(file);
    // Reset input so re-selecting the same file works
    e.target.value = '';
  };

  const handleResetAll = () => {
    setDraftRuleText('');
    setIdSearchText('');
    setPresetError(null);
    onChangeConfig({ ...DEFAULT_BEHAVIOR_FILTER_CONFIG });
    onNotify?.('Reset all message rules, behavior detectors, and ID filters');
  };

  const hasDirtyRuleDraft = draftRuleText !== config.ruleText;
  const hasAnyActiveFilter =
    config.ruleText.trim().length > 0 ||
    config.cadence.mode !== 'off' ||
    config.burst.mode !== 'off' ||
    config.manualIgnoreMaskText.trim().length > 0 ||
    config.idSelectionMode === 'subset' ||
    config.uncheckedIds.length > 0;

  const inputClass =
    'w-full rounded-md border border-border bg-background px-2 py-1 font-mono text-xs text-foreground placeholder:text-muted focus:border-accent focus:outline-none';

  return (
    <aside
      aria-label="Message and Behavior Filters"
      className={
        embedded
          ? 'flex h-full w-full min-h-0 flex-col overflow-hidden bg-surface text-foreground select-none'
          : 'flex w-[320px] shrink-0 flex-col overflow-hidden border-r border-border bg-surface text-foreground select-none'
      }
    >
      {/* Sidebar Header */}
      <div className={`flex items-center gap-2 border-b border-separator px-4 py-3 ${embedded ? 'justify-end' : 'justify-between'}`}>
        {!embedded && (
          <div className="flex min-w-0 items-center gap-2">
            <Filter className="size-4 shrink-0 text-accent" />
            <h2 className="truncate text-sm font-semibold text-foreground">Filters &amp; Detectors</h2>
          </div>
        )}

        <div className="flex shrink-0 items-center gap-1">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.flt"
            onChange={handleLoadPresetFile}
            className="hidden"
          />
          <span title="Load saved filter preset (.flt.json)" className="inline-flex">
            <Button
              isIconOnly
              size="sm"
              variant="ghost"
              aria-label="Load saved filter preset"
              onPress={() => fileInputRef.current?.click()}
            >
              <Upload className="size-3.5" />
            </Button>
          </span>
          <span title="Save current filters & detectors as preset (.flt.json)" className="inline-flex">
            <Button
              isIconOnly
              size="sm"
              variant="ghost"
              aria-label="Save current filters as preset"
              onPress={handleSavePreset}
            >
              <Download className="size-3.5" />
            </Button>
          </span>
          {!embedded && (
            <span title="Collapse filter panel" className="inline-flex">
              <Button isIconOnly size="sm" variant="ghost" aria-label="Collapse filter panel" onPress={onClose}>
                <X className="size-3.5" />
              </Button>
            </span>
          )}
        </div>
      </div>

      {presetError && (
        <Alert status="danger" className="mx-4 mt-3">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Description className="text-[11px]">{presetError}</Alert.Description>
          </Alert.Content>
        </Alert>
      )}

      {/* Scrollable Body */}
      <div className="flex flex-1 flex-col divide-y divide-separator overflow-y-auto">
        {/* SECTION 1: Message & Transition Rules */}
        <section className="space-y-3 p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-foreground">Message &amp; Transition Rules</span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onPress={() => setShowSyntaxHelp(prev => !prev)}
              className="h-6 min-h-0 gap-1 px-1.5 text-[11px] text-muted"
            >
              <HelpCircle className="size-3" />
              <span>{showSyntaxHelp ? 'Hide syntax' : 'Syntax'}</span>
            </Button>
          </div>

          {showSyntaxHelp && (
            <div className="space-y-1.5 rounded-lg border border-border bg-background p-2.5 font-mono text-[11px] text-foreground">
              <div className="font-sans text-[10px] text-muted">
                1-indexed bytes (D1–D64). Separate multiple rules with comma, semicolon, or newline:
              </div>
              <div>
                <span className="text-accent">0x448 D4:40-&gt;00</span>{' '}
                <span className="font-sans text-muted">ID + byte transition</span>
              </div>
              <div>
                <span className="text-accent">* -&gt; 00, * -&gt; FF</span>{' '}
                <span className="font-sans text-muted">Any ID/byte changing to 00 or FF</span>
              </div>
              <div>
                <span className="text-accent">0x448 D4:40-&gt;00 D5:01</span>{' '}
                <span className="font-sans text-muted">Multi-byte AND</span>
              </div>
              <div>
                <span className="text-accent">00 00 ** 12</span>{' '}
                <span className="font-sans text-muted">Hex payload with wildcards</span>
              </div>
              <div>
                <span className="text-accent">!FF 00</span>{' '}
                <span className="font-sans text-muted">Quick-exclude prefix</span>
              </div>
            </div>
          )}

          <div className="space-y-2">
            <textarea
              value={draftRuleText}
              onChange={e => setDraftRuleText(e.target.value)}
              onKeyDown={handleRuleKeyDown}
              rows={3}
              spellCheck={false}
              placeholder="0x448 D4:40->00, *->00, 01 ** 03"
              className="w-full resize-y rounded-lg border border-border bg-background px-2.5 py-2 font-mono text-xs leading-relaxed text-foreground placeholder:text-muted focus:border-accent focus:outline-none"
            />

            {/* Segmented Mode Control */}
            <div className="grid grid-cols-3 gap-1 rounded-lg border border-border bg-background p-1">
              {(['include', 'exclude', 'highlight'] as RuleActionMode[]).map(mode => {
                const label = mode === 'include' ? 'Include' : mode === 'exclude' ? 'Exclude' : 'Highlight';
                const active = config.ruleMode === mode;
                const activeClass =
                  mode === 'exclude'
                    ? 'bg-danger-soft text-danger hover:bg-danger-soft-hover'
                    : mode === 'highlight'
                      ? 'bg-warning-soft text-warning-soft-foreground hover:bg-warning-soft-hover'
                      : '';
                return (
                  <Button
                    key={mode}
                    type="button"
                    size="sm"
                    variant={active && mode === 'include' ? 'primary' : 'ghost'}
                    onPress={() => setRuleMode(mode)}
                    className={`h-7 min-h-0 justify-center whitespace-nowrap px-2 text-xs font-medium ${
                      active ? activeClass : 'text-muted'
                    }`}
                  >
                    {label}
                  </Button>
                );
              })}
            </div>

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={hasDirtyRuleDraft ? 'primary' : 'secondary'}
                  onPress={applyDraftRules}
                  className="h-7 min-h-0 px-3 text-xs font-semibold"
                >
                  Apply
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  isDisabled={!draftRuleText && !config.ruleText}
                  onPress={clearRules}
                  className="h-7 min-h-0 px-2.5 text-xs font-medium"
                >
                  Clear
                </Button>
              </div>

              <span className="truncate font-mono text-[11px] tabular-nums text-muted">
                {config.ruleText.trim()
                  ? `${analysis.stats.ruleMatches.toLocaleString()} hit${analysis.stats.ruleMatches === 1 ? '' : 's'}${
                      analysis.stats.suppressedFrames > 0
                        ? ` · ${analysis.stats.suppressedFrames.toLocaleString()} muted`
                        : ''
                    }`
                  : 'Enter to apply'}
              </span>
            </div>

            {config.ruleMode === 'exclude' && config.ruleText.trim() && (
              <p className="text-[11px] leading-snug text-muted">
                Known-change notch active: frames hide only when no other unmasked byte changed.
              </p>
            )}

            {analysis.parsedRules.errors.length > 0 && (
              <div className="space-y-1.5">
                {analysis.parsedRules.errors.slice(0, 3).map((err, idx) => (
                  <Alert key={idx} status="danger">
                    <Alert.Indicator />
                    <Alert.Content>
                      <Alert.Description className="text-[11px]">{err}</Alert.Description>
                    </Alert.Content>
                  </Alert>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* SECTION 2: Behavior Detectors */}
        <section className="space-y-3.5 p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-foreground">Behavior Detectors</span>
            <span className="font-mono text-[11px] tabular-nums text-muted">
              {analysis.stats.cadenceShifts} Δt · {analysis.stats.repeatBursts} burst
            </span>
          </div>

          {/* Cadence Shift Detector */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                <Activity className="size-3.5 shrink-0 text-accent" />
                <span>Cadence Shift (Δt)</span>
              </label>
              <ModeSelect
                label="Cadence shift mode"
                value={config.cadence.mode}
                onChange={mode =>
                  onChangeConfig({
                    ...config,
                    cadence: { ...config.cadence, mode },
                  })
                }
              />
            </div>

            <div className="flex items-center justify-between gap-2 text-[11px] text-muted">
              <div className="flex items-center gap-1.5">
                <span>Tolerance</span>
                <div className="flex items-center rounded-md border border-border bg-background px-1.5 py-0.5 font-mono tabular-nums text-foreground">
                  <span className="mr-0.5 text-muted">±</span>
                  <input
                    type="number"
                    min={5}
                    max={90}
                    step={5}
                    value={config.cadence.tolerancePct}
                    onChange={e =>
                      onChangeConfig({
                        ...config,
                        cadence: {
                          ...config.cadence,
                          tolerancePct: Math.max(5, Math.min(90, Number(e.target.value) || 25)),
                        },
                      })
                    }
                    className="w-9 bg-transparent text-right focus:outline-none"
                  />
                  <span className="ml-0.5 text-muted">%</span>
                </div>
              </div>

              {config.cadence.mode === 'show_only' && (
                <Checkbox
                  isSelected={config.cadence.includeContext}
                  onChange={checked =>
                    onChangeConfig({
                      ...config,
                      cadence: { ...config.cadence, includeContext: checked },
                    })
                  }
                >
                  <Checkbox.Content>
                    <Checkbox.Control className="size-3.5">
                      <Checkbox.Indicator />
                    </Checkbox.Control>
                    <span className="text-[11px] text-foreground">±1 ctx</span>
                  </Checkbox.Content>
                </Checkbox>
              )}
            </div>
          </div>

          {/* Repeat Burst Detector (E-GMP 3x) */}
          <div className="space-y-2 border-t border-separator pt-2">
            <div className="flex items-center justify-between gap-2">
              <label className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                <Repeat className="size-3.5 shrink-0 text-accent" />
                <span>Repeat Burst (E-GMP)</span>
              </label>
              <ModeSelect
                label="Repeat burst mode"
                value={config.burst.mode}
                onChange={mode =>
                  onChangeConfig({
                    ...config,
                    burst: { ...config.burst, mode },
                  })
                }
              />
            </div>

            <div className="flex items-center justify-between gap-2 text-[11px] text-muted">
              <div className="flex items-center gap-1.5">
                <span>Count</span>
                <div className="flex items-center gap-1 font-mono tabular-nums text-foreground">
                  <input
                    type="number"
                    min={2}
                    max={12}
                    value={config.burst.minRepeats}
                    onChange={e => {
                      const nextMin = Math.max(2, Math.min(12, Number(e.target.value) || 3));
                      onChangeConfig({
                        ...config,
                        burst: {
                          ...config.burst,
                          minRepeats: nextMin,
                          maxRepeats: Math.max(nextMin, config.burst.maxRepeats),
                        },
                      });
                    }}
                    className="w-10 rounded border border-border bg-background px-1.5 py-0.5 text-center focus:border-accent focus:outline-none"
                    title="Minimum consecutive repeated command frames"
                  />
                  <span className="text-muted">–</span>
                  <input
                    type="number"
                    min={config.burst.minRepeats}
                    max={12}
                    value={config.burst.maxRepeats}
                    onChange={e => {
                      const nextMax = Math.max(
                        config.burst.minRepeats,
                        Math.min(12, Number(e.target.value) || config.burst.minRepeats)
                      );
                      onChangeConfig({
                        ...config,
                        burst: { ...config.burst, maxRepeats: nextMax },
                      });
                    }}
                    className="w-10 rounded border border-border bg-background px-1.5 py-0.5 text-center focus:border-accent focus:outline-none"
                    title="Maximum consecutive repeated command frames (set equal to Min for exact 3x)"
                  />
                  <span className="text-muted">×</span>
                </div>
              </div>

              {config.burst.mode === 'show_only' && (
                <Checkbox
                  isSelected={config.burst.includeContext}
                  onChange={checked =>
                    onChangeConfig({
                      ...config,
                      burst: { ...config.burst, includeContext: checked },
                    })
                  }
                >
                  <Checkbox.Content>
                    <Checkbox.Control className="size-3.5">
                      <Checkbox.Indicator />
                    </Checkbox.Control>
                    <span className="text-[11px] text-foreground">±1 ctx</span>
                  </Checkbox.Content>
                </Checkbox>
              )}
            </div>
          </div>

          {/* Rolling Counter / CRC Auto-Masking */}
          <div className="space-y-2 border-t border-separator pt-2">
            <Checkbox
              isSelected={config.autoIgnoreCounters}
              onChange={checked =>
                onChangeConfig({
                  ...config,
                  autoIgnoreCounters: checked,
                })
              }
            >
              <Checkbox.Content className="items-start">
                <Checkbox.Control className="mt-0.5 size-3.5 shrink-0">
                  <Checkbox.Indicator />
                </Checkbox.Control>
                <span className="text-xs leading-snug text-foreground">
                  Auto-ignore rolling counters / CRC
                  <span className="block font-mono text-[11px] tabular-nums text-muted">
                    {config.autoIgnoreCounters
                      ? `${analysis.stats.autoMaskedIdCount} ID${analysis.stats.autoMaskedIdCount === 1 ? '' : 's'} with >80% churn bytes masked`
                      : 'Raw byte comparison'}
                  </span>
                </span>
              </Checkbox.Content>
            </Checkbox>

            <div className="space-y-1">
              <label className="flex items-center gap-1 text-[11px] text-muted">
                <ShieldOff className="size-3 text-muted" />
                <span>Manual byte mask override</span>
              </label>
              <input
                type="text"
                value={config.manualIgnoreMaskText}
                onChange={e =>
                  onChangeConfig({
                    ...config,
                    manualIgnoreMaskText: e.target.value,
                  })
                }
                spellCheck={false}
                placeholder="e.g. D1, D2 or 0x448:D1,D2"
                className={inputClass}
              />
              {analysis.manualMaskErrors.length > 0 && (
                <p className="text-[11px] text-danger">{analysis.manualMaskErrors[0]}</p>
              )}
            </div>
          </div>
        </section>

        {/* SECTION 3: CAN ID Checklist & Filter to Search */}
        <section className="flex min-h-[220px] flex-1 flex-col space-y-2.5 p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-foreground">CAN ID Filter</span>
            <span className="font-mono text-[11px] tabular-nums text-muted">
              {checkedCount} / {discoveredIds.length} active
            </span>
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 size-3.5 text-muted" />
            <textarea
              value={idSearchText}
              onChange={e => setIdSearchText(e.target.value)}
              rows={2}
              spellCheck={false}
              placeholder="Search IDs or names (multi-line supported)..."
              className="w-full resize-none rounded-lg border border-border bg-background py-1.5 pl-8 pr-8 font-mono text-xs leading-snug text-foreground placeholder:text-muted focus:border-accent focus:outline-none"
            />
            {idSearchText && (
              <span title="Clear ID search" className="absolute right-1 top-1 inline-flex">
                <Button
                  isIconOnly
                  size="sm"
                  variant="ghost"
                  aria-label="Clear ID search"
                  onPress={() => setIdSearchText('')}
                  className="size-6 min-h-0"
                >
                  <X className="size-3.5" />
                </Button>
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onPress={handleSelectAllIds}
              className="h-7 min-h-0 whitespace-nowrap px-2 text-[11px] font-medium"
            >
              All
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onPress={handleSelectNoneIds}
              className="h-7 min-h-0 whitespace-nowrap px-2 text-[11px] font-medium"
            >
              None
            </Button>
            <span
              title="Check all IDs matching the search box above and uncheck all others"
              className="inline-flex flex-1"
            >
              <Button
                type="button"
                size="sm"
                variant="secondary"
                isDisabled={!idSearchText.trim() || visibleChecklistIds.length === 0}
                onPress={handleFilterToSearch}
                className="h-7 min-h-0 w-full justify-start truncate border-accent/40 bg-accent-soft px-2.5 text-[11px] font-semibold whitespace-nowrap text-accent hover:bg-accent-soft-hover"
              >
                Filter to Search ({visibleChecklistIds.length})
              </Button>
            </span>
          </div>

          {/* Checklist Rows */}
          <div className="max-h-[300px] min-h-[140px] flex-1 divide-y divide-separator overflow-y-auto rounded-lg border border-border bg-background/70">
            {visibleChecklistIds.length === 0 ? (
              <div className="p-4 text-center text-xs text-muted">
                No CAN IDs match search.
              </div>
            ) : (
              visibleChecklistIds.map(item => {
                const checked = isIdChecked(item.idKey);
                const summary = analysis.idSummaries.get(item.idKey);
                return (
                  <button
                    key={item.idKey}
                    type="button"
                    onClick={() => handleToggleId(item.idKey)}
                    className={`flex w-full cursor-pointer items-center justify-between gap-2 px-2.5 py-1.5 text-left transition ${
                      checked ? 'text-foreground hover:bg-surface-secondary' : 'text-muted opacity-50 hover:opacity-80'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      {checked ? (
                        <CheckSquare className="size-3.5 shrink-0 text-accent" />
                      ) : (
                        <Square className="size-3.5 shrink-0 text-muted/60" />
                      )}
                      <span className="shrink-0 font-mono text-xs font-semibold tabular-nums text-accent">
                        {item.displayId}
                      </span>
                      {item.name && (
                        <span className="truncate text-[11px] text-muted">{item.name}</span>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5 font-mono text-[10px] tabular-nums">
                      {summary && summary.cadenceShiftCount > 0 && (
                        <span className="font-semibold text-accent" title={`${summary.cadenceShiftCount} cadence shift event(s)`}>
                          Δt
                        </span>
                      )}
                      {summary && summary.repeatBurstCount > 0 && (
                        <span className="font-semibold text-warning" title={`${summary.repeatBurstCount} repeat burst(s)`}>
                          {config.burst.minRepeats}×
                        </span>
                      )}
                      <span className="text-muted">{item.count.toLocaleString()}</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>
      </div>

      {/* Footer Reset Action */}
      {hasAnyActiveFilter && (
        <div className="flex items-center justify-between border-t border-separator bg-background/60 px-4 py-2.5">
          <span className="font-mono text-[11px] tabular-nums text-muted">
            {analysis.stats.visibleFrames.toLocaleString()} / {analysis.stats.totalFrames.toLocaleString()} shown
          </span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onPress={handleResetAll}
            className="h-7 min-h-0 gap-1 px-2 text-xs font-medium"
          >
            <RotateCcw className="size-3" />
            <span>Reset All</span>
          </Button>
        </div>
      )}
    </aside>
  );
};
