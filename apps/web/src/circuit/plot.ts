/** plot.ts — finds the numbers in Serial output, for the plotter. */
export interface Series {
  name: string;
  values: number[];
}
const POINTS = 200;
const MAX_SERIES = 6;

/**
 * One line = one point. Understands "512", "12,34", "temp:21.5 hum:60" and
 * "cm=50". The last line is skipped while it is still arriving.
 */
export function readSeries(serial: string): Series[] {
  const lines = serial.split('\n');
  lines.pop();
  const rows = lines.slice(-POINTS * 2).flatMap((line) => {
    const row: [string, number][] = [];
    for (const m of line.matchAll(/([A-Za-z_][\w ]*?)?\s*[:=]?\s*(-?\d+(?:\.\d+)?)(?![\w.])/g)) {
      row.push([m[1]?.trim() || `Value ${row.length + 1}`, Number(m[2])]);
    }
    return row.length ? [row] : [];
  });
  const series = new Map<string, number[]>();
  for (const row of rows.slice(-POINTS)) {
    for (const [name, value] of row) {
      const list = series.get(name);
      if (list) list.push(value);
      else if (series.size < MAX_SERIES) series.set(name, [value]);
    }
  }
  return [...series].map(([name, values]) => ({ name, values }));
}
