/** SerialPanel.tsx — what the Arduino prints, as text or as a graph. */
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Send, Trash2 } from 'lucide-react';
import { readSeries } from '../plot';
import { clearSerial, sendSerial, useSession } from '../session';

const COLOURS = ['#38bdf8', '#f472b6', '#facc15', '#4ade80', '#a78bfa', '#fb923c'];
const ENDINGS = [
  { label: 'New line', value: '\n' },
  { label: 'No line ending', value: '' },
  { label: 'CR + LF', value: '\r\n' },
];

export function SerialPanel() {
  const live = useSession((s) => s.serial);
  const serial = useDeferredValue(live);
  const on = useSession((s) => s.status === 'running' || s.status === 'paused');
  const [tab, setTab] = useState<'text' | 'plot'>('text');
  const [input, setInput] = useState('');
  const [ending, setEnding] = useState('\n');
  const out = useRef<HTMLPreElement>(null);
  const follow = useRef(true);

  useEffect(() => {
    const el = out.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [serial, tab]);

  const tabClass = (active: boolean) =>
    `h-7 px-3 rounded-md text-xs font-semibold ${active ? 'bg-ed-term-line text-white' : 'text-ed-term-dim hover:text-ed-term-text'}`;

  return (
    <div
      className="flex flex-col h-full bg-ed-term-bg text-ed-term-text"
      data-testid="serial-panel"
    >
      <div className="flex items-center gap-1 px-2 h-10 shrink-0 border-b border-ed-term-line">
        <button type="button" className={tabClass(tab === 'text')} onClick={() => setTab('text')}>
          Serial Monitor
        </button>
        <button type="button" className={tabClass(tab === 'plot')} onClick={() => setTab('plot')}>
          Graph
        </button>
        <button
          type="button"
          onClick={clearSerial}
          title="Clear"
          aria-label="Clear Serial Monitor"
          className="ml-auto p-2 text-ed-term-dim hover:text-ed-term-text"
        >
          <Trash2 size={14} />
        </button>
      </div>
      {tab === 'plot' ? (
        <Plot serial={serial} />
      ) : (
        <pre
          ref={out}
          onScroll={(e) => {
            const el = e.currentTarget;
            follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
          }}
          className="flex-1 min-h-0 overflow-auto px-3 py-2 font-mono text-xs leading-relaxed whitespace-pre-wrap break-all"
        >
          {serial || (
            <span className="text-ed-term-dim">Text from Serial.print() will appear here.</span>
          )}
        </pre>
      )}
      <form
        className="flex gap-2 p-2 shrink-0 border-t border-ed-term-line"
        onSubmit={(e) => {
          e.preventDefault();
          if (!on || (!input && !ending)) return;
          sendSerial(input + ending);
          setInput('');
        }}
      >
        <input
          value={input}
          maxLength={500}
          onChange={(e) => setInput(e.target.value)}
          disabled={!on}
          placeholder={on ? 'Send to the Arduino' : 'Start the simulation to send text'}
          aria-label="Text to send"
          className="flex-1 min-w-0 h-8 px-2.5 rounded-md bg-ed-term-surface border border-ed-term-line text-xs font-mono outline-none focus:border-ed-accent"
        />
        <select
          value={ending}
          onChange={(e) => setEnding(e.target.value)}
          aria-label="Line ending"
          className="h-8 px-1.5 rounded-md bg-ed-term-surface border border-ed-term-line text-xs max-sm:hidden"
        >
          {ENDINGS.map((o) => (
            <option key={o.label} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <button
          type="submit"
          disabled={!on}
          aria-label="Send"
          className="h-8 px-3 rounded-md bg-ed-accent text-white disabled:opacity-40"
        >
          <Send size={13} />
        </button>
      </form>
    </div>
  );
}

function Plot({ serial }: { serial: string }) {
  const series = useMemo(() => readSeries(serial), [serial]);
  const all = series.flatMap((s) => s.values);
  if (all.length === 0) {
    return (
      <p className="flex-1 grid place-items-center text-xs text-ed-term-dim px-6 text-center">
        Print numbers with Serial.println() to see them as a graph.
      </p>
    );
  }
  let low = Math.min(...all);
  let high = Math.max(...all);
  if (low === high) [low, high] = [low - 1, high + 1];
  const y = (v: number) => 96 - ((v - low) / (high - low)) * 92;
  return (
    <div className="flex-1 min-h-0 flex flex-col p-2">
      <div className="flex flex-wrap gap-x-4 gap-y-1 px-1 text-xs font-mono">
        {series.map((s, i) => (
          <span key={s.name} style={{ color: COLOURS[i] }}>
            {s.name}: {s.values.at(-1)}
          </span>
        ))}
      </div>
      <div className="relative flex-1 min-h-0 mt-1">
        <svg viewBox="0 0 200 100" preserveAspectRatio="none" className="w-full h-full">
          {[4, 50, 96].map((v) => (
            <line
              key={v}
              x1={0}
              x2={200}
              y1={v}
              y2={v}
              stroke="#24242E"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {series.map((s, i) => (
            <polyline
              key={s.name}
              fill="none"
              stroke={COLOURS[i]}
              strokeWidth={1.8}
              vectorEffect="non-scaling-stroke"
              points={s.values
                .map((v, n) => `${(n / Math.max(1, s.values.length - 1)) * 200},${y(v)}`)
                .join(' ')}
            />
          ))}
        </svg>
        <span className="absolute left-1 top-0 text-[10px] text-ed-term-dim">
          {+high.toFixed(2)}
        </span>
        <span className="absolute left-1 bottom-0 text-[10px] text-ed-term-dim">
          {+low.toFixed(2)}
        </span>
      </div>
    </div>
  );
}
