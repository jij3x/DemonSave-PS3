import { memo, useMemo, useRef, useState } from 'react';
import type { Row } from '../backend/generated';
import { Tabs, type Dialog, type EditorProps } from './Controls';
import { Fields, fieldTab } from './Fields';
import { Items, type Area, type PendingRows } from './Items';

const leftTabs = [
  ['character', 'Char.'],
  ['world', 'World'],
  ['warp', 'Warp'],
] as const;
const rightTabs = [
  ['character', 'Build'],
  ['inventory', 'Inventory'],
  ['spells', 'Spells'],
  ['deposit', "Thomas's Storage"],
] as const;

export type Draft = { area: string; group?: number };
type WorkspaceProps = Omit<EditorProps, 'draft'> & {
  ask: (d: Dialog) => void;
  slotKey: string;
  drafting?: Draft;
  onDraft: (d?: Draft) => void;
};
type Navigation = {
  left: string;
  right: string;
  groups: Partial<Record<Area, string>>;
};

export const Workspace = memo(function Workspace({ slotKey, ...props }: WorkspaceProps) {
  // Navigation survives slot changes. Draft rows, scroll offsets and the
  // warp picker are local to the current slot and saved revision.
  const [nav, navigate] = useState<Navigation>({
    left: 'character',
    right: 'character',
    groups: {},
  });
  return <Panels key={slotKey} {...props} nav={nav} navigate={navigate} />;
});

function Panels({
  ask,
  drafting,
  onDraft,
  nav,
  navigate,
  ...props
}: Omit<WorkspaceProps, 'slotKey'> & { nav: Navigation; navigate: (next: Navigation) => void }) {
  const [destination, setDestination] = useState<number | ''>('');
  const [pending, update] = useState<PendingRows>({});
  const offsets = useRef(new Map<string, number>());
  const { model, original } = props;
  const { changed, categories } = useMemo(() => {
    const changed = new Set<string>();
    const categories = new Map<string, Set<number>>();
    for (const key of Object.keys(model.fields)) {
      if (model.fields[key] !== original.fields[key]) changed.add(fieldTab(key));
    }
    if (model !== original) {
      const old = new Map(original.rows.map((r) => [r.key, r]));
      for (const r of model.rows) {
        const before = old.get(r.key);
        if (before && Object.keys(r).every((k) => r[k as keyof Row] === before[k as keyof Row]))
          continue;
        changed.add(r.area);
        if (!categories.has(r.area)) categories.set(r.area, new Set());
        categories.get(r.area)!.add(r.group);
      }
    }
    return { changed, categories };
  }, [model, original]);
  const dirty = (area: string) => drafting?.area === area || changed.has(area);
  function section(key: string) {
    return {
      ...props,
      draft: (dirty: boolean, group?: number) => onDraft(dirty ? { area: key, group } : undefined),
    };
  }
  return (
    <>
      <Tabs
        name="Character settings"
        id="charPanel"
        top
        active={nav.left}
        select={(left) => navigate({ ...nav, left })}
        tabs={leftTabs.map(([id, label]) => {
          const key = id === 'character' ? 'char' : id;
          return {
            id,
            label,
            dirty: dirty(key),
            panel: <Fields {...section(key)} tab={key} warp={{ destination, setDestination }} />,
          };
        })}
      />
      <main id="editor">
        <Tabs
          name="Editor"
          id="mainTabs"
          top
          active={nav.right}
          select={(right) => navigate({ ...nav, right })}
          tabs={rightTabs.map(([id, label]) => {
            const area = id === 'deposit' ? 'storage' : id;
            return {
              id,
              label,
              dirty: dirty(area),
              panel:
                area === 'character' ? (
                  <Fields {...section(area)} tab={area} />
                ) : (
                  <Items
                    selection={nav.groups[area]}
                    select={(id) => navigate({ ...nav, groups: { ...nav.groups, [area]: id } })}
                    pending={pending[area] ?? {}}
                    setPending={(group, fields) =>
                      update((old) => ({ ...old, [area]: { ...old[area], [group]: fields } }))
                    }
                    offsets={offsets}
                    drafting={drafting?.area === area ? drafting.group : undefined}
                    {...section(area)}
                    area={area}
                    ask={ask}
                    dirtyGroups={categories.get(area) ?? new Set()}
                  />
                ),
            };
          })}
        />
      </main>
    </>
  );
}
