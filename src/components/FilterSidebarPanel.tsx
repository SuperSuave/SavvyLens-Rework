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
  AlertCircle,
  Activity,
  Repeat,
  ShieldOff,
} from 'lucide-react';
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
}

export const FilterSidebarPanel: React.FC<FilterSidebarPanelProps> = ({
  config,
  onChangeConfig,
  analysis,
  discoveredIds,
  onClose,
  onNotify,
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

  return (
    <aside
      aria-label="Message and Behavior Filters"
      className="w-[320px] shrink-0 bg-slate-900 border-r border-slate-800 flex flex-col overflow-hidden select-none text-slate-100"
    >
      {/* Sidebar Header */}
      <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between gap-2">
        <div className="flex items-center space-x-2 min-w-0">
          <Filter className="w-4 h-4 text-blue-400 shrink-0" />
          <h2 className="text-sm font-semibold text-white truncate">Filters &amp; Detectors</h2>
        </div>

        <div className="flex items-center space-x-1 shrink-0">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.flt"
            onChange={handleLoadPresetFile}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title="Load saved filter preset (.flt.json)"
            className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            <Upload className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleSavePreset}
            title="Save current filters & detectors as preset (.flt.json)"
            className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            <Download className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            title="Collapse filter panel"
            className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {presetError && (
        <div className="mx-4 mt-3 px-2.5 py-2 rounded-lg bg-rose-950/60 border border-rose-500/40 text-[11px] text-rose-200 flex items-start space-x-1.5">
          <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
          <span>{presetError}</span>
        </div>
      )}

      {/* Scrollable Body */}
      <div className="flex-1 flex flex-col overflow-y-auto divide-y divide-slate-800">
        {/* SECTION 1: Message & Transition Rules */}
        <section className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-200">Message &amp; Transition Rules</span>
            <button
              type="button"
              onClick={() => setShowSyntaxHelp(prev => !prev)}
              className="text-[11px] text-slate-400 hover:text-blue-300 flex items-center space-x-1 transition cursor-pointer"
            >
              <HelpCircle className="w-3 h-3" />
              <span>{showSyntaxHelp ? 'Hide syntax' : 'Syntax'}</span>
            </button>
          </div>

          {showSyntaxHelp && (
            <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 text-[11px] text-slate-300 space-y-1.5 font-mono">
              <div className="font-sans text-slate-400 text-[10px]">
                1-indexed bytes (D1–D64). Separate multiple rules with comma, semicolon, or newline:
              </div>
              <div>
                <span className="text-blue-300">0x448 D4:40-&gt;00</span>{' '}
                <span className="font-sans text-slate-500">ID + byte transition</span>
              </div>
              <div>
                <span className="text-blue-300">* -&gt; 00, * -&gt; FF</span>{' '}
                <span className="font-sans text-slate-500">Any ID/byte changing to 00 or FF</span>
              </div>
              <div>
                <span className="text-blue-300">0x448 D4:40-&gt;00 D5:01</span>{' '}
                <span className="font-sans text-slate-500">Multi-byte AND</span>
              </div>
              <div>
                <span className="text-blue-300">00 00 ** 12</span>{' '}
                <span className="font-sans text-slate-500">Hex payload with wildcards</span>
              </div>
              <div>
                <span className="text-blue-300">!FF 00</span>{' '}
                <span className="font-sans text-slate-500">Quick-exclude prefix</span>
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
              className="w-full bg-slate-950 border border-slate-700 focus:border-blue-500 rounded-lg px-2.5 py-2 text-xs font-mono text-white placeholder-slate-500 focus:outline-none resize-y leading-relaxed"
            />

            {/* Segmented Mode Control */}
            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-950 rounded-lg border border-slate-800">
              {(['include', 'exclude', 'highlight'] as RuleActionMode[]).map(mode => {
                const label = mode === 'include' ? 'Include' : mode === 'exclude' ? 'Exclude' : 'Highlight';
                const active = config.ruleMode === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setRuleMode(mode)}
                    className={`py-1 px-2 rounded-md text-xs font-medium transition cursor-pointer whitespace-nowrap ${
                      active
                        ? mode === 'exclude'
                          ? 'bg-rose-600 text-white'
                          : mode === 'highlight'
                          ? 'bg-amber-600 text-white'
                          : 'bg-blue-600 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center space-x-1.5">
                <button
                  type="button"
                  onClick={applyDraftRules}
                  className={`px-3 py-1 rounded-md text-xs font-semibold transition cursor-pointer ${
                    hasDirtyRuleDraft
                      ? 'bg-blue-600 hover:bg-blue-500 text-white'
                      : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700'
                  }`}
                >
                  Apply
                </button>
                <button
                  type="button"
                  onClick={clearRules}
                  disabled={!draftRuleText && !config.ruleText}
                  className="px-2.5 py-1 rounded-md text-xs font-medium bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-300 border border-slate-700 transition cursor-pointer"
                >
                  Clear
                </button>
              </div>

              <span className="text-[11px] text-slate-400 font-mono tabular-nums truncate">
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
              <p className="text-[11px] text-slate-400 leading-snug">
                Known-change notch active: frames hide only when no other unmasked byte changed.
              </p>
            )}

            {analysis.parsedRules.errors.length > 0 && (
              <div className="px-2.5 py-2 rounded-lg bg-rose-950/60 border border-rose-500/40 text-[11px] text-rose-200 space-y-1">
                {analysis.parsedRules.errors.slice(0, 3).map((err, idx) => (
                  <div key={idx} className="flex items-start space-x-1.5">
                    <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                    <span>{err}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* SECTION 2: Behavior Detectors */}
        <section className="p-4 space-y-3.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-200">Behavior Detectors</span>
            <span className="text-[11px] text-slate-400 font-mono tabular-nums">
              {analysis.stats.cadenceShifts} Δt · {analysis.stats.repeatBursts} burst
            </span>
          </div>

          {/* Cadence Shift Detector */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs text-slate-300 flex items-center space-x-1.5 font-medium">
                <Activity className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                <span>Cadence Shift (Δt)</span>
              </label>
              <select
                value={config.cadence.mode}
                onChange={e =>
                  onChangeConfig({
                    ...config,
                    cadence: { ...config.cadence, mode: e.target.value as DetectorMode },
                  })
                }
                className="bg-slate-950 border border-slate-700 text-xs text-white rounded-md px-2 py-1 focus:outline-none focus:border-blue-500 cursor-pointer"
              >
                <option value="off">Off</option>
                <option value="highlight">Highlight</option>
                <option value="show_only">Show Only</option>
                <option value="exclude">Exclude</option>
              </select>
            </div>

            <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
              <div className="flex items-center space-x-1.5">
                <span>Tolerance</span>
                <div className="flex items-center bg-slate-950 border border-slate-800 rounded px-1.5 py-0.5 font-mono tabular-nums text-slate-200">
                  <span className="text-slate-500 mr-0.5">±</span>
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
                  <span className="text-slate-500 ml-0.5">%</span>
                </div>
              </div>

              {config.cadence.mode === 'show_only' && (
                <label className="flex items-center space-x-1.5 cursor-pointer text-slate-300">
                  <input
                    type="checkbox"
                    checked={config.cadence.includeContext}
                    onChange={e =>
                      onChangeConfig({
                        ...config,
                        cadence: { ...config.cadence, includeContext: e.target.checked },
                      })
                    }
                    className="rounded border-slate-700 bg-slate-950 text-blue-500 focus:ring-blue-500"
                  />
                  <span>±1 ctx</span>
                </label>
              )}
            </div>
          </div>

          {/* Repeat Burst Detector (E-GMP 3x) */}
          <div className="space-y-2 pt-2 border-t border-slate-800/70">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs text-slate-300 flex items-center space-x-1.5 font-medium">
                <Repeat className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                <span>Repeat Burst (E-GMP)</span>
              </label>
              <select
                value={config.burst.mode}
                onChange={e =>
                  onChangeConfig({
                    ...config,
                    burst: { ...config.burst, mode: e.target.value as DetectorMode },
                  })
                }
                className="bg-slate-950 border border-slate-700 text-xs text-white rounded-md px-2 py-1 focus:outline-none focus:border-blue-500 cursor-pointer"
              >
                <option value="off">Off</option>
                <option value="highlight">Highlight</option>
                <option value="show_only">Show Only</option>
                <option value="exclude">Exclude</option>
              </select>
            </div>

            <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
              <div className="flex items-center space-x-1.5">
                <span>Count</span>
                <div className="flex items-center space-x-1 font-mono tabular-nums text-slate-200">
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
                    className="w-10 bg-slate-950 border border-slate-800 rounded px-1.5 py-0.5 text-center focus:outline-none focus:border-blue-500"
                    title="Minimum consecutive repeated command frames"
                  />
                  <span className="text-slate-500">–</span>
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
                    className="w-10 bg-slate-950 border border-slate-800 rounded px-1.5 py-0.5 text-center focus:outline-none focus:border-blue-500"
                    title="Maximum consecutive repeated command frames (set equal to Min for exact 3x)"
                  />
                  <span className="text-slate-500">×</span>
                </div>
              </div>

              {config.burst.mode === 'show_only' && (
                <label className="flex items-center space-x-1.5 cursor-pointer text-slate-300">
                  <input
                    type="checkbox"
                    checked={config.burst.includeContext}
                    onChange={e =>
                      onChangeConfig({
                        ...config,
                        burst: { ...config.burst, includeContext: e.target.checked },
                      })
                    }
                    className="rounded border-slate-700 bg-slate-950 text-blue-500 focus:ring-blue-500"
                  />
                  <span>±1 ctx</span>
                </label>
              )}
            </div>
          </div>

          {/* Rolling Counter / CRC Auto-Masking */}
          <div className="space-y-2 pt-2 border-t border-slate-800/70">
            <label className="flex items-start space-x-2 cursor-pointer text-xs text-slate-200">
              <input
                type="checkbox"
                checked={config.autoIgnoreCounters}
                onChange={e =>
                  onChangeConfig({
                    ...config,
                    autoIgnoreCounters: e.target.checked,
                  })
                }
                className="mt-0.5 rounded border-slate-700 bg-slate-950 text-blue-500 focus:ring-blue-500"
              />
              <span className="leading-snug">
                Auto-ignore rolling counters / CRC
                <span className="block text-[11px] text-slate-400 font-mono tabular-nums">
                  {config.autoIgnoreCounters
                    ? `${analysis.stats.autoMaskedIdCount} ID${analysis.stats.autoMaskedIdCount === 1 ? '' : 's'} with >80% churn bytes masked`
                    : 'Raw byte comparison'}
                </span>
              </span>
            </label>

            <div className="space-y-1">
              <label className="text-[11px] text-slate-400 flex items-center space-x-1">
                <ShieldOff className="w-3 h-3 text-slate-500" />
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
                className="w-full bg-slate-950 border border-slate-800 focus:border-blue-500 rounded-md px-2 py-1 text-xs font-mono text-white placeholder-slate-500 focus:outline-none"
              />
              {analysis.manualMaskErrors.length > 0 && (
                <p className="text-[11px] text-rose-300">{analysis.manualMaskErrors[0]}</p>
              )}
            </div>
          </div>
        </section>

        {/* SECTION 3: CAN ID Checklist & Filter to Search */}
        <section className="p-4 flex-1 flex flex-col min-h-[220px] space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-200">CAN ID Filter</span>
            <span className="text-[11px] text-slate-400 font-mono tabular-nums">
              {checkedCount} / {discoveredIds.length} active
            </span>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2 pointer-events-none" />
            <textarea
              value={idSearchText}
              onChange={e => setIdSearchText(e.target.value)}
              rows={2}
              spellCheck={false}
              placeholder="Search IDs or names (multi-line supported)..."
              className="w-full bg-slate-950 border border-slate-700 focus:border-blue-500 rounded-lg pl-8 pr-7 py-1.5 text-xs font-mono text-white placeholder-slate-500 focus:outline-none resize-none leading-snug"
            />
            {idSearchText && (
              <button
                type="button"
                onClick={() => setIdSearchText('')}
                className="absolute right-2 top-2 text-slate-500 hover:text-white cursor-pointer"
                title="Clear ID search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleSelectAllIds}
              className="px-2 py-1 rounded-md text-[11px] font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition cursor-pointer whitespace-nowrap"
            >
              All
            </button>
            <button
              type="button"
              onClick={handleSelectNoneIds}
              className="px-2 py-1 rounded-md text-[11px] font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition cursor-pointer whitespace-nowrap"
            >
              None
            </button>
            <button
              type="button"
              onClick={handleFilterToSearch}
              disabled={!idSearchText.trim() || visibleChecklistIds.length === 0}
              title="Check all IDs matching the search box above and uncheck all others"
              className="flex-1 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-blue-600/20 hover:bg-blue-600/35 disabled:opacity-40 text-blue-300 border border-blue-500/40 transition cursor-pointer whitespace-nowrap truncate"
            >
              Filter to Search ({visibleChecklistIds.length})
            </button>
          </div>

          {/* Checklist Rows */}
          <div className="flex-1 overflow-y-auto border border-slate-800 rounded-lg bg-slate-950/70 divide-y divide-slate-900 min-h-[140px] max-h-[300px]">
            {visibleChecklistIds.length === 0 ? (
              <div className="p-4 text-center text-xs text-slate-500">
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
                    className={`w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-left transition cursor-pointer ${
                      checked ? 'hover:bg-slate-900/90 text-slate-200' : 'opacity-50 hover:opacity-80 text-slate-500'
                    }`}
                  >
                    <div className="flex items-center space-x-2 min-w-0">
                      {checked ? (
                        <CheckSquare className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                      ) : (
                        <Square className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                      )}
                      <span className="font-mono tabular-nums text-xs font-semibold text-blue-300 shrink-0">
                        {item.displayId}
                      </span>
                      {item.name && (
                        <span className="text-[11px] text-slate-400 truncate">{item.name}</span>
                      )}
                    </div>

                    <div className="flex items-center space-x-1.5 shrink-0 font-mono tabular-nums text-[10px]">
                      {summary && summary.cadenceShiftCount > 0 && (
                        <span className="text-cyan-400 font-semibold" title={`${summary.cadenceShiftCount} cadence shift event(s)`}>
                          Δt
                        </span>
                      )}
                      {summary && summary.repeatBurstCount > 0 && (
                        <span className="text-indigo-400 font-semibold" title={`${summary.repeatBurstCount} repeat burst(s)`}>
                          {config.burst.minRepeats}×
                        </span>
                      )}
                      <span className="text-slate-500">{item.count.toLocaleString()}</span>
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
        <div className="px-4 py-2.5 border-t border-slate-800 bg-slate-950/60 flex items-center justify-between">
          <span className="text-[11px] text-slate-400 font-mono tabular-nums">
            {analysis.stats.visibleFrames.toLocaleString()} / {analysis.stats.totalFrames.toLocaleString()} shown
          </span>
          <button
            type="button"
            onClick={handleResetAll}
            className="text-xs font-medium text-slate-300 hover:text-white flex items-center space-x-1 transition cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Reset All</span>
          </button>
        </div>
      )}
    </aside>
  );
};
