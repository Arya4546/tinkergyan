/** PartsPanel.tsx — the shelf of parts. Click to add, or drag onto the canvas. */
import { memo, useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { PARTS, type Category, type PartDef } from '../parts/catalog';
import { PartView } from './PartView';

const ORDER: Category[] = [
  'Boards',
  'Basics',
  'Lights',
  'Inputs',
  'Sensors',
  'Motion & Sound',
  'Displays',
  'Power',
  'Chips',
  'Tools',
];
const BOX = 58;

/** The real drawing, shrunk to fit. */
const Picture = memo(function Picture({ def }: { def: PartDef }) {
  const k = Math.min(BOX / def.w, BOX / def.h, 1);
  return (
    <span
      className="relative block overflow-hidden"
      style={{ width: def.w * k, height: def.h * k }}
    >
      <span
        className="absolute left-0 top-0 block"
        style={{ transform: `scale(${k})`, transformOrigin: '0 0' }}
      >
        <PartView
          part={{ id: `shelf-${def.type}`, type: def.type, x: 0, y: 0, rotation: 0, props: {} }}
          running={false}
        />
      </span>
    </span>
  );
});

export function PartsPanel({
  onAdd,
  disabled,
}: {
  onAdd: (type: string) => void;
  disabled: boolean;
}) {
  const [query, setQuery] = useState('');
  const groups = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const found = PARTS.filter((p) => {
      const text = `${p.name} ${p.keywords ?? ''} ${p.category} ${p.type}`.toLowerCase();
      return words.every((w) => text.includes(w));
    });
    return ORDER.map((c) => [c, found.filter((p) => p.category === c)] as const).filter(
      ([, list]) => list.length > 0,
    );
  }, [query]);

  return (
    <div className="flex flex-col h-full bg-ed-panel" data-testid="parts-panel">
      <label className="relative m-3 mb-2 block">
        <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-ed-lo" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search parts"
          className="w-full h-9 pl-9 pr-3 rounded-lg border border-ed-line bg-ed-raised text-sm text-ed-hi placeholder:text-ed-lo outline-none focus:ring-2 focus:ring-ed-accent/40"
        />
      </label>
      <div className="flex-1 min-h-0 overflow-y-auto px-3 pb-4 [scrollbar-width:thin] [scrollbar-color:var(--ed-line)_transparent]">
        {groups.length === 0 && (
          <p className="text-sm text-ed-mid text-center py-8">No part matches “{query}”.</p>
        )}
        {groups.map(([category, list]) => (
          <section key={category} className="mt-3 first:mt-1">
            <h3 className="text-xs font-bold text-ed-mid mb-1.5">{category}</h3>
            <div className="grid grid-cols-2 max-md:grid-cols-3 gap-2">
              {list.map((def) => (
                <button
                  key={def.type}
                  type="button"
                  disabled={disabled}
                  draggable={!disabled}
                  onDragStart={(e) => {
                    e.dataTransfer.setData('text/circuit-part', def.type);
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                  onClick={() => onAdd(def.type)}
                  title={def.about}
                  data-add={def.type}
                  className="flex flex-col items-center justify-between gap-1.5 p-2 min-h-[104px] rounded-xl border border-ed-line bg-ed-raised hover:border-ed-accent disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  <span className="flex-1 grid place-items-center">
                    <Picture def={def} />
                  </span>
                  <span className="text-[11px] leading-tight font-semibold text-ed-hi text-center">
                    {def.name}
                  </span>
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
