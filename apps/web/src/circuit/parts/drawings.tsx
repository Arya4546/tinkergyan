/* eslint-disable react-refresh/only-export-components -- one table of small drawings */
/** drawings.tsx — our own drawings, for parts @wokwi/elements does not have. */
import { useEffect, useRef, type ReactNode } from 'react';
import type { PartState, PropValue } from '../types';
import { BREADBOARDS, PITCH, partDef } from './catalog';

export interface DrawingProps {
  type: string;
  props: Record<string, PropValue>;
  state: PartState | undefined;
}

const Svg = ({ type, children }: { type: string; children: ReactNode }) => {
  const def = partDef(type)!;
  return (
    <svg
      width={def.w}
      height={def.h}
      viewBox={`0 0 ${def.w} ${def.h}`}
      style={{ display: 'block' }}
    >
      {children}
    </svg>
  );
};

const Label = (p: {
  x: number;
  y: number;
  children: ReactNode;
  size?: number;
  fill?: string;
  anchor?: 'start' | 'middle' | 'end';
  bold?: boolean;
}) => (
  <text
    x={p.x}
    y={p.y}
    fontSize={p.size ?? 6}
    fill={p.fill ?? '#fff'}
    textAnchor={p.anchor ?? 'middle'}
    fontFamily="Inter, sans-serif"
    fontWeight={p.bold ? 700 : 500}
  >
    {p.children}
  </text>
);

/** Gold solder pads on every pin, optionally with its name beside it. */
const Pads = ({ type, names }: { type: string; names?: 'above' | 'below' | 'right' | 'left' }) => (
  <>
    {partDef(type)!.pins.map((p) => (
      <g key={p.name}>
        <circle cx={p.x} cy={p.y} r={2.6} fill="#e3b341" stroke="#8a6414" strokeWidth={0.6} />
        {names === 'above' && (
          <Label x={p.x} y={p.y - 5} size={4.2}>
            {p.name}
          </Label>
        )}
        {names === 'below' && (
          <Label x={p.x} y={p.y + 9} size={4.2}>
            {p.name}
          </Label>
        )}
        {names === 'right' && (
          <Label x={p.x + 5} y={p.y + 1.8} size={5} anchor="start">
            {p.name}
          </Label>
        )}
        {names === 'left' && (
          <Label x={p.x - 5} y={p.y + 1.8} size={5} anchor="end">
            {p.name}
          </Label>
        )}
      </g>
    ))}
  </>
);

function Breadboard({ type }: DrawingProps) {
  const s = BREADBOARDS[type]!;
  const def = partDef(type)!;
  const right = s.x0 + (s.cols - 1) * PITCH;
  const rails: [number, string][] = s.rails
    ? [
        [-3, '#e5484d'],
        [-2, '#3b82f6'],
        [13, '#e5484d'],
        [14, '#3b82f6'],
      ]
    : [];
  return (
    <Svg type={type}>
      <rect width={def.w} height={def.h} rx={6} fill="#f4f1ea" stroke="#d6d0c2" />
      <rect x={0} y={s.y0 + PITCH * 4.9} width={def.w} height={PITCH * 1.2} fill="#e4dfd3" />
      {rails.map(([line, colour]) => {
        const y = s.y0 + line * PITCH + (line === -3 || line === 13 ? -5.6 : 5.6);
        return (
          <line
            key={line}
            x1={s.x0 - 4}
            x2={right + 4}
            y1={y}
            y2={y}
            stroke={colour}
            strokeWidth={1}
          />
        );
      })}
      {rails.map(([line, colour]) => (
        <Label key={line} x={8} y={s.y0 + line * PITCH + 3} size={9} fill={colour} bold>
          {line === -3 || line === 13 ? '+' : '−'}
        </Label>
      ))}
      {Array.from({ length: s.cols }, (_, c) => c + 1)
        .filter((c) => c === 1 || c % 5 === 0)
        .map((c) => (
          <g key={c}>
            <Label x={s.x0 + (c - 1) * PITCH} y={s.y0 - 6} size={5} fill="#8b8573">
              {c}
            </Label>
            <Label x={s.x0 + (c - 1) * PITCH} y={s.y0 + 11 * PITCH + 10} size={5} fill="#8b8573">
              {c}
            </Label>
          </g>
        ))}
      {[...'abcdefghij'].map((l, i) => (
        <Label key={l} x={8} y={s.y0 + (i < 5 ? i : i + 2) * PITCH + 2} size={5.5} fill="#8b8573">
          {l}
        </Label>
      ))}
      {/* One path for hundreds of holes keeps big boards fast. */}
      <path
        d={def.pins.map((p) => `M${p.x - 1.7} ${p.y - 1.7}h3.4v3.4h-3.4z`).join('')}
        fill="#3f3b33"
      />
    </Svg>
  );
}

const Legs = ({ type, from }: { type: string; from: number }) => (
  <>
    {partDef(type)!.pins.map((p) => (
      <line key={p.name} x1={p.x} x2={p.x} y1={from} y2={p.y} stroke="#9ca3af" strokeWidth={1.8} />
    ))}
  </>
);

/** Black three-legged package, for transistors and temperature chips. */
const threeLeg = (text: string) =>
  function ThreeLeg({ type }: DrawingProps) {
    return (
      <Svg type={type}>
        <Legs type={type} from={24} />
        <path d="M4 24V12a13 11 0 0 1 26 0v12z" fill="#23262d" stroke="#7c8494" />
        <rect x={4} y={14} width={26} height={12} rx={1.5} fill="#30343d" />
        <Label x={17} y={22} size={6} fill="#d1d5db" bold>
          {text}
        </Label>
        {partDef(type)!.pins.map((p) => (
          <Label key={p.name} x={p.x} y={34} size={4} fill="#6b7280">
            {p.name}
          </Label>
        ))}
      </Svg>
    );
  };

const num = (v: unknown, fallback = 0) => (typeof v === 'number' ? v : fallback);

function Diode({ type }: DrawingProps) {
  return (
    <Svg type={type}>
      <line x1={0} x2={48} y1={7} y2={7} stroke="#9ca3af" strokeWidth={1.8} />
      <rect x={12} y={1.5} width={24} height={11} rx={2} fill="#23262d" stroke="#7c8494" />
      <rect x={29.5} y={1.5} width={3.5} height={11} fill="#d1d5db" />
    </Svg>
  );
}

function Photoresistor({ type, props }: DrawingProps) {
  const light = num(props.light, 50) / 100;
  return (
    <Svg type={type}>
      <Legs type={type} from={24} />
      <circle cx={14} cy={14} r={12.5} fill="#e8c27a" stroke="#a97b2c" />
      <path d="M6 9h16v3.5H7V16h14v3.5H6" fill="none" stroke="#9c3b1b" strokeWidth={1.7} />
      <circle cx={14} cy={14} r={12.5} fill="#fffbe0" opacity={light * 0.45} />
    </Svg>
  );
}

function NeoStrip({ type, state }: DrawingProps) {
  const c = state?.colours as Uint8Array | undefined;
  return (
    <Svg type={type}>
      <rect width={200} height={40} rx={3} fill="#1f2937" />
      {Array.from({ length: 8 }, (_, i) => {
        const [r = 0, g = 0, b = 0] = c ? c.slice(i * 3, i * 3 + 3) : [];
        const lit = r + g + b > 0;
        // LEDs look far brighter than the number suggests.
        const show = (v: number) => Math.round(255 * Math.sqrt(v / 255));
        return (
          <g key={i} transform={`translate(${20 + i * 21.2} 12)`}>
            <rect width={16} height={16} rx={1.5} fill="#f3f4f6" />
            <circle
              cx={8}
              cy={8}
              r={6}
              fill={lit ? `rgb(${show(r)} ${show(g)} ${show(b)})` : '#cbd5e1'}
            />
            {lit && (
              <circle
                cx={8}
                cy={8}
                r={13}
                fill={`rgb(${show(r)} ${show(g)} ${show(b)})`}
                opacity={0.28}
              />
            )}
          </g>
        );
      })}
      <Pads type={type} />
      <Label x={9} y={12.4} size={4.5} anchor="start">
        5V
      </Label>
      <Label x={9} y={21.8} size={4.5} anchor="start">
        IN
      </Label>
      <Label x={9} y={31.4} size={4.5} anchor="start">
        G
      </Label>
    </Svg>
  );
}

function TouchSensor({ type, state }: DrawingProps) {
  const on = state?.active === true;
  return (
    <Svg type={type}>
      <rect width={58} height={62} rx={4} fill="#b4232c" />
      <circle
        cx={29}
        cy={24}
        r={17}
        fill="none"
        stroke="#fff"
        strokeOpacity={0.7}
        strokeWidth={1.4}
      />
      <circle cx={29} cy={24} r={11} fill={on ? '#fde68a' : '#fff'} fillOpacity={on ? 0.9 : 0.18} />
      <Label x={29} y={26} size={6} fill={on ? '#7c2d12' : '#fff'}>
        Touch
      </Label>
      <Pads type={type} names="above" />
    </Svg>
  );
}

function IrSensor({ type, state }: DrawingProps) {
  const on = state?.active === true;
  return (
    <Svg type={type}>
      <rect width={74} height={38} rx={3} fill="#1d4ed8" />
      <rect x={70} y={5} width={16} height={11} rx={5} fill="#e5e7eb" stroke="#9ca3af" />
      <rect x={70} y={22} width={16} height={11} rx={5} fill="#111827" />
      <rect x={32} y={11} width={16} height={16} rx={2} fill="#2563eb" stroke="#93c5fd" />
      <path d="M36 19h8M40 15v8" stroke="#e5e7eb" strokeWidth={2} />
      <circle cx={58} cy={10} r={3} fill={on ? '#4ade80' : '#14532d'} />
      <circle cx={58} cy={28} r={3} fill={state?.power ? '#f87171' : '#7f1d1d'} />
      <Pads type={type} names="right" />
    </Svg>
  );
}

const probe = (colour: string, text: string) =>
  function Probe({ type, props }: DrawingProps) {
    const level = num(props.value, 30) / 100;
    const water = type === 'water-level';
    return (
      <Svg type={type}>
        <rect x={6} y={0} width={46} height={38} rx={4} fill={colour} />
        {water ? (
          <>
            <rect x={6} y={34} width={46} height={92} rx={3} fill={colour} />
            {Array.from({ length: 5 }, (_, i) => (
              <rect key={i} x={12 + i * 7.6} y={44} width={3.6} height={76} fill="#e3b341" />
            ))}
          </>
        ) : (
          <>
            <path d="M8 36h16v78l-8 14-8-14zM34 36h16v78l-8 14-8-14z" fill={colour} />
            <path d="M11 50h10v62l-5 9-5-9zM37 50h10v62l-5 9-5-9z" fill="#e3b341" />
          </>
        )}
        <rect
          x={0}
          y={128 - 84 * level}
          width={58}
          height={84 * level + 2}
          fill="#38bdf8"
          opacity={0.4}
        />
        <Label x={29} y={26} size={6.5} bold>
          {text}
        </Label>
        <Pads type={type} names="below" />
      </Svg>
    );
  };

function DcMotor({ type, state }: DrawingProps) {
  return (
    <Svg type={type}>
      <path d="M3 27.2h14M3 36.8h14" stroke="#9ca3af" strokeWidth={2.4} />
      <rect x={14} y={10} width={58} height={44} rx={8} fill="#cbd5e1" stroke="#64748b" />
      <rect x={14} y={10} width={12} height={44} rx={5} fill="#475569" />
      <Label x={49} y={35} size={8} fill="#334155" bold>
        {state?.rpm ? `${Math.abs(num(state.rpm))}` : 'MOTOR'}
      </Label>
      {!!state?.rpm && (
        <Label x={49} y={43} size={5} fill="#475569">
          rpm {num(state.rpm) > 0 ? '↻' : '↺'}
        </Label>
      )}
      <g transform={`translate(90 32) rotate(${num(state?.angle)})`}>
        <path
          d="M0-19a5 9 0 0 1 0 19 5 9 0 0 1 0-19zM16.5 9.5a5 9 -60 0 1-16.5-9.5 5 9-60 0 1 16.5 9.5zM-16.5 9.5a5 9 60 0 1 16.5-9.5 5 9 60 0 1-16.5 9.5z"
          fill="#f97316"
          stroke="#9a3412"
          strokeWidth={0.8}
        />
        <circle r={4} fill="#334155" />
      </g>
    </Svg>
  );
}

function Stepper({ type, state }: DrawingProps) {
  const coils = (state?.coils as number[] | undefined) ?? [];
  return (
    <Svg type={type}>
      <rect width={92} height={104} rx={4} fill="#15803d" />
      <rect x={38} y={34} width={20} height={42} rx={2} fill="#1f2937" />
      {[0, 1, 2, 3].map((i) => (
        <circle key={i} cx={70} cy={36 + i * 11} r={3} fill={coils[i] ? '#f87171' : '#7f1d1d'} />
      ))}
      <Label x={46} y={16} size={7} bold>
        ULN2003
      </Label>
      <path
        d="M92 44c10 0 6 6 14 6M92 52h14M92 60c10 0 6-6 14-6"
        stroke="#f59e0b"
        strokeWidth={2}
        fill="none"
      />
      <circle cx={146} cy={52} r={41} fill="#cbd5e1" stroke="#64748b" />
      <circle cx={146} cy={52} r={30} fill="#e2e8f0" stroke="#94a3b8" />
      <g transform={`rotate(${num(state?.angle)} 146 52)`}>
        <circle cx={146} cy={52} r={8} fill="#b45309" />
        <path d="M146 52V26" stroke="#b91c1c" strokeWidth={4} strokeLinecap="round" />
      </g>
      <Label x={146} y={88} size={6} fill="#334155">
        {num(state?.angle).toFixed(0)}°
      </Label>
      <Pads type={type} names="right" />
    </Svg>
  );
}

function Relay({ type, state }: DrawingProps) {
  const on = state?.closed === true;
  return (
    <Svg type={type}>
      <rect width={126} height={64} rx={4} fill="#1e3a8a" />
      <rect x={32} y={12} width={54} height={40} rx={2} fill="#2563eb" stroke="#1e40af" />
      <Label x={59} y={29} size={8} bold>
        RELAY
      </Label>
      <Label x={59} y={42} size={7} fill={on ? '#86efac' : '#bfdbfe'} bold>
        {on ? 'ON' : 'OFF'}
      </Label>
      <circle cx={24} cy={10} r={2.6} fill={state?.power ? '#f87171' : '#7f1d1d'} />
      <circle cx={24} cy={54} r={2.6} fill={on ? '#4ade80' : '#14532d'} />
      <path d={`M100 32L112 ${on ? 41.6 : 22.4}`} stroke="#fde68a" strokeWidth={1.8} />
      {partDef(type)!.pins.map((p) => (
        <g key={p.name}>
          <circle cx={p.x} cy={p.y} r={2.6} fill="#e3b341" stroke="#8a6414" strokeWidth={0.6} />
          <Label
            x={p.x < 60 ? p.x + 5 : p.x - 5}
            y={p.y + 1.8}
            size={5}
            anchor={p.x < 60 ? 'start' : 'end'}
          >
            {p.name}
          </Label>
        </g>
      ))}
    </Svg>
  );
}

function MotorDriver({ type, state }: DrawingProps) {
  return (
    <Svg type={type}>
      <rect width={140} height={130} rx={4} fill="#b91c1c" />
      <rect x={38} y={10} width={64} height={34} rx={2} fill="#111827" />
      {Array.from({ length: 7 }, (_, i) => (
        <rect key={i} x={42 + i * 8.4} y={6} width={4} height={30} fill="#374151" />
      ))}
      <rect x={52} y={56} width={36} height={26} rx={2} fill="#1f2937" />
      <Label x={70} y={71} size={7} bold>
        L298N
      </Label>
      <circle cx={24} cy={100} r={3} fill={state?.power ? '#f87171' : '#7f1d1d'} />
      {partDef(type)!.pins.map((p) => (
        <g key={p.name}>
          <circle cx={p.x} cy={p.y} r={2.6} fill="#e3b341" stroke="#8a6414" strokeWidth={0.6} />
          {p.y > 100 ? (
            <Label x={p.x} y={p.y - 6} size={4.4}>
              {p.name}
            </Label>
          ) : (
            <Label
              x={p.x < 70 ? p.x + 5 : p.x - 5}
              y={p.y + 1.8}
              size={5}
              anchor={p.x < 70 ? 'start' : 'end'}
            >
              {p.name}
            </Label>
          )}
        </g>
      ))}
    </Svg>
  );
}

function ShiftRegister({ type }: DrawingProps) {
  return (
    <Svg type={type}>
      {partDef(type)!.pins.map((p) => (
        <rect
          key={p.name}
          x={p.x - 1.6}
          y={p.y > 19 ? 28 : 1.5}
          width={3.2}
          height={8.5}
          fill="#9ca3af"
        />
      ))}
      <rect x={2} y={9} width={82.4} height={20} rx={1.5} fill="#1f2937" />
      <path d="M2 15a4 4 0 0 1 0 8z" fill="#4b5563" />
      {partDef(type)!.pins.map((p) => (
        <Label key={p.name} x={p.x} y={p.y > 19 ? 27 : 14} size={3.4} fill="#cbd5e1">
          {p.name}
        </Label>
      ))}
      <Label x={43} y={21} size={5} fill="#f3f4f6" bold>
        74HC595
      </Label>
    </Svg>
  );
}

/** The curves of each gate, about 14 × 10 px, inputs left and output right. */
const GATE_SHAPES: Record<string, { d: string; bubble?: boolean }> = {
  '74hc08': { d: 'M0 0h6a5 5 0 0 1 0 10H0z' },
  '74hc00': { d: 'M0 0h6a5 5 0 0 1 0 10H0z', bubble: true },
  '74hc32': { d: 'M0 0q7 0 11 5q-4 5 -11 5q3 -5 0 -10z' },
  '74hc02': { d: 'M0 0q7 0 11 5q-4 5 -11 5q3 -5 0 -10z', bubble: true },
  '74hc86': { d: 'M0 0q7 0 11 5q-4 5 -11 5q3 -5 0 -10zM-2 0q3 5 0 10' },
  '74hc04': { d: 'M0 0l10 5l-10 5z', bubble: true },
};

function GateChip({ type }: DrawingProps) {
  const def = partDef(type)!;
  const gate = GATE_SHAPES[type]!;
  return (
    <Svg type={type}>
      {def.pins.map((p) => (
        <rect
          key={p.name}
          x={p.x - 1.6}
          y={p.y > 19 ? 28 : 1.5}
          width={3.2}
          height={8.5}
          fill="#9ca3af"
        />
      ))}
      <rect
        x={2}
        y={8}
        width={72.8}
        height={22}
        rx={1.5}
        fill="#1f2937"
        stroke="#4b5563"
        strokeWidth={0.6}
      />
      <path d="M2 15a4 4 0 0 1 0 8z" fill="#4b5563" />
      {def.pins.map((p) => (
        <Label key={p.name} x={p.x} y={p.y > 19 ? 28.6 : 12.6} size={3.6} fill="#cbd5e1">
          {p.name}
        </Label>
      ))}
      <path
        d={gate.d}
        transform="translate(12 14)"
        fill="none"
        stroke="#fbbf24"
        strokeWidth={1.1}
        strokeLinejoin="round"
      />
      {gate.bubble && (
        <circle
          cx={type === '74hc04' ? 23.4 : 24.4}
          cy={19}
          r={1.4}
          fill="none"
          stroke="#fbbf24"
          strokeWidth={0.9}
        />
      )}
      <Label x={48} y={21} size={5.5} fill="#f3f4f6" bold>
        {type.toUpperCase()}
      </Label>
    </Svg>
  );
}

function Battery9v({ type }: DrawingProps) {
  return (
    <Svg type={type}>
      <rect x={2} y={12} width={60} height={92} rx={5} fill="#1f2937" />
      <rect x={2} y={12} width={60} height={30} rx={5} fill="#f59e0b" />
      <circle cx={22.4} cy={7} r={6} fill="#9ca3af" />
      <circle cx={41.6} cy={7} r={4.6} fill="#d1d5db" />
      <Label x={22.4} y={29} size={14} fill="#1f2937" bold>
        −
      </Label>
      <Label x={41.6} y={29} size={14} fill="#1f2937" bold>
        +
      </Label>
      <Label x={32} y={78} size={20} bold>
        9V
      </Label>
    </Svg>
  );
}

function BatteryAa({ type, props }: DrawingProps) {
  const cells = Number(props.cells) || 4;
  const h = 72 / cells;
  return (
    <Svg type={type}>
      <path d="M3 37.2h12" stroke="#6b7280" strokeWidth={2.4} />
      <path d="M3 46.8h12" stroke="#ef4444" strokeWidth={2.4} />
      <rect x={12} width={138} height={84} rx={5} fill="#374151" />
      {Array.from({ length: cells }, (_, i) => {
        const size = Math.min(h - 3, 26);
        const y = 6 + i * h + (h - size) / 2;
        return (
          <g key={i} transform={i % 2 ? `rotate(180 81 ${y + size / 2})` : undefined}>
            <rect x={22} y={y} width={112} height={size} rx={3} fill="#0f766e" />
            <rect x={104} y={y} width={30} height={size} rx={3} fill="#d97706" />
            <rect x={134} y={y + size / 2 - 3} width={5} height={6} fill="#d1d5db" />
          </g>
        );
      })}
      <Label x={16} y={33} size={9} bold>
        −
      </Label>
      <Label x={16} y={57} size={9} bold>
        +
      </Label>
      <Label x={81} y={45.5} size={11} bold>
        {(cells * 1.5).toFixed(1)} V
      </Label>
    </Svg>
  );
}

function BatteryCoin({ type }: DrawingProps) {
  return (
    <Svg type={type}>
      <Legs type={type} from={52} />
      <circle cx={31} cy={31} r={30} fill="#d1d5db" stroke="#6b7280" />
      <circle cx={31} cy={31} r={24} fill="#e5e7eb" stroke="#9ca3af" />
      <Label x={31} y={30} size={12} fill="#374151" bold>
        3V
      </Label>
      <Label x={31} y={41} size={6} fill="#6b7280">
        CR2032
      </Label>
      <Label x={20} y={67} size={8} fill="#6b7280" bold>
        −
      </Label>
      <Label x={42} y={67} size={8} fill="#e5484d" bold>
        +
      </Label>
    </Svg>
  );
}

const UF: Record<string, string> = { '0.001': '102', '0.01': '103', '0.1': '104', '1': '105' };

/** Ceramic disc, printed with the usual three-digit code. */
function Capacitor({ type, props }: DrawingProps) {
  return (
    <Svg type={type}>
      <path d="M11 20L6.4 28V37M21 20L25.6 28V37" stroke="#9ca3af" strokeWidth={1.8} fill="none" />
      <circle cx={16} cy={13} r={12} fill="#d98f3d" stroke="#8a5417" />
      <Label x={16} y={15.6} size={7} fill="#3b2408" bold>
        {UF[String(props.uf)] ?? ''}
      </Label>
    </Svg>
  );
}

function CapacitorPolar({ type, props }: DrawingProps) {
  return (
    <Svg type={type}>
      <Legs type={type} from={40} />
      <rect x={3} y={2} width={28} height={42} rx={4} fill="#1e3a5f" stroke="#7c8494" />
      <rect x={23} y={2.5} width={7.5} height={41} rx={3} fill="#cbd5e1" />
      <Label x={26.8} y={26} size={10} fill="#1e3a5f" bold>
        −
      </Label>
      <Label x={13} y={22} size={7.5} bold>
        {String(props.uf)}
      </Label>
      <Label x={13} y={30} size={6}>
        µF
      </Label>
    </Svg>
  );
}

const TRACE = ['#facc15', '#22d3ee'];

function Oscilloscope({ type, props, state }: DrawingProps) {
  const volts = num(props.volts, 1);
  const time = num(props.time, 2);
  // The screen: 10 squares of 20 px across and 7 down, 0 V one square up.
  const [x0, y0, unit] = [12, 40, 20];
  const zero = y0 + 6 * unit;
  const path = (line: unknown) => {
    const n = Array.isArray(line) ? (line as number[]) : [];
    let d = '';
    for (let i = 0; i + 1 < n.length; i += 2) {
      const y = Math.min(y0 + 7 * unit, Math.max(y0, zero - (n[i + 1]! / volts) * unit));
      d += `${i ? 'L' : 'M'}${(x0 + n[i]! * 10 * unit).toFixed(1)} ${y.toFixed(1)}`;
    }
    return d;
  };
  const hz = num(state?.hz);
  return (
    <Svg type={type}>
      <rect y={18} width={250} height={172} rx={8} fill="#334155" stroke="#64748b" />
      <rect x={x0} y={y0} width={200} height={140} fill="#04130c" />
      <path
        d={
          Array.from({ length: 9 }, (_, i) => `M${x0 + (i + 1) * unit} ${y0}v140`).join('') +
          Array.from({ length: 6 }, (_, i) => `M${x0} ${y0 + (i + 1) * unit}h200`).join('')
        }
        stroke="#14532d"
        strokeWidth={0.6}
      />
      <path d={`M${x0} ${zero}h200`} stroke="#3f8f5f" strokeWidth={0.9} />
      <Label x={x0 + 3} y={zero - 2} size={6} fill="#86c79d" anchor="start">
        0 V
      </Label>
      {[state?.ch2, state?.ch1].map((line, i) => (
        <path
          key={i}
          d={path(line)}
          fill="none"
          stroke={TRACE[1 - i]}
          strokeWidth={1.4}
          strokeLinejoin="round"
        />
      ))}
      {state && (
        <Label x={x0 + 197} y={y0 + 9} size={7} fill="#e2e8f0" anchor="end">
          {`${num(state.min)} to ${num(state.max)} V${hz > 0 ? ` · ${hz >= 1000 ? `${(hz / 1000).toFixed(2)} kHz` : `${hz} Hz`}` : ''}`}
        </Label>
      )}
      <Label x={231} y={58} size={6}>
        TIME
      </Label>
      <Label x={231} y={68} size={7.5} bold>
        {time >= 100 ? `${time / 1000} s` : `${time} ms`}
      </Label>
      <Label x={231} y={90} size={6}>
        VOLTS
      </Label>
      <Label x={231} y={100} size={7.5} bold>
        {`${volts} V`}
      </Label>
      {partDef(type)!.pins.map((p, i) => (
        <g key={p.name}>
          <path
            d={`M${p.x} 3V22`}
            stroke={TRACE[i] ?? '#94a3b8'}
            strokeWidth={3.4}
            strokeLinecap="round"
          />
          <Label x={p.x} y={34} size={7} fill={TRACE[i] ?? '#e2e8f0'} bold>
            {p.name}
          </Label>
        </g>
      ))}
    </Svg>
  );
}

function Multimeter({ type, props, state }: DrawingProps) {
  const text = typeof state?.text === 'string' ? state.text : props.mode === 'current' ? 'mA' : 'V';
  return (
    <Svg type={type}>
      <rect width={96} height={70} rx={7} fill="#f59e0b" />
      <rect x={7} y={8} width={82} height={36} rx={3} fill="#d9e6c8" stroke="#92400e" />
      <text
        x={84}
        y={33}
        fontSize={16}
        fontFamily="'JetBrains Mono', monospace"
        fontWeight={700}
        textAnchor="end"
        fill="#1f2937"
      >
        {text}
      </text>
      <path d="M38.4 60v15" stroke="#1f2937" strokeWidth={4} />
      <path d="M57.6 60v15" stroke="#dc2626" strokeWidth={4} />
      <Label x={29} y={62} size={9} fill="#1f2937" bold>
        −
      </Label>
      <Label x={67} y={62} size={9} fill="#1f2937" bold>
        +
      </Label>
    </Svg>
  );
}

function Oled({ type, state }: DrawingProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const pixels = state?.pixels as Uint8Array | undefined;
  const on = state?.on === true;
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    const image = ctx.createImageData(128, 64);
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 128; x++) {
        const lit = on && pixels && (pixels[(y >> 3) * 128 + x]! >> (y & 7)) & 1;
        const i = (y * 128 + x) * 4;
        image.data.set(lit ? [170, 230, 255, 255] : [4, 8, 14, 255], i);
      }
    }
    ctx.putImageData(image, 0, 0);
  }, [pixels, on]);
  return (
    <>
      <Svg type={type}>
        <rect width={144} height={112} rx={5} fill="#1e3a5f" />
        <rect x={5} y={24} width={134} height={74} rx={2} fill="#05080d" />
        <Pads type={type} names="below" />
      </Svg>
      <canvas
        ref={canvas}
        width={128}
        height={64}
        style={{
          position: 'absolute',
          left: 8,
          top: 29,
          width: 128,
          height: 64,
          imageRendering: 'pixelated',
        }}
      />
    </>
  );
}

function Note({ props }: DrawingProps) {
  return (
    <div
      style={{ width: 140, minHeight: 44 }}
      className="rounded-md bg-amber-100 border border-amber-300 px-2 py-1.5 text-[11px] leading-snug text-amber-950 whitespace-pre-wrap break-words shadow-sm"
    >
      {String(props.text ?? '')}
    </div>
  );
}

export const DRAWINGS: Record<string, (p: DrawingProps) => ReactNode> = {
  breadboard: Breadboard,
  'breadboard-mini': Breadboard,
  'breadboard-full': Breadboard,
  diode: Diode,
  npn: threeLeg('NPN'),
  tmp36: threeLeg('TMP'),
  lm35: threeLeg('LM35'),
  photoresistor: Photoresistor,
  'neopixel-strip': NeoStrip,
  'touch-sensor': TouchSensor,
  'ir-sensor': IrSensor,
  'soil-moisture': probe('#334155', 'SOIL'),
  'water-level': probe('#b91c1c', 'WATER'),
  'dc-motor': DcMotor,
  stepper: Stepper,
  relay: Relay,
  'motor-driver': MotorDriver,
  '74hc595': ShiftRegister,
  ...Object.fromEntries(Object.keys(GATE_SHAPES).map((type) => [type, GateChip])),
  'battery-9v': Battery9v,
  'battery-aa': BatteryAa,
  'battery-coin': BatteryCoin,
  multimeter: Multimeter,
  capacitor: Capacitor,
  'capacitor-polar': CapacitorPolar,
  oscilloscope: Oscilloscope,
  oled: Oled,
  note: Note,
};
