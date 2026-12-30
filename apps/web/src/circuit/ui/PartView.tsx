/** PartView.tsx — draws one part and passes on what the student does to it. */
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type ComponentType,
  type CSSProperties,
} from 'react';
import '@wokwi/elements';
import { fontA00 } from '@wokwi/elements/dist/esm/lcd1602-font-a00';
import { partDef } from '../parts/catalog';
import { DRAWINGS } from '../parts/drawings';
import { partState, touch, watchPart } from '../session';
import { propsOf, useCircuit } from '../store';
import type { CircuitPart, PartState, PropValue } from '../types';

/** The wokwi drawings are custom elements: plain objects with settable fields. */
type El = HTMLElement & Record<string, unknown>;

const LED_HEX: Record<string, string> = {
  red: '#ff3b30',
  orange: '#ff9500',
  yellow: '#ffd60a',
  green: '#30d158',
  blue: '#3b82f6',
  white: '#ffffff',
  purple: '#bf5af2',
};

const reverse5 = (v: number) =>
  ((v & 1) << 4) | ((v & 2) << 2) | (v & 4) | ((v & 8) >> 2) | ((v & 16) >> 4);

function lcdFont(cg: Uint8Array): Uint8Array {
  const font = fontA00.slice();
  // Characters 0–7 (repeated at 8–15) are the student's own.
  for (let i = 0; i < 128; i++) font[i] = reverse5(cg[i & 63]!);
  return font;
}

/** What a part looks like, from its settings and its running state. */
function paint(type: string, el: El, props: Record<string, PropValue>, s: PartState | undefined) {
  const on = (v: unknown) => v === true;
  const n = (v: unknown) => (typeof v === 'number' ? v : 0);
  switch (type) {
    case 'uno':
    case 'nano':
    case 'mega':
      Object.assign(el, { ledPower: !!s, led13: on(s?.led13), ledTX: on(s?.tx), ledRX: on(s?.rx) });
      break;
    case 'led':
      Object.assign(el, {
        color: LED_HEX[String(props.color)] ?? props.color,
        value: n(s?.brightness) > 0,
        brightness: n(s?.brightness),
      });
      break;
    case 'rgb-led':
      Object.assign(el, { ledRed: n(s?.r), ledGreen: n(s?.g), ledBlue: n(s?.b) });
      break;
    case 'resistor':
      el.value = String(props.ohms);
      break;
    case 'pushbutton':
      el.color = props.color;
      break;
    case 'potentiometer':
    case 'slide-pot':
      Object.assign(el, { min: 0, max: 100, step: 1, value: Number(props.value) });
      break;
    case 'slide-switch':
      el.value = Number(props.value);
      break;
    case 'lcd1602':
    case 'lcd1602-i2c':
    case 'lcd2004':
    case 'lcd2004-i2c': {
      el.pins = type.endsWith('i2c') ? 'i2c' : 'full';
      const cells = type.startsWith('lcd2004') ? 80 : 32;
      Object.assign(el, {
        characters: s?.chars ?? new Uint8Array(cells).fill(32),
        backlight: on(s?.backlight),
        cursor: on(s?.cursor),
        blink: on(s?.blink),
        cursorX: n(s?.cursorX),
        cursorY: n(s?.cursorY),
        font: s ? lcdFont(s.cg as Uint8Array) : fontA00,
      });
      break;
    }
    case '7segment':
    case '7segment-4':
      Object.assign(el, {
        digits: type === '7segment' ? 1 : 4,
        values: s?.values ?? [],
        color: 'red',
      });
      break;
    case 'led-bar':
      Object.assign(el, { values: s?.values ?? [], color: props.color });
      break;
    case 'neopixel': {
      const [r = 0, g = 0, b = 0] = (s?.colours as Uint8Array | undefined) ?? [];
      Object.assign(el, { r: r / 255, g: g / 255, b: b / 255 });
      break;
    }
    case 'neopixel-ring':
    case 'neopixel-matrix': {
      const matrix = type === 'neopixel-matrix';
      if (!matrix) el.pixels = 16;
      const c = s?.colours as Uint8Array | undefined;
      const set = el.setPixel as (...a: unknown[]) => void;
      const soft = (v = 0) => Math.sqrt(v / 255);
      // The pixels exist only after the element has drawn itself once.
      void (el.updateComplete as Promise<unknown>).then(() => {
        for (let i = 0; i < (matrix ? 64 : 16); i++) {
          const colour = { r: soft(c?.[i * 3]), g: soft(c?.[i * 3 + 1]), b: soft(c?.[i * 3 + 2]) };
          if (matrix) set.call(el, i >> 3, i & 7, colour);
          else set.call(el, i, colour);
        }
      });
      break;
    }
    case 'dht11':
      // The drawing is shared with the DHT22 and has that name printed on it.
      void (el.updateComplete as Promise<unknown>).then(() => {
        for (const t of el.shadowRoot?.querySelectorAll('text, tspan') ?? []) {
          if (t.childElementCount === 0 && t.textContent?.trim() === 'DHT22')
            t.textContent = 'DHT11';
        }
      });
      break;
    case 'servo':
      el.angle = s ? n(s.angle) : 90;
      break;
    case 'buzzer':
      el.hasSignal = n(s?.frequency) > 0;
      break;
    case 'keypad':
      Object.assign(el, { columns: '4', connector: true });
      break;
    case 'light-module':
      Object.assign(el, { ledPower: on(s?.power), ledDO: on(s?.active) });
      break;
    case 'gas-sensor':
      Object.assign(el, { ledPower: on(s?.power), ledD0: on(s?.active) });
      break;
    case 'flame-sensor':
    case 'sound-sensor':
      Object.assign(el, { ledPower: on(s?.power), ledSignal: on(s?.active) });
      break;
  }
}

/** Things students do directly on the drawing while the circuit runs. */
function listen(id: string, type: string, el: El): () => void {
  const off: (() => void)[] = [];
  const on = (event: string, fn: (e: CustomEvent) => void) => {
    el.addEventListener(event, fn as EventListener);
    off.push(() => el.removeEventListener(event, fn as EventListener));
  };
  const save = (name: string, value: PropValue) => {
    useCircuit.getState().setProp(id, name, value);
    touch(id, name, value);
  };
  switch (type) {
    case 'uno':
    case 'nano':
    case 'mega':
      on('button-press', () => touch(id, 'reset', true));
      break;
    case 'pushbutton':
    case 'rotary-encoder':
    case 'joystick':
      on('button-press', () => touch(id, 'press', true));
      on('button-release', () => touch(id, 'press', false));
      on('rotate-cw', () => touch(id, 'turn', 1));
      on('rotate-ccw', () => touch(id, 'turn', -1));
      if (type === 'joystick') {
        on('input', () => {
          // The drawing counts left as positive; analogRead should grow to the right.
          touch(id, 'x', -(el.xValue as number));
          touch(id, 'y', el.yValue as number);
        });
      }
      break;
    case 'potentiometer':
    case 'slide-pot':
    case 'slide-switch':
      on('input', (e) => save('value', Number(e.detail)));
      break;
    case 'keypad':
    case 'ir-remote':
      on('button-press', (e) => touch(id, (e.detail as { key: string }).key, true));
      on('button-release', (e) => touch(id, (e.detail as { key: string }).key, false));
      break;
    case 'dip-switch':
      on('switch-change', (e) => {
        const i = e.detail as unknown as number;
        touch(id, String(i), !!(el.values as number[])[i]);
      });
      break;
  }
  return () => off.forEach((fn) => fn());
}

interface Props {
  part: CircuitPart;
  running: boolean;
}

export const PartView = memo(function PartView({ part, running }: Props) {
  const { id, type } = part;
  const def = partDef(type)!;
  const ref = useRef<El | null>(null);
  const state = useSyncExternalStore(
    useCallback((fn: () => void) => watchPart(id, fn), [id]),
    () => partState(id),
  );
  const props = propsOf(part);

  useLayoutEffect(() => {
    if (ref.current) paint(type, ref.current, props, state);
  });
  useEffect(() => {
    if (!running || !ref.current) return undefined;
    return listen(id, type, ref.current);
  }, [id, type, running]);
  useEffect(() => {
    const el = ref.current;
    if (running || !el) return;
    // Stopped: let go of anything that was being held.
    if (type === 'pushbutton' || type === 'joystick') el.pressed = false;
    if (type === 'dip-switch') el.values = [0, 0, 0, 0, 0, 0, 0, 0];
  }, [running, type]);

  const attach = useCallback((el: El | null) => {
    ref.current = el;
  }, []);

  const Drawing = DRAWINGS[type];
  // Without line height 0, drawings lower than a line of text slip off their pins.
  // A custom element: React only needs to create it, paint() does the rest.
  const Tag = `wokwi-${def.tag}` as unknown as ComponentType<{
    ref: (el: El | null) => void;
    style: CSSProperties;
  }>;
  const press =
    running && type === 'touch-sensor'
      ? {
          onPointerDown: () => touch(id, 'value', 1),
          onPointerUp: () => touch(id, 'value', 0),
          onPointerLeave: () => touch(id, 'value', 0),
        }
      : running && type === 'pir'
        ? { onPointerDown: () => touch(id, 'motion', true) }
        : {};

  return (
    <div
      data-part={id}
      {...press}
      style={{
        position: 'absolute',
        left: part.x,
        top: part.y,
        width: def.w,
        height: def.h,
        transform: part.rotation ? `rotate(${part.rotation}deg)` : undefined,
        filter: type === 'dht11' ? 'sepia(1) saturate(6) hue-rotate(165deg)' : undefined,
        pointerEvents: running ? 'auto' : 'none',
      }}
    >
      {Drawing ? (
        <Drawing type={type} props={props} state={state} />
      ) : (
        <Tag ref={attach} style={{ display: 'block', lineHeight: 0 }} />
      )}
      {(type === 'ir-remote' || type === 'rtc') &&
        typeof state?.text === 'string' &&
        state.text && (
          <span className="absolute left-1/2 -translate-x-1/2 top-full mt-1.5 whitespace-nowrap rounded-md bg-ed-raised border border-ed-line px-2 py-0.5 text-xs font-bold text-ed-hi">
            {state.text}
          </span>
        )}
      {state?.burnt === true && (
        <span
          style={{ position: 'absolute', left: 4, top: -6, fontSize: 26, pointerEvents: 'none' }}
          role="img"
          aria-label="Burnt out"
        >
          💥
        </span>
      )}
    </div>
  );
});
