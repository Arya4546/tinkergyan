import { useEffect, useRef } from 'react';
import { Cpu, CircleDot, Camera } from 'lucide-react';
import { useArduinoSimStore, type OledSimState } from '../../../stores/arduino-sim.store';
import { useEditorStore } from '../../../stores/editor.store';
import { getBoardLabel } from '../../../lib/boards';

function OledPreview({ oled }: { oled: OledSimState }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const bg = oled.inverted ? '#6ee7f9' : '#050b14';
    const fg = oled.inverted ? '#050b14' : '#6ee7f9';
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, oled.width, oled.height);
    ctx.fillStyle = fg;
    ctx.strokeStyle = fg;
    ctx.textBaseline = 'top';

    for (const item of oled.items) {
      if (item.kind === 'text') {
        const px = 8 * item.size;
        ctx.font = `bold ${px}px monospace`;
        ctx.fillText(item.text, item.x, item.y);
      } else if (item.kind === 'rect') {
        if (item.fill) ctx.fillRect(item.x, item.y, item.w, item.h);
        else ctx.strokeRect(item.x + 0.5, item.y + 0.5, item.w, item.h);
      } else if (item.kind === 'circle') {
        ctx.beginPath();
        ctx.arc(item.x, item.y, item.r, 0, Math.PI * 2);
        if (item.fill) ctx.fill();
        else ctx.stroke();
      }
    }
  }, [oled]);

  return (
    <div className="px-3 py-2.5 border-b border-ed-term-line shrink-0">
      <div className="rounded-lg border-2 border-slate-700 bg-[#050b14] p-2 flex justify-center">
        <canvas
          ref={canvasRef}
          width={oled.width}
          height={oled.height}
          className="w-full max-w-[256px] h-auto rounded"
          style={{ imageRendering: 'pixelated' }}
          aria-label={`Simulated ${oled.width}x${oled.height} OLED screen`}
        />
      </div>
    </div>
  );
}

/**
 * SimulatorOutput — what the sketch is doing, right now, in the browser.
 *
 * Two panes because students debug with both: Serial output for what they
 * printed, and live pin state for what the board is physically doing. The pin
 * pane is the one the old cloud "simulator" could never show — it printed
 * `[SIM] digitalWrite(13, HIGH)` into a text log and left the student to
 * imagine the rest.
 */
export function SimulatorOutput() {
  const { isRunning, phase, iterations, pins, serial, baud, lcd, oled, cam, error } =
    useArduinoSimStore();
  const board = useEditorStore((s) => s.board);
  const endRef = useRef<HTMLDivElement>(null);

  // Follow the tail, the way a serial monitor does.
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'nearest' });
  }, [serial.length]);

  const pinEntries = Object.entries(pins).sort(([a], [b]) => {
    // Numeric pins in order, then named ones (A0, A1…) alphabetically.
    const na = Number(a);
    const nb = Number(b);
    if (Number.isNaN(na) && Number.isNaN(nb)) return a.localeCompare(b);
    if (Number.isNaN(na)) return 1;
    if (Number.isNaN(nb)) return -1;
    return na - nb;
  });

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-ed-term-bg">
      {/* Status strip */}
      <div className="flex items-center gap-2 px-3 py-2 border-b border-ed-term-line shrink-0">
        <Cpu size={13} className={isRunning ? 'text-ed-go' : 'text-ed-term-dim'} />
        <span className="font-mono text-[11px] text-ed-term-text">{getBoardLabel(board)}</span>
        <span className="font-mono text-[10px] text-ed-term-dim">
          {isRunning ? (phase === 'setup' ? 'setup()' : `loop() ×${iterations}`) : 'stopped'}
        </span>
        {baud !== null && (
          <span className="font-mono text-[10px] text-ed-term-dim ml-auto">{baud} baud</span>
        )}
      </div>

      {/* Pin state */}
      {pinEntries.length > 0 && (
        <div className="flex flex-wrap gap-1.5 px-3 py-2 border-b border-ed-term-line shrink-0">
          {pinEntries.map(([pin, state]) => (
            <span
              key={pin}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-ed-term-surface font-mono text-[10px]"
              title={`pin ${pin} — ${state.mode}${state.duty !== undefined ? `, PWM ${state.duty}/255` : ''}`}
            >
              <CircleDot
                size={9}
                className={state.value ? 'text-ed-go' : 'text-ed-term-dim'}
                // A lit pin should read as lit at a glance, not as a label to
                // be parsed — students scan this while their code is running.
                fill={state.value ? 'currentColor' : 'none'}
              />
              <span className="text-ed-term-text">{pin}</span>
              <span className="text-ed-term-dim">
                {state.duty !== undefined && state.duty > 0 && state.duty < 255
                  ? state.duty
                  : state.value
                    ? 'HIGH'
                    : 'LOW'}
              </span>
            </span>
          ))}
        </div>
      )}

      {/* Simulated LCD Display */}
      {lcd && (
        <div className="px-3 py-2.5 border-b border-ed-term-line shrink-0">
          <div
            className={`rounded-lg border-2 px-3 py-2 font-mono text-xs leading-snug tracking-wider transition-colors ${
              lcd.backlight
                ? 'bg-[#6ba832] text-[#0f2405] border-[#3d631c] shadow-[inset_0_1px_6px_rgba(0,0,0,0.28)]'
                : 'bg-[#1d2817] text-[#3f5434] border-[#26331e]'
            }`}
            aria-label={`Simulated ${lcd.cols}x${lcd.rows} LCD screen`}
          >
            {lcd.lines.map((rowText, idx) => (
              <div key={idx} className="whitespace-pre overflow-x-auto">
                {rowText}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Simulated OLED Display */}
      {oled && <OledPreview oled={oled} />}

      {/* Simulated ESP32-CAM */}
      {cam && (
        <div className="px-3 py-2 border-b border-ed-term-line shrink-0">
          <div
            className="flex items-center justify-between gap-2 rounded-lg border border-violet-500/40 bg-[#140e24] px-2.5 py-2 text-[11px] font-mono text-ed-term-text"
            aria-label="Simulated ESP32-CAM sensor"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Camera
                size={14}
                className={cam.active ? 'text-violet-300 shrink-0' : 'text-ed-term-dim shrink-0'}
              />
              <span className="truncate">
                ESP32-CAM {cam.active ? `${cam.frameSize} q${cam.quality}` : 'stopped'}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0 text-[10px]">
              <span
                className={`px-1.5 py-0.5 rounded ${
                  cam.flash
                    ? 'bg-amber-300/25 text-amber-200'
                    : 'bg-ed-term-surface text-ed-term-dim'
                }`}
              >
                Flash {cam.flash ? 'ON' : 'OFF'}
              </span>
              {cam.captures > 0 && (
                <span className="text-violet-200 tabular-nums">
                  #{cam.captures} · {cam.lastCaptureBytes}B
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Serial output */}
      <div className="flex-1 overflow-y-auto px-3 py-2 min-h-0">
        {error && (
          <p className="font-mono text-[11px] text-ed-err leading-relaxed whitespace-pre-wrap mb-2">
            {error}
          </p>
        )}
        {serial.length === 0 && !error ? (
          <p className="font-mono text-[11px] text-ed-term-dim">
            {isRunning
              ? 'Running — no Serial output yet. Add a "Serial.println" block to print something.'
              : 'Press Run to start your program.'}
          </p>
        ) : (
          serial.map((line, i) => (
            <div key={i} className="flex gap-2 font-mono text-[11px] leading-relaxed">
              <span className="text-ed-term-dim shrink-0 tabular-nums">
                {(line.at / 1000).toFixed(2)}s
              </span>
              <span className="text-ed-term-text whitespace-pre-wrap break-all">{line.text}</span>
            </div>
          ))
        )}
        <div ref={endRef} />
      </div>
    </div>
  );
}
