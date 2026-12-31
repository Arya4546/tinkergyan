/** CircuitPage.tsx — /circuit/:id, the circuit simulator. */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  CircuitBoard,
  Code2,
  Cpu,
  Globe,
  GraduationCap,
  Loader2,
  Lock,
  Gauge,
  Maximize,
  MoreVertical,
  Pause,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  Square,
  TerminalSquare,
  TriangleAlert,
  Undo2,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { Loader } from '../components/ui/Loader';
import { api } from '../services/api';
import { projectService, type ProjectDetail } from '../services/project.service';
import { applyEditorTokens } from '../lib/editor-tokens';
import { CIRCUIT_TARGET, isFeatureOff } from '../lib/features';
import { useIsMobile } from '../lib/use-media-query';
import { useAuthStore } from '../stores/auth.store';
import { useUIStore } from '../stores/ui.store';
import { STARTERS, type Starter } from './starters';
import {
  closeSession,
  pause,
  pressReset,
  setMuted,
  setRate,
  start,
  stop,
  useSession,
} from './session';
import {
  MAX_PARTS,
  addPart,
  boardOf,
  fqbnOf,
  copy,
  extent,
  move,
  paste,
  readDoc,
  remove,
  rotate,
  useCircuit,
  withPlugged,
} from './store';
import { Canvas, type CanvasHandle } from './ui/Canvas';
import { CodePanel, type CodeMode, type CodePanelHandle } from './ui/CodePanel';
import { Inspector } from './ui/Inspector';
import { PartsPanel } from './ui/PartsPanel';
import { SerialPanel } from './ui/SerialPanel';

const SAVE_DELAY = 1200;

type Loaded = ProjectDetail & { userId: string };

export default function CircuitPage() {
  const { id = '' } = useParams();
  // A fresh page per project: nothing can leak from one circuit to the next.
  return <Loading key={id} id={id} />;
}

function Loading({ id }: { id: string }) {
  const [project, setProject] = useState<Loaded | null>(null);
  const [failure, setFailure] = useState<'off' | 'missing' | 'network' | null>(null);
  const [attempt, setAttempt] = useState(0);
  const navigate = useNavigate();

  useEffect(() => {
    let ignore = false;
    projectService
      .get(id)
      .then((p) => {
        if (ignore) return;
        if (p.boardTarget !== CIRCUIT_TARGET) {
          navigate('/projects', { replace: true });
          return;
        }
        setProject(p as Loaded);
      })
      .catch((err: { response?: { status?: number } }) => {
        if (ignore) return;
        setFailure(isFeatureOff(err) ? 'off' : err.response ? 'missing' : 'network');
      });
    return () => {
      ignore = true;
    };
  }, [id, attempt, navigate]);

  if (failure === 'off') return <SwitchedOff />;
  if (failure) {
    return (
      <Message
        title={failure === 'missing' ? 'This circuit could not be opened' : 'No connection'}
        text={
          failure === 'missing'
            ? 'It may have been deleted, or it is private.'
            : 'Check your internet connection and try again.'
        }
        action={
          failure === 'network' && (
            <button
              type="button"
              className={primary}
              onClick={() => {
                setFailure(null);
                setAttempt((n) => n + 1);
              }}
            >
              Try again
            </button>
          )
        }
      />
    );
  }
  if (!project) return <Loader fullPage message="Opening your circuit..." />;
  return <Workbench project={project} />;
}

const primary =
  'inline-flex items-center justify-center gap-2 h-10 px-5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-bold';

function Message(p: { title: string; text: string; action?: React.ReactNode }) {
  return (
    <div className="min-h-screen grid place-items-center p-6 bg-slate-50 dark:bg-[#0B1121]">
      <div className="max-w-md text-center">
        <CircuitBoard size={44} className="mx-auto text-sky-500" />
        <h1 className="mt-4 text-xl font-bold text-slate-900 dark:text-white">{p.title}</h1>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{p.text}</p>
        <div className="mt-6 flex justify-center gap-3">
          {p.action}
          <Link
            to="/projects"
            className="inline-flex items-center h-10 px-5 rounded-xl border border-slate-300 dark:border-white/20 text-sm font-bold text-slate-700 dark:text-slate-200"
          >
            My projects
          </Link>
        </div>
      </div>
    </div>
  );
}

const SwitchedOff = () => (
  <Message
    title="The Circuit Simulator is turned off"
    text="It is not turned on for your account right now. Your circuits are safe and will be back when it is turned on again. Please ask your teacher."
  />
);

type SaveState = 'saved' | 'waiting' | 'saving' | 'failed';
type Tab = 'circuit' | 'parts' | 'code' | 'serial';

function readState(p: Loaded): { circuit: unknown; blockXml: string } {
  let raw = p.blockState;
  try {
    if (typeof raw === 'string') raw = JSON.parse(raw);
  } catch {
    raw = null;
  }
  const s = (raw ?? {}) as { circuit?: unknown; blockXml?: unknown };
  return { circuit: s.circuit, blockXml: typeof s.blockXml === 'string' ? s.blockXml : '' };
}

function Workbench({ project }: { project: Loaded }) {
  const navigate = useNavigate();
  const isOwner = useAuthStore((s) => s.user?.id) === project.userId;
  const theme = useUIStore((s) => s.theme);
  const addToast = useUIStore((s) => s.addToast);
  const mobile = useIsMobile();

  const doc = useCircuit((s) => s.doc);
  const canUndo = useCircuit((s) => s.past.length > 0);
  const canRedo = useCircuit((s) => s.future.length > 0);
  const selected = useCircuit((s) => s.selection.parts.length + s.selection.wires.length > 0);
  const session = useSession();
  const idle = session.status === 'idle';

  const canvas = useRef<CanvasHandle>(null);
  const code = useRef<CodePanelHandle>(null);
  const [saved] = useState(() => readState(project));
  const [title, setTitle] = useState(project.title);
  const [isPublic, setIsPublic] = useState(project.isPublic);
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [ready, setReady] = useState(false);
  const [off, setOff] = useState(false);
  const [showCode, setShowCode] = useState(!mobile);
  const [codeWidth, setCodeWidth] = useState(() =>
    Math.min(620, Math.max(420, window.innerWidth * 0.36)),
  );
  const [showSerial, setShowSerial] = useState(false);
  const [tab, setTab] = useState<Tab>('circuit');
  const [examples, setExamples] = useState(false);
  const [pending, setPending] = useState<Starter | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState(false);
  const area = useRef<'canvas' | 'code'>('canvas');

  // ── Open ──
  const [opened, setOpened] = useState(false);
  useLayoutEffect(() => {
    useCircuit.getState().load(readDoc(saved.circuit));
    let here = true;
    void Promise.resolve().then(() => here && setOpened(true));
    return () => {
      here = false;
      closeSession();
    };
  }, [saved]);
  useEffect(() => {
    if (opened) requestAnimationFrame(() => canvas.current?.fit());
  }, [opened]);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const dark = theme === 'dark' || (theme === 'system' && media.matches);
      document.documentElement.classList.toggle('dark', dark);
      applyEditorTokens(dark ? 'dark' : 'light');
    };
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme]);

  // ── Save ──
  const titleRef = useRef(title);
  useEffect(() => {
    titleRef.current = title;
  }, [title]);
  const lastSaved = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const saving = useRef<Promise<void> | null>(null);

  const snapshot = useCallback(() => {
    const c = code.current;
    if (!c) return null;
    return {
      title: titleRef.current.trim().slice(0, 100) || 'Untitled circuit',
      type: c.mode(),
      code: c.code(),
      blockState: JSON.stringify({ circuit: useCircuit.getState().doc, blockXml: c.xml() }),
    };
  }, []);

  const save = useCallback(async (): Promise<void> => {
    clearTimeout(timer.current);
    if (!isOwner || lastSaved.current === null) return;
    // One at a time, or an older version could arrive last and win.
    if (saving.current) await saving.current;
    const data = snapshot();
    const key = data && JSON.stringify(data);
    if (!data || key === lastSaved.current) {
      setSaveState('saved');
      return;
    }
    setSaveState('saving');
    saving.current = projectService
      .update(project.id, data)
      .then(() => {
        lastSaved.current = key;
        setSaveState('saved');
      })
      .catch((err: unknown) => {
        setSaveState('failed');
        if (isFeatureOff(err)) setOff(true);
      })
      .finally(() => {
        saving.current = null;
      });
    await saving.current;
  }, [isOwner, project.id, snapshot]);

  const changed = useCallback(() => {
    if (!isOwner || lastSaved.current === null) return;
    setSaveState((s) => (s === 'failed' ? s : 'waiting'));
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void save(), SAVE_DELAY);
  }, [isOwner, save]);

  useEffect(
    () => useCircuit.subscribe((s, before) => s.revision !== before.revision && changed()),
    [changed],
  );

  const dirty = saveState !== 'saved';
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault();
    };
    const again = () => void save();
    const hide = () => document.visibilityState === 'hidden' && dirty && void save();
    window.addEventListener('beforeunload', warn);
    window.addEventListener('online', again);
    document.addEventListener('visibilitychange', hide);
    return () => {
      window.removeEventListener('beforeunload', warn);
      window.removeEventListener('online', again);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [dirty, save]);

  /** Save before going elsewhere; if that fails, stay so nothing is lost. */
  const leave = async (to: string) => {
    await save();
    if (isOwner && lastSaved.current !== JSON.stringify(snapshot())) {
      addToast({
        type: 'error',
        title: 'Not saved yet',
        message: 'Check your internet connection. Your work is still here.',
      });
      return;
    }
    navigate(to);
  };

  // ── Run ──
  const run = async () => {
    setHidden(new Set());
    if (!idle) return stop();
    await start(useCircuit.getState().doc, code.current?.code() ?? '');
    const s = useSession.getState();
    if (s.switchedOff) setOff(true);
  };
  const problem = session.problem;
  useEffect(
    () =>
      useSession.subscribe((s, before) => {
        if (s.problem && s.problem !== before.problem) setTab('circuit');
        // Open Serial by itself the first time something is printed.
        if (s.serial.length > 0 && before.serial.length === 0) setShowSerial(true);
      }),
    [],
  );

  const locked = useCallback(
    () => addToast({ type: 'info', title: 'Stop the simulation to change the circuit' }),
    [addToast],
  );

  // ── Edit ──
  const add = useCallback(
    (type: string, at?: { x: number; y: number }) => {
      if (useSession.getState().status !== 'idle') return locked();
      const store = useCircuit.getState();
      const result = addPart(store.doc, type, at ?? canvas.current!.center());
      if ('error' in result) {
        addToast({ type: 'warning', title: result.error });
        return;
      }
      store.commit(result.doc);
      store.select({ parts: [result.id] });
      setTab('circuit');
    },
    [addToast, locked],
  );
  const doRemove = useCallback(() => {
    const s = useCircuit.getState();
    s.commit(remove(s.doc, s.selection));
  }, []);
  const doRotate = useCallback(() => {
    const s = useCircuit.getState();
    if (s.selection.parts.length) s.commit(rotate(s.doc, s.selection.parts));
  }, []);
  const doPaste = useCallback(() => {
    const s = useCircuit.getState();
    const result = paste(s.doc);
    if (!result) return;
    if (result.skipped) {
      const full = s.doc.parts.length + result.ids.length >= MAX_PARTS;
      addToast({
        type: 'info',
        title: full ? 'This circuit is full' : 'This circuit already has an Arduino',
        message: full
          ? `A circuit can have up to ${MAX_PARTS} parts.`
          : 'Each circuit can have one. Other parts can be copied.',
      });
    }
    if (result.ids.length === 0) return;
    s.commit(result.doc);
    s.select({ parts: result.ids });
  }, [addToast]);
  const duplicate = useCallback(() => {
    const s = useCircuit.getState();
    if (copy(s.doc, s.selection.parts)) doPaste();
  }, [doPaste]);

  const runRef = useRef(run);
  useEffect(() => {
    runRef.current = run;
  });

  // Blockly also listens for Delete and Ctrl+Z on the whole page. Catch keys
  // first and hand them to whichever side was used last, never to both.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (
        area.current !== 'canvas' ||
        el.closest('input:not([type=range]), textarea, select, [contenteditable]')
      )
        return;
      if (document.querySelector('[role=dialog]')) return;
      const s = useCircuit.getState();
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      const editing = useSession.getState().status === 'idle';
      const nudge: Record<string, [number, number]> = {
        arrowleft: [-1, 0],
        arrowright: [1, 0],
        arrowup: [0, -1],
        arrowdown: [0, 1],
      };
      let act: (() => void) | undefined;
      if (mod && key === 'enter') act = () => void runRef.current();
      else if (mod && key === 's') act = () => void save();
      else if (!editing) {
        if (key === 'delete' || key === 'backspace' || (mod && 'zyvxd'.includes(key))) act = locked;
      } else if (mod && key === 'z') act = e.shiftKey ? s.redo : s.undo;
      else if (mod && key === 'y') act = s.redo;
      else if (mod && key === 'c' && s.selection.parts.length)
        act = () => void copy(s.doc, s.selection.parts);
      else if (mod && key === 'x' && s.selection.parts.length)
        act = () => {
          copy(s.doc, s.selection.parts);
          doRemove();
        };
      else if (mod && key === 'v') act = doPaste;
      else if (mod && key === 'd') act = duplicate;
      else if (mod && key === 'a')
        act = () =>
          s.select({ parts: s.doc.parts.map((p) => p.id), wires: s.doc.wires.map((w) => w.id) });
      else if (!mod && (key === 'delete' || key === 'backspace')) act = doRemove;
      else if (!mod && key === 'r') act = doRotate;
      else if (!mod && key === 'f') act = () => canvas.current?.fit();
      else if (!mod && nudge[key] && el.tagName !== 'INPUT' && s.selection.parts.length) {
        const [dx, dy] = nudge[key];
        const step = e.shiftKey ? 1 : 9.6;
        act = () =>
          s.commit(
            move(s.doc, withPlugged(s.doc, s.selection.parts), dx * step, dy * step),
            'nudge',
          );
      }
      if (!act) return;
      e.preventDefault();
      e.stopPropagation();
      act();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [doPaste, doRemove, doRotate, duplicate, locked, save]);

  // ── Examples, sharing, real board ──
  const openStarter = async (s: Starter) => {
    setExamples(false);
    setPending(null);
    stop();
    useCircuit.getState().commit(readDoc(s.doc));
    useCircuit.getState().select({});
    if (s.code) await code.current?.replace(s.code);
    setTab('circuit');
    requestAnimationFrame(() => canvas.current?.fit());
  };
  const pickStarter = (s: Starter) => {
    if (useCircuit.getState().doc.parts.length > 0) {
      setExamples(false);
      setPending(s);
    } else void openStarter(s);
  };

  const share = async () => {
    const next = !isPublic;
    setIsPublic(next);
    try {
      await projectService.update(project.id, { isPublic: next });
      addToast({
        type: 'success',
        title: next ? 'Shared in the Gallery' : 'Now private',
        message: next
          ? 'Other students can open and copy this circuit.'
          : 'Only you can see this circuit.',
      });
    } catch (err) {
      setIsPublic(!next);
      if (isFeatureOff(err)) setOff(true);
      else addToast({ type: 'error', title: 'Could not change sharing. Please try again.' });
    }
  };

  const makeCopy = async () => {
    setBusy(true);
    try {
      const { data } = await api.post<{ data: { project: { id: string } } }>(
        `/projects/${project.id}/fork`,
      );
      navigate(`/circuit/${data.data.project.id}`);
    } catch {
      addToast({ type: 'error', title: 'Could not make a copy. Please try again.' });
      setBusy(false);
    }
  };

  const fqbn = fqbnOf(doc);
  /** Uploading lives in the hardware editor: make a hardware project there. */
  const openInHardware = async () => {
    const data = snapshot();
    if (!data) return;
    setBusy(true);
    try {
      await save();
      const made = await projectService.create({
        title: `${data.title.slice(0, 80)} (real board)`,
        type: data.type,
        boardTarget: fqbn,
        code: data.code,
        blockState: JSON.stringify({ blockXml: code.current?.xml() ?? '' }),
      });
      navigate(`/editor/${made.id}?engine=hardware`);
    } catch {
      addToast({ type: 'error', title: 'Could not open the hardware editor. Please try again.' });
      setBusy(false);
    }
  };

  const initialCode = useMemo(
    () => ({ mode: project.type as CodeMode, code: project.code ?? '', xml: saved.blockXml }),
    [project, saved],
  );
  const codeReady = useCallback(() => {
    setReady(true);
    lastSaved.current = JSON.stringify(snapshot());
  }, [snapshot]);
  const notice = useCallback(
    (message: string) => addToast({ type: 'warning', title: 'Kept as C++', message }),
    [addToast],
  );

  const resize = (e: React.PointerEvent) => {
    const from = e.clientX;
    const width = codeWidth;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const onMove = (m: Event) =>
      setCodeWidth(
        Math.min(
          window.innerWidth - 480,
          Math.max(320, width + from - (m as PointerEvent).clientX),
        ),
      );
    const up = () => {
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  if (off) return <SwitchedOff />;

  const icon =
    'grid place-items-center w-9 h-9 rounded-lg text-ed-mid hover:text-ed-hi hover:bg-ed-raised disabled:opacity-35 disabled:pointer-events-none transition-colors';
  const starting = session.status === 'building';
  const slow = !idle && !starting && session.speed < session.rate * 0.85;
  const showing = session.warnings.filter((w) => !hidden.has(w.key));
  const saveText = {
    saved: 'Saved',
    waiting: 'Saving…',
    saving: 'Saving…',
    failed: 'Not saved. Try again',
  }[saveState];
  const serialOpen = mobile ? tab === 'serial' : showSerial;

  return (
    <div className="h-[100dvh] flex flex-col bg-ed-chrome text-ed-hi font-sans overflow-hidden">
      <header className="shrink-0 flex items-center gap-1.5 h-14 px-2 sm:px-3 border-b border-ed-line">
        <button
          type="button"
          className={icon}
          onClick={() => void leave('/projects')}
          aria-label="Back to my projects"
          title="Back to my projects"
        >
          <ArrowLeft size={18} />
        </button>
        <div className="min-w-0 max-sm:flex-1 sm:w-48 lg:w-60">
          <input
            value={title}
            maxLength={100}
            readOnly={!isOwner}
            aria-label="Circuit name"
            onChange={(e) => {
              setTitle(e.target.value);
              titleRef.current = e.target.value;
              changed();
            }}
            className="w-full h-6 px-1.5 rounded bg-transparent text-sm font-bold text-ed-hi truncate outline-none focus:bg-ed-raised focus:ring-1 focus:ring-ed-accent/50"
          />
          {isOwner && (
            <button
              type="button"
              disabled={saveState !== 'failed'}
              onClick={() => void save()}
              data-testid="save-state"
              className={`block px-1.5 text-[11px] leading-tight ${saveState === 'failed' ? 'text-red-500 font-bold underline' : 'text-ed-mid'}`}
            >
              {saveText}
              {slow && (
                <span className="sm:hidden text-amber-500">
                  {' '}
                  · {Math.round(session.speed * 100)}% speed
                </span>
              )}
            </button>
          )}
        </div>

        <div className="hidden md:flex items-center">
          <button
            type="button"
            className={icon}
            disabled={!idle || !canUndo}
            onClick={() => useCircuit.getState().undo()}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
          >
            <Undo2 size={17} />
          </button>
          <button
            type="button"
            className={icon}
            disabled={!idle || !canRedo}
            onClick={() => useCircuit.getState().redo()}
            title="Redo (Ctrl+Y)"
            aria-label="Redo"
          >
            <Redo2 size={17} />
          </button>
        </div>
        <button
          type="button"
          onClick={() => setExamples(true)}
          disabled={starting}
          title="Examples"
          className="flex items-center gap-1.5 h-9 px-2.5 rounded-lg text-sm font-semibold text-ed-mid hover:text-ed-hi hover:bg-ed-raised"
        >
          <GraduationCap size={17} /> <span className="hidden lg:inline">Examples</span>
        </button>

        <div className="ml-auto flex items-center gap-1.5">
          {!idle && !starting && (
            <>
              <span
                data-testid="sim-time"
                title={
                  slow
                    ? 'This device is running the circuit slower than real time'
                    : 'Time inside the simulation'
                }
                className="hidden sm:block whitespace-nowrap text-xs font-semibold tabular-nums text-ed-mid px-1"
              >
                {(session.timeMs / 1000).toFixed(1)} s
                {slow && (
                  <span className="text-amber-500">
                    {' '}
                    · {Math.round(session.speed * 100)}% speed
                  </span>
                )}
              </span>
              <button
                type="button"
                className={icon}
                onClick={() => pause(session.status === 'running')}
                title={session.status === 'paused' ? 'Continue' : 'Pause'}
                aria-label={session.status === 'paused' ? 'Continue' : 'Pause'}
              >
                {session.status === 'paused' ? <Play size={17} /> : <Pause size={17} />}
              </button>
              <button
                type="button"
                className={`${icon} max-sm:hidden`}
                onClick={pressReset}
                title="Restart the Arduino"
                aria-label="Restart the Arduino"
              >
                <RotateCcw size={16} />
              </button>
            </>
          )}
          <select
            value={session.rate}
            onChange={(e) => setRate(Number(e.target.value))}
            aria-label="Simulation speed"
            title="Slow motion helps you see fast changes"
            className="hidden md:block h-9 px-1.5 rounded-lg bg-ed-raised border border-ed-line text-xs font-semibold text-ed-hi"
          >
            <option value={1}>Normal speed</option>
            <option value={0.25}>Slow (¼)</option>
            <option value={0.05}>Very slow (1/20)</option>
          </select>
          <button
            type="button"
            className={`${icon} max-sm:hidden`}
            onClick={() => setMuted(!session.muted)}
            title={session.muted ? 'Turn sound on' : 'Turn sound off'}
            aria-label={session.muted ? 'Turn sound on' : 'Turn sound off'}
          >
            {session.muted ? <VolumeX size={17} /> : <Volume2 size={17} />}
          </button>
          <button
            type="button"
            onClick={() => void run()}
            disabled={!ready}
            data-testid="run"
            title="Ctrl+Enter"
            className={`flex items-center justify-center gap-2 h-10 px-4 min-w-[96px] rounded-xl text-sm font-bold text-white disabled:opacity-50 ${idle ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-red-600 hover:bg-red-700'}`}
          >
            {starting ? (
              <Loader2 size={16} className="animate-spin" />
            ) : idle ? (
              <Play size={16} className="fill-current" />
            ) : (
              <Square size={14} className="fill-current" />
            )}
            {starting ? 'Building…' : idle ? 'Start' : 'Stop'}
          </button>
          <button
            type="button"
            onClick={() => setShowCode((v) => !v)}
            aria-pressed={showCode}
            className={`hidden md:flex items-center gap-1.5 h-10 px-3 rounded-xl text-sm font-bold border border-ed-line ${showCode ? 'bg-ed-accent-soft text-ed-accent' : 'text-ed-hi hover:bg-ed-raised'}`}
          >
            <Code2 size={16} /> Code
          </button>
          {isOwner && (
            <button
              type="button"
              className={`${icon} max-md:hidden`}
              onClick={() => void share()}
              title={
                isPublic
                  ? 'Shared in the Gallery. Click to make private'
                  : 'Private. Click to share in the Gallery'
              }
              aria-label={isPublic ? 'Make private' : 'Share in the Gallery'}
            >
              {isPublic ? <Globe size={17} className="text-emerald-500" /> : <Lock size={16} />}
            </button>
          )}
          <button
            type="button"
            className={`${icon} max-md:hidden`}
            disabled={busy || !ready || !boardOf(doc)}
            onClick={() => void openInHardware()}
            title="Use this code on a real Arduino"
            aria-label="Use this code on a real Arduino"
          >
            <Cpu size={17} />
          </button>
          {mobile && (
            <button
              type="button"
              className={icon}
              onClick={() => setMenu((v) => !v)}
              aria-expanded={menu}
              aria-label="More"
            >
              <MoreVertical size={18} />
            </button>
          )}
        </div>
      </header>

      {mobile && menu && (
        <>
          <div className="fixed inset-0 z-[90]" onClick={() => setMenu(false)} />
          <div
            role="menu"
            onClick={() => setMenu(false)}
            className="fixed right-2 top-14 z-[100] w-64 p-1.5 rounded-2xl border border-ed-line bg-ed-raised shadow-2xl"
          >
            <MenuItem
              Icon={Redo2}
              disabled={!idle || !canRedo}
              onClick={() => useCircuit.getState().redo()}
            >
              Redo
            </MenuItem>
            <MenuItem Icon={RotateCcw} disabled={idle || starting} onClick={pressReset}>
              Restart the Arduino
            </MenuItem>
            <MenuItem
              Icon={session.muted ? VolumeX : Volume2}
              onClick={() => setMuted(!session.muted)}
            >
              {session.muted ? 'Turn sound on' : 'Turn sound off'}
            </MenuItem>
            <MenuItem Icon={Gauge} onClick={() => setRate(session.rate === 1 ? 0.25 : 1)}>
              {session.rate === 1 ? 'Slow motion' : 'Normal speed'}
            </MenuItem>
            {isOwner && (
              <MenuItem Icon={isPublic ? Lock : Globe} onClick={() => void share()}>
                {isPublic ? 'Make private' : 'Share in the Gallery'}
              </MenuItem>
            )}
            <MenuItem
              Icon={Cpu}
              disabled={busy || !ready || !boardOf(doc)}
              onClick={() => void openInHardware()}
            >
              Use on a real Arduino
            </MenuItem>
          </div>
        </>
      )}

      {!isOwner && (
        <div className="shrink-0 flex flex-wrap items-center justify-center gap-3 px-4 py-2 bg-sky-600 text-white text-sm font-semibold">
          You can try this circuit, but your changes are not saved.
          <button
            type="button"
            disabled={busy}
            onClick={() => void makeCopy()}
            className="h-8 px-3 rounded-lg bg-white text-sky-700 text-xs font-bold disabled:opacity-60"
          >
            Make my own copy
          </button>
        </div>
      )}

      <div className="flex-1 min-h-0 flex">
        <div
          className={
            mobile
              ? tab === 'parts'
                ? 'w-full'
                : 'hidden'
              : 'w-60 shrink-0 border-r border-ed-line'
          }
        >
          <PartsPanel onAdd={add} disabled={!idle} />
        </div>

        <main
          className={`flex-1 min-w-0 flex flex-col ${mobile && tab !== 'circuit' && tab !== 'serial' ? 'hidden' : ''}`}
          onPointerDownCapture={() => {
            area.current = 'canvas';
            // Let go of a text box or the block editor, so keys go to the canvas.
            if (
              document.activeElement instanceof HTMLElement &&
              !document.activeElement.closest('main')
            ) {
              document.activeElement.blur();
            }
          }}
        >
          <div className={`relative flex-1 min-h-0 ${mobile && tab === 'serial' ? 'hidden' : ''}`}>
            {opened && <Canvas ref={canvas} onAdd={add} onLocked={locked} />}
            {opened && extent(doc) === null && (
              <div className="absolute inset-0 grid place-items-center pointer-events-none p-6">
                <div className="text-center pointer-events-auto">
                  <CircuitBoard size={40} className="mx-auto text-ed-accent" />
                  <p className="mt-3 text-lg font-bold">Build your first circuit</p>
                  <p className="mt-1 text-sm text-ed-mid max-w-xs">
                    Drag parts here, then click a pin and another pin to join them with a wire.
                  </p>
                  <button
                    type="button"
                    className={`${primary} mt-4`}
                    onClick={() => setExamples(true)}
                  >
                    <GraduationCap size={17} /> Start from an example
                  </button>
                </div>
              </div>
            )}
            <Inspector onRotate={doRotate} onDuplicate={duplicate} onDelete={doRemove} />

            {/* On a phone the part's settings slide up from the bottom: move out of their way. */}
            <div
              className={`absolute left-3 right-3 z-10 flex items-start gap-2 pointer-events-none ${mobile && selected ? 'top-3 flex-col-reverse' : 'bottom-3 flex-col'}`}
            >
              {problem && (
                <Notice
                  level="danger"
                  text={problem}
                  onClose={() => useSession.setState({ problem: null, details: null })}
                >
                  {session.errors.length > 0 && (
                    <button
                      type="button"
                      className="underline font-bold"
                      onClick={() => {
                        setShowCode(true);
                        setTab('code');
                      }}
                    >
                      Show my code
                    </button>
                  )}
                  {session.details && (
                    <details>
                      <summary className="cursor-pointer">Full message</summary>
                      <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap text-[11px]">
                        {session.details}
                      </pre>
                    </details>
                  )}
                </Notice>
              )}
              {showing.slice(-3).map((w) => (
                <Notice
                  key={w.key}
                  level={w.level}
                  text={w.message}
                  onClose={() => setHidden((h) => new Set(h).add(w.key))}
                  onClick={
                    w.part ? () => useCircuit.getState().select({ parts: [w.part!] }) : undefined
                  }
                />
              ))}
              <div className="pointer-events-auto flex rounded-xl border border-ed-line bg-ed-raised shadow">
                <button
                  type="button"
                  className={icon}
                  onClick={() => canvas.current?.zoom(1 / 1.25)}
                  aria-label="Zoom out"
                  title="Zoom out"
                >
                  <ZoomOut size={16} />
                </button>
                <button
                  type="button"
                  className={icon}
                  onClick={() => canvas.current?.zoom(1.25)}
                  aria-label="Zoom in"
                  title="Zoom in"
                >
                  <ZoomIn size={16} />
                </button>
                <button
                  type="button"
                  className={icon}
                  onClick={() => canvas.current?.fit()}
                  aria-label="Fit to screen"
                  title="Fit to screen (F)"
                >
                  <Maximize size={15} />
                </button>
                {mobile && (
                  <button
                    type="button"
                    className={icon}
                    disabled={!idle || !canUndo}
                    onClick={() => useCircuit.getState().undo()}
                    aria-label="Undo"
                  >
                    <Undo2 size={16} />
                  </button>
                )}
                {!mobile && !showSerial && (
                  <button
                    type="button"
                    onClick={() => setShowSerial(true)}
                    className="flex items-center gap-1.5 px-3 text-xs font-bold text-ed-mid hover:text-ed-hi border-l border-ed-line"
                  >
                    <TerminalSquare size={15} /> Serial Monitor
                  </button>
                )}
              </div>
            </div>
          </div>
          {serialOpen && (
            <div
              className={
                mobile ? 'flex-1 min-h-0' : 'relative h-56 shrink-0 border-t border-ed-line'
              }
            >
              <SerialPanel />
              {!mobile && (
                <button
                  type="button"
                  onClick={() => setShowSerial(false)}
                  aria-label="Close Serial Monitor"
                  className="absolute right-10 top-1.5 p-1.5 text-ed-term-dim hover:text-ed-term-text"
                >
                  <X size={15} />
                </button>
              )}
            </div>
          )}
        </main>

        {!mobile && showCode && (
          <div
            onPointerDown={resize}
            role="separator"
            aria-label="Resize code panel"
            className="w-1.5 shrink-0 cursor-col-resize bg-ed-line hover:bg-ed-accent transition-colors"
            style={{ touchAction: 'none' }}
          />
        )}
        {/* Hidden, not removed: the blocks live inside the editor. */}
        <div
          className={
            mobile ? (tab === 'code' ? 'w-full' : 'hidden') : showCode ? 'shrink-0' : 'hidden'
          }
          style={mobile ? undefined : { width: codeWidth }}
          onPointerDownCapture={() => {
            area.current = 'code';
          }}
          onFocusCapture={() => {
            area.current = 'code';
          }}
        >
          <CodePanel
            ref={code}
            initial={initialCode}
            boardFqbn={fqbn}
            errors={session.errors}
            onReady={codeReady}
            onChange={changed}
            onNotice={notice}
          />
        </div>
      </div>

      {mobile && (
        <nav className="shrink-0 grid grid-cols-4 h-14 border-t border-ed-line" aria-label="Views">
          {(
            [
              ['circuit', 'Circuit', CircuitBoard],
              ['parts', 'Parts', Plus],
              ['code', 'Code', Code2],
              ['serial', 'Serial', TerminalSquare],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              aria-current={tab === id}
              onClick={() => setTab(id)}
              className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold ${tab === id ? 'text-ed-accent' : 'text-ed-mid'}`}
            >
              <Icon size={19} /> {label}
            </button>
          ))}
        </nav>
      )}

      {examples && (
        <div
          className="fixed inset-0 z-[150] bg-black/50 grid place-items-center p-4"
          onClick={() => setExamples(false)}
        >
          <div
            role="dialog"
            aria-label="Examples"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.key === 'Escape' && setExamples(false)}
            className="w-full max-w-2xl max-h-[85dvh] overflow-y-auto rounded-2xl bg-ed-chrome border border-ed-line p-5 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">Examples</h2>
              <button
                type="button"
                autoFocus
                className={icon}
                onClick={() => setExamples(false)}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>
            <div className="grid sm:grid-cols-2 gap-2.5 mt-3">
              {STARTERS.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  data-starter={s.id}
                  disabled={!ready}
                  onClick={() => pickStarter(s)}
                  className="p-3.5 rounded-xl border border-ed-line bg-ed-raised hover:border-ed-accent text-left disabled:opacity-50"
                >
                  <span className="block text-sm font-bold">{s.title}</span>
                  <span className="block text-xs text-ed-mid mt-0.5">{s.about}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
      <ConfirmDialog
        open={pending !== null}
        onCancel={() => setPending(null)}
        onConfirm={() => {
          if (pending) void openStarter(pending);
        }}
        title="Replace your circuit?"
        message="The example replaces the parts, wires and code you have now."
        confirmLabel="Use the example"
      />
    </div>
  );
}

function MenuItem(p: {
  Icon: typeof Cpu;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={p.disabled}
      onClick={p.onClick}
      className="flex items-center gap-3 w-full h-11 px-3 rounded-xl text-sm font-semibold text-ed-hi hover:bg-ed-panel disabled:opacity-40"
    >
      <p.Icon size={17} className="text-ed-mid" /> {p.children}
    </button>
  );
}

function Notice(p: {
  level: 'info' | 'warning' | 'danger';
  text: string;
  onClose: () => void;
  onClick?: (() => void) | undefined;
  children?: React.ReactNode;
}) {
  const tone = {
    info: 'bg-sky-50 border-sky-300 text-sky-950',
    warning: 'bg-amber-50 border-amber-300 text-amber-950',
    danger: 'bg-red-50 border-red-300 text-red-950',
  }[p.level];
  return (
    <div
      role="alert"
      className={`pointer-events-auto flex gap-2.5 w-full max-w-md p-3 rounded-xl border shadow-md text-[13px] leading-snug ${tone}`}
    >
      <TriangleAlert size={16} className="shrink-0 mt-0.5" />
      <div className="flex-1 min-w-0 flex flex-col items-start gap-1.5 break-words">
        {p.onClick ? (
          <button type="button" onClick={p.onClick} className="text-left">
            {p.text}
          </button>
        ) : (
          p.text
        )}
        {p.children}
      </div>
      <button
        type="button"
        onClick={p.onClose}
        aria-label="Dismiss"
        className="self-start p-0.5 -m-0.5 opacity-60 hover:opacity-100"
      >
        <X size={15} />
      </button>
    </div>
  );
}
