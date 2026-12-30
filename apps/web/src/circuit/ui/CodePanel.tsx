/** CodePanel.tsx — blocks or C++, using the same editors as hardware projects. */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Blocks, Code2 } from 'lucide-react';
import {
  BlocklyWorkspace,
  type BlocklyWorkspaceHandle,
} from '../../components/editor/BlocklyWorkspace';
import { MonacoEditor } from '../../components/editor/MonacoEditor';
import { lostNames } from '../../lib/lost-code';
import { useEditorStore, type CompileError } from '../../stores/editor.store';

export type CodeMode = 'BLOCK' | 'CODE';

export interface CodePanelHandle {
  code: () => string;
  xml: () => string;
  mode: () => CodeMode;
  /** Replace everything with C++, shown as blocks when that is possible. */
  replace: (_text: string) => Promise<void>;
  undo: () => void;
  redo: () => void;
}

interface Props {
  initial: { mode: CodeMode; code: string; xml: string };
  boardFqbn: string;
  errors: CompileError[];
  onReady: () => void;
  onChange: () => void;
  onNotice: (message: string) => void;
}

/** Edits arrive through onWorkspaceChange. This one must keep its identity: the
 * editor calls it again whenever it is a new function. */
const ignore = () => {};

function toBlocks(code: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../../lib/cpp-to-blocks.worker.ts', import.meta.url), {
      type: 'module',
    });
    const done = (fn: () => void) => {
      clearTimeout(timer);
      worker.terminate();
      fn();
    };
    const timer = setTimeout(() => done(() => reject(new Error('Too complicated'))), 8000);
    worker.onmessage = ({
      data,
    }: MessageEvent<{
      success: boolean;
      xml?: string;
      error?: { message: string; line: number };
    }>) =>
      done(() =>
        data.success && data.xml
          ? resolve(data.xml)
          : reject(
              new Error(
                data.error ? `Line ${data.error.line}: ${data.error.message}` : 'Unknown problem',
              ),
            ),
      );
    worker.onerror = () => done(() => reject(new Error('Unknown problem')));
    worker.postMessage({ code });
  });
}

export const CodePanel = forwardRef<CodePanelHandle, Props>(function CodePanel(
  { initial, boardFqbn, errors, onReady, onChange, onNotice },
  ref,
) {
  const blocks = useRef<BlocklyWorkspaceHandle>(null);
  const [mode, setMode] = useState<CodeMode>(initial.mode);
  const [text, setText] = useState(initial.code);
  const [busy, setBusy] = useState(false);
  /** What the student picked, not what a piece of code forced. */
  const wanted = useRef<CodeMode>(initial.mode);
  const loaded = useRef(false);
  /** What the blocks last produced; typing makes `text` differ from it. */
  const fromBlocks = useRef('');
  const live = useRef({ mode, text });
  live.current = { mode, text };

  // The block editor takes its board from the shared store. Lend it ours and
  // give the old value back, so an open hardware project is not disturbed.
  const [boardSet, setBoardSet] = useState(false);
  useEffect(() => {
    const before = useEditorStore.getState().board;
    return () => useEditorStore.setState({ board: before });
  }, []);
  useEffect(() => {
    useEditorStore.setState({ board: boardFqbn });
    setBoardSet(true);
  }, [boardFqbn]);

  const show = useCallback(async (code: string, prefer: CodeMode) => {
    if (prefer === 'BLOCK' && blocks.current) {
      try {
        const xml = await toBlocks(code);
        const before = blocks.current.getXml();
        if (!blocks.current.loadXml(xml)) throw new Error('Unknown problem');
        fromBlocks.current = blocks.current.getCode();
        const lost = lostNames(code, fromBlocks.current);
        if (lost.length > 0) {
          blocks.current.loadXml(before);
          fromBlocks.current = blocks.current.getCode();
          throw new Error(`There is no block for: ${lost.slice(0, 3).join(', ')}.`);
        }
        setText(fromBlocks.current);
        setMode('BLOCK');
        return true;
      } catch (err) {
        onNotice(`This code can't be shown as blocks. ${(err as Error).message}`);
      }
    }
    setText(code);
    setMode('CODE');
    return false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useImperativeHandle(ref, () => ({
    code: () =>
      live.current.mode === 'BLOCK' ? (blocks.current?.getCode() ?? '') : live.current.text,
    xml: () => blocks.current?.getXml() ?? '',
    mode: () => live.current.mode,
    replace: async (code) => {
      await show(code, wanted.current);
      onChange();
    },
    undo: () => blocks.current?.undo(),
    redo: () => blocks.current?.redo(),
  }));

  const switchTo = async (next: CodeMode) => {
    wanted.current = next;
    if (next === mode || busy) return;
    if (next === 'CODE') {
      // Text typed earlier may have become blocks since: always start from them.
      fromBlocks.current = blocks.current?.getCode() ?? '';
      setText(fromBlocks.current);
      setMode('CODE');
    } else if (text === fromBlocks.current) {
      setMode('BLOCK');
    } else {
      setBusy(true);
      await show(text, 'BLOCK');
      setBusy(false);
    }
    onChange();
  };

  const tab = (id: CodeMode, label: string, Icon: typeof Blocks) => (
    <button
      type="button"
      role="tab"
      aria-selected={mode === id}
      disabled={busy}
      onClick={() => void switchTo(id)}
      className={`flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-bold transition-colors ${
        mode === id ? 'bg-ed-accent text-white' : 'text-ed-mid hover:text-ed-hi hover:bg-ed-raised'
      }`}
    >
      <Icon size={14} /> {label}
    </button>
  );

  return (
    <div className="flex flex-col h-full bg-ed-panel">
      <div
        role="tablist"
        className="flex items-center gap-1 h-10 px-2 shrink-0 border-b border-ed-line"
      >
        {tab('BLOCK', 'Blocks', Blocks)}
        {tab('CODE', 'C++', Code2)}
        {busy && <span className="text-xs text-ed-mid ml-2">Turning code into blocks…</span>}
      </div>
      <div className="relative flex-1 min-h-0">
        <div
          className={`absolute inset-0 ${mode === 'BLOCK' ? '' : 'invisible pointer-events-none'}`}
        >
          {boardSet && (
            <BlocklyWorkspace
              ref={blocks}
              engineMode="hardware"
              className="w-full h-full"
              onCodeChange={ignore}
              onWorkspaceChange={() =>
                loaded.current && live.current.mode === 'BLOCK' && onChange()
              }
              onReady={() => {
                // After Blockly has added its own first block.
                setTimeout(() => {
                  if (!blocks.current || loaded.current) return;
                  if (initial.xml) blocks.current.loadXml(initial.xml);
                  fromBlocks.current = blocks.current.getCode();
                  loaded.current = true;
                  onReady();
                }, 0);
              }}
            />
          )}
        </div>
        {mode === 'CODE' && (
          <div className="absolute inset-0">
            <MonacoEditor
              value={text}
              onChange={(v) => {
                live.current.text = v;
                setText(v);
                onChange();
              }}
              errorDecorations={errors}
              className="w-full h-full"
            />
          </div>
        )}
      </div>
    </div>
  );
});
