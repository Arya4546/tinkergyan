/** A circuit as it is saved in the project (blockState.circuit). */
export type PropValue = string | number | boolean;

export interface CircuitPart {
  id: string;
  type: string;
  /** Top-left corner of the unrotated part, in canvas pixels (0.1 inch = 9.6). */
  x: number;
  y: number;
  /** 0, 90, 180 or 270 degrees, around the part's centre. */
  rotation: number;
  props: Record<string, PropValue>;
}

export interface PinRef {
  part: string;
  pin: string;
}

export interface CircuitWire {
  id: string;
  from: PinRef;
  to: PinRef;
  color: string;
  /** Corners between the two ends. */
  points: [number, number][];
}

export interface CircuitDoc {
  version: 1;
  parts: CircuitPart[];
  wires: CircuitWire[];
}

export const pinKey = (part: string, pin: string) => `${part}:${pin}`;

/** What the engine needs: no positions, only what is connected to what. */
export interface SimInput {
  parts: { id: string; type: string; props: Record<string, PropValue> }[];
  /** pinKey → net number. Pins that touch share a number. */
  nets: Record<string, number>;
  /** Intel HEX of the student's sketch; absent when there is no Arduino. */
  hex?: string;
}

export type PartState = Record<string, number | string | boolean | number[] | Uint8Array>;

export interface SimWarning {
  /** Same key = same problem, reported once per run. */
  key: string;
  level: 'info' | 'warning' | 'danger';
  message: string;
  part?: string;
}

/** Messages from the page to the simulation thread. */
export type ToWorker =
  | { type: 'start'; input: SimInput }
  | { type: 'input'; part: string; name: string; value: number | string | boolean }
  | { type: 'serial'; text: string }
  | { type: 'pause'; paused: boolean }
  | { type: 'rate'; rate: number }
  | { type: 'probe'; net: number | null }
  | { type: 'reset' };

/** Messages from the simulation thread to the page. */
export type FromWorker =
  | {
      type: 'frame';
      states: Record<string, PartState>;
      timeMs: number;
      speed: number;
      volts?: number;
    }
  | { type: 'serial'; text: string }
  | { type: 'warning'; warning: SimWarning }
  | { type: 'error'; message: string };
