import React, { useState } from 'react';
import { Code, Play, Square, Terminal } from 'lucide-react';
import { Button, Card } from '@heroui/react';
import { ScriptItem } from '../types';
import { INITIAL_SCRIPTS } from '../data/mockData';

interface ScriptingViewProps {
  onRunScript: (script: ScriptItem) => void;
}

export const ScriptingView: React.FC<ScriptingViewProps> = ({ onRunScript }) => {
  const [scripts, setScripts] = useState<ScriptItem[]>(INITIAL_SCRIPTS);
  const [selectedScriptId, setSelectedScriptId] = useState<string>(INITIAL_SCRIPTS[0].id);
  const [consoleOutput, setConsoleOutput] = useState<string[]>([
    '[SavvyLens JS VM] Ready. V8 engine initialized.',
    '[SavvyLens JS VM] Available APIs: sendCanFrame(id, data, bus), sleep(ms), log(msg)'
  ]);

  const currentScript = scripts.find(s => s.id === selectedScriptId) || scripts[0];

  const handleToggleRun = (scriptId: string) => {
    setScripts(prev => prev.map(s => {
      if (s.id === scriptId) {
        const nextActive = !s.active;
        if (nextActive) {
          setConsoleOutput(c => [`[${new Date().toLocaleTimeString()}] Executing script: ${s.name}...`, ...c]);
          onRunScript(s);
        } else {
          setConsoleOutput(c => [`[${new Date().toLocaleTimeString()}] Stopped script: ${s.name}`, ...c]);
        }
        return { ...s, active: nextActive };
      }
      return s;
    }));
  };

  return (
    <div className="flex flex-1 overflow-hidden bg-background text-foreground">
      {/* Script List Sidebar */}
      <div className="flex w-80 flex-col border-r border-border bg-surface">
        <div className="flex items-center justify-between border-b border-separator p-3">
          <div className="flex items-center gap-2">
            <Code className="size-4 text-accent" />
            <h2 className="text-sm font-bold text-foreground">Automation Scripts</h2>
          </div>
          <span className="font-mono text-xs text-muted">JavaScript</span>
        </div>

        <div className="flex-1 space-y-1 overflow-auto p-2">
          {scripts.map(script => (
            <div
              key={script.id}
              onClick={() => setSelectedScriptId(script.id)}
              className={`cursor-pointer rounded-lg border p-3 transition ${
                selectedScriptId === script.id
                  ? 'border-accent/40 bg-accent-soft text-accent'
                  : 'border-border bg-background/60 text-muted hover:bg-surface-secondary/60'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className={`text-xs font-medium ${selectedScriptId === script.id ? 'text-accent' : 'text-foreground'}`}>{script.name}</span>
                <span className={`size-2 shrink-0 rounded-full ${script.active ? 'bg-success' : 'bg-muted/40'}`} />
              </div>
              <p className="mt-1 line-clamp-2 text-[11px] text-muted">{script.description}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Editor & Output Panel */}
      <div className="flex flex-1 flex-col space-y-6 overflow-y-auto p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-separator pb-4">
          <div>
            <h2 className="text-lg font-bold text-foreground">{currentScript.name}</h2>
            <p className="mt-0.5 text-xs text-muted">{currentScript.description}</p>
          </div>

          <Button
            size="sm"
            variant={currentScript.active ? 'danger' : 'primary'}
            onPress={() => handleToggleRun(currentScript.id)}
          >
            {currentScript.active ? <Square className="size-4" /> : <Play className="size-4" />}
            {currentScript.active ? 'Stop Script' : 'Run Script'}
          </Button>
        </div>

        {/* Code Editor Box */}
        <Card className="flex flex-col overflow-hidden p-0">
          <div className="flex items-center justify-between border-b border-separator bg-background px-4 py-2.5 text-xs text-muted">
            <span className="font-mono">script.js</span>
            <span>JavaScript (ES2022)</span>
          </div>
          <textarea
            value={currentScript.code}
            onChange={e => {
              const val = e.target.value;
              setScripts(prev => prev.map(s => s.id === currentScript.id ? { ...s, code: val } : s));
            }}
            className="h-64 w-full resize-none bg-surface p-4 font-mono text-xs leading-relaxed text-foreground focus:outline-hidden"
            spellCheck={false}
          />
        </Card>

        {/* Script Console Output */}
        <Card className="flex flex-col p-4">
          <div className="mb-2 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-sm font-bold text-foreground">
              <Terminal className="size-4 text-accent" />
              <span>VM Execution Console</span>
            </span>
            <Button
              size="sm"
              variant="ghost"
              className="h-auto min-h-0 px-1.5 py-0 text-[11px] text-muted"
              onPress={() => setConsoleOutput([])}
            >
              Clear Console
            </Button>
          </div>
          <div className="h-36 space-y-1 overflow-y-auto rounded-lg border border-border bg-background p-3 font-mono text-xs">
            {consoleOutput.map((log, i) => (
              <div key={i} className={log.includes('Started') || log.includes('Executing') ? 'text-success' : 'text-foreground'}>
                {log}
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
};
