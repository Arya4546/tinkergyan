/** Inspector.tsx — settings and live controls for whatever is selected. */
import { useCallback, useState, useSyncExternalStore } from 'react';
import { Copy, RotateCw, Spline, Trash2, X } from 'lucide-react';
import { partDef, type ControlDef, type PropDef } from '../parts/catalog';
import { partState, touch, useSession, watchPart } from '../session';
import { WIRE_COLOURS, propsOf, useCircuit } from '../store';
import type { CircuitPart, CircuitWire, PropValue } from '../types';

const field =
  'h-9 px-2.5 rounded-lg border border-ed-line bg-ed-well text-sm text-ed-hi outline-none focus:ring-2 focus:ring-ed-accent/40';
const action =
  'flex items-center gap-1.5 h-9 px-2.5 rounded-lg text-xs font-semibold text-ed-mid hover:text-ed-hi hover:bg-ed-well transition-colors';

/** Hidden while something is dragged, so it never covers where that is going. */
const panel =
  'peer-data-[dragging]:opacity-0 peer-data-[dragging]:pointer-events-none absolute z-10 top-3 max-md:left-3 max-md:right-3 max-md:w-auto max-md:top-auto max-md:bottom-3 rounded-2xl border border-ed-line bg-ed-raised shadow-lg';

/** A flat bar, not a box: a wire can pass anywhere and has to stay in sight. */
function WireBar({ wire, onDelete }: { wire: CircuitWire; onDelete: () => void }) {
  const change = (part: Partial<CircuitWire>) => {
    const { doc, commit } = useCircuit.getState();
    commit({ ...doc, wires: doc.wires.map((w) => (w.id === wire.id ? { ...w, ...part } : w)) });
  };
  return (
    <aside
      data-testid="inspector"
      aria-label="Wire"
      className={`${panel} right-3 max-w-[calc(100%-24px)] px-3 py-2`}
    >
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Wire colour">
          {WIRE_COLOURS.map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={wire.color === c}
              aria-label={c}
              onClick={() => change({ color: c })}
              className={`w-6 h-6 max-md:w-8 max-md:h-8 rounded-full border-2 ${wire.color === c ? 'border-ed-accent ring-2 ring-ed-accent/40' : 'border-ed-line'}`}
              style={{ background: c }}
            />
          ))}
        </div>
        {wire.points.length > 0 && (
          <button type="button" className={action} onClick={() => change({ points: [] })}>
            <Spline size={14} /> Remove bends
          </button>
        )}
        <button type="button" className={`${action} hover:!text-red-500`} onClick={onDelete}>
          <Trash2 size={14} /> Delete
        </button>
        <button
          type="button"
          onClick={() => useCircuit.getState().select({})}
          aria-label="Close"
          className="p-1.5 ml-auto text-ed-lo hover:text-ed-hi"
        >
          <X size={15} />
        </button>
      </div>
      <p className="text-xs text-ed-mid mt-0.5">
        Drag the wire to bend it.
        {wire.points.length > 0 && ' Double-click a white dot to remove that bend.'}
      </p>
    </aside>
  );
}

export function Inspector(p: {
  onRotate: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const doc = useCircuit((s) => s.doc);
  const selection = useCircuit((s) => s.selection);
  const select = useCircuit((s) => s.select);
  const running = useSession((s) => s.status) !== 'idle';

  const count = selection.parts.length + selection.wires.length;
  if (count === 0) return null;
  const part = count === 1 ? doc.parts.find((q) => q.id === selection.parts[0]) : undefined;
  const wire = count === 1 ? doc.wires.find((q) => q.id === selection.wires[0]) : undefined;
  const def = part && partDef(part.type);
  const hasFiles = part?.type === 'sd-card';
  if (running && !def?.controls.length && !hasFiles) return null;

  if (wire) return <WireBar key={wire.id} wire={wire} onDelete={p.onDelete} />;

  return (
    <aside
      data-testid="inspector"
      className={`${panel} right-3 w-64 max-h-[calc(100%-24px)] max-md:max-h-[45%] overflow-y-auto p-3.5`}
    >
      <div className="flex items-start gap-2">
        <h3 className="flex-1 text-sm font-bold text-ed-hi">
          {def?.name ?? `${count} things selected`}
        </h3>
        <button
          type="button"
          onClick={() => select({})}
          aria-label="Close"
          className="p-1 -m-1 text-ed-lo hover:text-ed-hi"
        >
          <X size={15} />
        </button>
      </div>
      {def && !running && <p className="text-xs leading-relaxed text-ed-mid mt-1">{def.about}</p>}

      {part && def && !running && def.props.length > 0 && (
        <div className="flex flex-col gap-2.5 mt-3">
          {def.props.map((d) => (
            <PropField key={`${part.id}.${d.name}`} part={part} def={d} />
          ))}
        </div>
      )}
      {part && def && def.controls.length > 0 && (
        <div className="flex flex-col gap-3 mt-3">
          {def.controls.map((c) => (
            <Control key={`${part.id}.${c.name}`} part={part} def={c} running={running} />
          ))}
        </div>
      )}

      {running && part && hasFiles && <CardFiles id={part.id} />}

      {!running && (
        <div className="flex flex-wrap -mx-1 mt-3 pt-2 border-t border-ed-line">
          {selection.parts.length > 0 && (
            <button type="button" className={action} onClick={p.onRotate}>
              <RotateCw size={14} /> Rotate
            </button>
          )}
          {selection.parts.length > 0 && (
            <button type="button" className={action} onClick={p.onDuplicate}>
              <Copy size={14} /> Copy
            </button>
          )}
          <button type="button" className={`${action} hover:!text-red-500`} onClick={p.onDelete}>
            <Trash2 size={14} /> Delete
          </button>
        </div>
      )}
    </aside>
  );
}

/** What the sketch has saved on the SD card so far. */
function CardFiles({ id }: { id: string }) {
  const state = useSyncExternalStore(
    useCallback((fn: () => void) => watchPart(id, fn), [id]),
    () => partState(id),
  );
  const files = JSON.parse(String(state?.files ?? '[]')) as {
    name: string;
    size: number;
    text: string;
  }[];
  if (files.length === 0) return <p className="text-xs text-ed-mid mt-2">The card is empty.</p>;
  return (
    <div className="flex flex-col gap-2 mt-3" data-testid="card-files">
      {files.map((f) => (
        <details key={f.name} open={files.length < 3}>
          <summary className="cursor-pointer text-xs font-bold text-ed-hi">
            {f.name} <span className="font-normal text-ed-mid">({f.size} bytes)</span>
          </summary>
          <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-ed-well p-2 text-[11px] text-ed-hi">
            {f.text}
            {f.size > 1500 && '…'}
          </pre>
        </details>
      ))}
    </div>
  );
}

function PropField({ part, def }: { part: CircuitPart; def: PropDef }) {
  const setProp = useCircuit((s) => s.setProp);
  const value = propsOf(part)[def.name];
  const save = (v: PropValue) => setProp(part.id, def.name, v);
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs font-semibold text-ed-mid">{def.label}</span>
      {def.kind === 'select' ? (
        <select
          className={field}
          value={String(value)}
          onChange={(e) =>
            save(
              def.options.find((o) => String(o.value) === e.target.value)?.value ?? e.target.value,
            )
          }
        >
          {def.options.map((o) => (
            <option key={o.value} value={String(o.value)}>
              {o.label}
            </option>
          ))}
        </select>
      ) : def.kind === 'ohms' ? (
        <OhmsField value={Number(value)} onSave={save} />
      ) : def.kind === 'text' ? (
        <textarea
          rows={3}
          maxLength={300}
          className={`${field} h-auto py-2`}
          value={String(value ?? '')}
          onChange={(e) => save(e.target.value)}
        />
      ) : (
        <span className="flex items-center gap-2">
          <NumberField value={Number(value)} min={def.min} max={def.max} onSave={save} />
          <span className="text-xs text-ed-mid">{def.unit}</span>
        </span>
      )}
    </label>
  );
}

/** Keeps what is being typed, and only saves numbers that make sense. */
function NumberField(p: { value: number; min: number; max: number; onSave: (v: number) => void }) {
  const [text, setText] = useState(String(p.value));
  // Follow changes from outside (undo, a quick button) without fighting the typist.
  const [seen, setSeen] = useState(p.value);
  if (p.value !== seen) {
    setSeen(p.value);
    if (Number(text) !== p.value) setText(String(p.value));
  }
  return (
    <input
      inputMode="decimal"
      className={`${field} w-24`}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        const n = parseFloat(e.target.value);
        if (Number.isFinite(n) && n >= p.min && n <= p.max) p.onSave(n);
      }}
      onBlur={() => setText(String(p.value))}
    />
  );
}

const UNITS = [
  { label: 'Ω', k: 1 },
  { label: 'kΩ', k: 1000 },
  { label: 'MΩ', k: 1_000_000 },
];

function OhmsField({ value, onSave }: { value: number; onSave: (v: number) => void }) {
  const [unit, setUnit] = useState(() => (value >= 1e6 ? 2 : value >= 1000 ? 1 : 0));
  const k = UNITS[unit]!.k;
  return (
    <>
      <span className="flex gap-2">
        <NumberField
          value={value / k}
          min={1 / k}
          max={10_000_000 / k}
          onSave={(v) => onSave(v * k)}
        />
        <select
          aria-label="Unit"
          className={field}
          value={unit}
          onChange={(e) => {
            const next = Number(e.target.value);
            // "220" with the unit changed to kΩ means 220 kΩ.
            onSave(Math.min(10_000_000, (value / k) * UNITS[next]!.k));
            setUnit(next);
          }}
        >
          {UNITS.map((u, i) => (
            <option key={u.label} value={i}>
              {u.label}
            </option>
          ))}
        </select>
      </span>
      <span className="flex flex-wrap gap-1 mt-0.5">
        {[220, 330, 1000, 4700, 10_000].map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => {
              onSave(v);
              setUnit(v >= 1000 ? 1 : 0);
            }}
            className="px-2 h-6 rounded-md bg-ed-well border border-ed-line text-[11px] font-semibold text-ed-mid hover:text-ed-hi"
          >
            {v >= 1000 ? `${v / 1000} kΩ` : `${v} Ω`}
          </button>
        ))}
      </span>
    </>
  );
}

function Control({ part, def, running }: { part: CircuitPart; def: ControlDef; running: boolean }) {
  const setProp = useCircuit((s) => s.setProp);
  const value = propsOf(part)[def.name];
  if (def.kind === 'button') {
    if (!running) return null;
    return (
      <button
        type="button"
        onClick={() => touch(part.id, def.name, true)}
        className="h-10 rounded-xl bg-ed-accent text-white text-sm font-bold active:scale-95 transition-transform"
      >
        {def.label}
      </button>
    );
  }
  const change = (v: number) => {
    setProp(part.id, def.name, v);
    if (running) touch(part.id, def.name, v);
  };
  if (def.kind === 'toggle') {
    return (
      <label className="flex items-center justify-between gap-2 text-sm font-semibold text-ed-hi">
        {def.label}
        <input
          type="checkbox"
          className="w-5 h-5 accent-[var(--ed-accent)]"
          checked={Number(value ?? 0) > 0}
          onChange={(e) => change(e.target.checked ? 1 : 0)}
        />
      </label>
    );
  }
  const shown = Number(value ?? 0);
  return (
    <label className="flex flex-col gap-1.5">
      <span className="flex justify-between text-xs font-semibold text-ed-mid">
        {def.label}
        <output className="text-ed-hi tabular-nums">
          {shown} {def.unit}
        </output>
      </span>
      <input
        type="range"
        min={def.min}
        max={def.max}
        step={def.step ?? 1}
        value={shown}
        onChange={(e) => change(Number(e.target.value))}
        className="w-full accent-[var(--ed-accent)]"
      />
    </label>
  );
}
