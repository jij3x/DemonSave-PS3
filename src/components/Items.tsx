import { useMemo, useRef, useState, type ReactNode, type ComponentPropsWithoutRef } from 'react';
import type { BaseWeapon, Catalog, Choice, Edit, Group, Row } from '../backend/generated';
import { Tabs, Input, Icon, type Dialog, type EditorProps } from './Controls';
import { Fields } from './Fields';
import { help } from './help';
import { WindowedRows, type ScrollOffsets } from './WindowedRows';

export type Area = 'inventory' | 'storage' | 'spells';
type ItemProps = EditorProps & {
  area: Area;
  ask: (dialog: Dialog) => void;
  dirtyGroups: Set<number>;
  offsets: ScrollOffsets;
};
type Menu = {
  group: Group;
  bases: BaseWeapon[];
  choices: Choice[];
  byId: Map<number, Choice>;
  width: number;
  pathWidth: number;
  levelWidth: number;
  statusWidth: number;
};
function measure(names: string[]) {
  const longest = names.reduce((a, b) => (a.length >= b.length ? a : b), '');
  const ctx =
    typeof CanvasRenderingContext2D === 'undefined'
      ? null
      : document.createElement('canvas').getContext('2d');
  if (ctx) ctx.font = '12px system-ui, sans-serif';
  return (ctx ? Math.ceil(ctx.measureText(longest).width) : longest.length * 7) + 40;
}
function menuFor(data: Catalog, area: Area, group: Group): Menu {
  const bases = area === 'storage' ? data.bases.filter((b) => b.group === group.id) : [];
  const all = data.items.filter((c) => c.group === group.id);
  const choices = all.filter((c) => c.selectable);
  // Respect the width of preserved entries such as inactive keys.
  const labels = bases.length ? bases : group.category === 'weapons' ? choices : all;
  // Upgrade columns use the same width across all storage categories.
  const paths = bases.length ? data.bases.flatMap((b) => b.paths) : [];
  return {
    group,
    bases,
    choices,
    byId: new Map(all.map((c) => [c.id, c])),
    width: measure(labels.map((o) => o.name)),
    pathWidth: Math.max(0, ...paths.map((p) => p.name.length)) * 7 + 40,
    levelWidth:
      Math.max(0, ...paths.flatMap((p) => p.levels.map(([lvl]) => ('+' + lvl).length))) * 7 + 40,
    statusWidth: area === 'spells' ? measure(data.statuses) : 0,
  };
}
function groupKey(g: Group) {
  return g.category === 'weapons'
    ? 'weapon-' + g.id
    : g.category === 'goods'
      ? 'goods-' + g.id
      : g.category;
}
function attributes(g: Group) {
  return {
    'data-category': g.category,
    'data-weapon-type': g.category === 'weapons' ? g.id : undefined,
    'data-goods-type': g.category === 'goods' ? g.id : undefined,
  };
}
function headers(menu: Menu, area: Area) {
  const { group: g, width, bases, pathWidth, levelWidth, statusWidth } = menu;
  const columns: [string, number][] = [
    [area === 'spells' ? 'Spell / Miracle' : g.label, width + 12],
  ];
  if (area === 'spells') columns.push(['Status', statusWidth], ['Misc1', 72]);
  if (bases.length) columns.push(['Path', pathWidth + 12], ['Level', levelWidth + 12]);
  if (g.maximum) columns.push(['Count', 72]);
  if (area === 'inventory') {
    if (g.split) {
      const label = g.category === 'armor' ? 'Slot' : 'Class';
      columns.push([label, 72], [label + ' Idx', 72]);
    } else columns.push([g.category === 'rings' ? 'Ring Slot' : 'Item Type', 72]);
  }
  if (g.durable) columns.push(['DUR', 72]);
  columns.push(['', 40]);
  return columns.map(([name, minWidth]) => (
    <th key={name} style={{ minWidth }} data-tooltip={area !== 'storage' ? help[name] : undefined}>
      {name}
    </th>
  ));
}
function unknown(id: number) {
  return 'Unknown (0x' + id.toString(16).toUpperCase().padStart(8, '0') + ')';
}
function placeholder() {
  return (
    <option disabled hidden value="">
      — Select —
    </option>
  );
}
type PickerProps = {
  menu: Menu;
  row: Row;
  original?: Row;
  choose: (id: number) => void;
  blank: boolean;
};

// A native select only needs its current option until the user opens it.
// Mouse down precedes the native popup, while focus covers keyboard access.
function Picker({
  children,
  ...props
}: Omit<ComponentPropsWithoutRef<'select'>, 'children'> & {
  children: (expanded: boolean) => ReactNode;
}) {
  const [expanded, expand] = useState(false);
  return (
    <select
      {...props}
      onFocus={() => expand(true)}
      onMouseDown={() => expand(true)}
      onBlur={() => expand(false)}
    >
      {children(expanded)}
    </select>
  );
}

function UpgradeCells({ menu, row, original, blank, choose }: PickerProps) {
  const item = menu.byId.get(row.item);
  const base = item?.selectable ? menu.bases.find((b) => b.id === item.base_id) : undefined;
  const path = base?.paths.find((p) => p.id === item?.path_id);
  const before = original && menu.byId.get(original.item);
  const mark = (changed: boolean) => (original && changed ? ' dirty' : '');
  return (
    <>
      <td>
        <Picker
          aria-label={menu.group.label}
          className={'dep-name dep-base-weapon' + mark(before?.base_id !== item?.base_id)}
          disabled={row.deleted}
          style={{ width: menu.width }}
          value={base?.id ?? ''}
          data-tooltip={base?.note}
          onChange={(e) =>
            choose(menu.bases.find((b) => b.id === Number(e.target.value))!.default_item)
          }
        >
          {(expanded) => (
            <>
              {blank
                ? placeholder()
                : !base && (
                    <option value="" disabled>
                      {item ? item.name + ' (existing only)' : unknown(row.item)}
                    </option>
                  )}
              {(expanded ? menu.bases : base ? [base] : []).map((b) => (
                <option value={b.id} key={b.id}>
                  {b.name}
                </option>
              ))}
            </>
          )}
        </Picker>
        <input
          type="hidden"
          className="dep-item-id"
          value={blank ? '' : row.item}
          readOnly
          disabled={row.deleted}
        />
      </td>
      <td>
        <Picker
          aria-label="Path"
          className={'dep-path' + mark(before?.path_id !== item?.path_id)}
          disabled={row.deleted}
          style={{ width: menu.pathWidth }}
          value={path?.id ?? ''}
          data-tooltip={path?.note}
          onChange={(e) =>
            choose(base!.paths.find((p) => p.id === Number(e.target.value))!.levels[0]![1])
          }
        >
          {(expanded) =>
            (expanded ? (base?.paths ?? []) : path ? [path] : []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))
          }
        </Picker>
      </td>
      <td>
        <Picker
          aria-label="Level"
          className={'dep-level' + mark(before?.level !== item?.level)}
          disabled={row.deleted}
          style={{ width: menu.levelWidth }}
          value={item?.level ?? ''}
          onChange={(e) =>
            choose(path!.levels.find(([level]) => level === Number(e.target.value))![1])
          }
        >
          {(expanded) =>
            path?.levels
              .filter(([level]) => expanded || level === item?.level)
              .map(([level]) => (
                <option key={level} value={level}>
                  +{level}
                </option>
              ))
          }
        </Picker>
      </td>
    </>
  );
}

function ItemCell({
  menu,
  row,
  original,
  blank,
  choose,
  used,
  prefix,
}: PickerProps & { used: Set<number>; prefix: string }) {
  const item = menu.byId.get(row.item);
  return (
    <td>
      <Picker
        aria-label={menu.group.category === 'spells' ? 'Spell / Miracle' : menu.group.label}
        className={prefix + '-name' + (original && row.item !== original.item ? ' dirty' : '')}
        style={{ width: menu.width }}
        data-tooltip={item?.note || undefined}
        disabled={row.deleted}
        value={blank ? '' : row.item}
        onChange={(e) => choose(Number(e.target.value))}
      >
        {(expanded) => (
          <>
            {blank && placeholder()}
            {(expanded ? menu.choices : item?.selectable ? [item] : []).map((c) => (
              <option key={c.id} value={c.id} disabled={c.id !== row.item && used.has(c.id)}>
                {c.name}
              </option>
            ))}
            {!blank && !item?.selectable && (
              <option value={row.item} disabled>
                {item ? item.name + ' (existing only)' : unknown(row.item)}
              </option>
            )}
          </>
        )}
      </Picker>
    </td>
  );
}

type Editable = 'index' | 'class' | 'status' | 'durability' | 'count' | 'item';
type Pending = Partial<Record<Editable, number>>;
export type PendingRows = Partial<Record<Area, Record<number, Pending | undefined>>>;
type TableProps = ItemProps & {
  menu: Menu;
  rows: Row[];
  originals: Map<string, Row>;
  pending?: Pending;
  setPending: (fields?: Pending) => void;
};
function Table({
  menu,
  rows,
  originals,
  pending,
  setPending,
  offsets,
  data,
  area,
  edit,
  draft,
}: TableProps) {
  const { group: g, bases, choices } = menu;
  const spell = area === 'spells';
  const prefix = spell ? 'spell' : area === 'inventory' ? 'inv' : 'dep';
  const columns = headers(menu, area);
  const used = useMemo(
    () => new Set(g.maximum ? rows.filter((r) => !r.deleted).map((r) => r.item) : []),
    [g, rows],
  );
  const first = menu.byId.get(bases[0]?.default_item ?? choices[0]?.id ?? -1);
  const placeholderRow: Row = {
    key: 'pending',
    group: g.id,
    area,
    added: true,
    deleted: false,
    item: -1,
    count: 1,
    status: 0,
    index: 0,
    class: 0,
    durability: first?.durability ?? 200,
    ...pending,
  };
  function renderRow(row: Row, index: number) {
    const original = originals.get(row.key);
    const blank = row === placeholderRow;
    const change = async (field: Editable, value: number) => {
      if (!blank) return edit({ kind: 'row', key: row.key, field, value });
      if (field !== 'item') {
        setPending({ ...pending, [field]: value });
        return true;
      }
      // Submit any metadata entered before the item was chosen in the same transaction.
      const edits: Edit[] = [{ kind: 'add', area, group: g.id, item: value }];
      for (const [key, v] of Object.entries(pending!)) {
        if (key !== 'durability') edits.push({ kind: 'row', key: '@added', field: key, value: v });
      }
      const ok = await edit(edits);
      if (ok) setPending();
      return ok;
    };
    const picker = { row, original, menu, blank, choose: (id: number) => void change('item', id) };
    function numeric(k: Editable, className: string, label: string) {
      const count = k === 'count';
      return (
        <td
          hidden={count && !g.maximum}
          className={count && !g.maximum ? 'count-hidden' : undefined}
        >
          <Input
            label={label}
            disabled={row.deleted}
            className={className}
            value={row[k]}
            baseline={original?.[k]}
            draft={(changed) => {
              if (!blank) draft(changed, g.id);
            }}
            change={(s) => change(k, Number(s))}
            min={count ? 1 : undefined}
            max={count ? (g.maximum ?? 99) : undefined}
            clampOnInput={count}
          />
        </td>
      );
    }
    return (
      <tr
        key={row.key}
        data-key={row.key}
        aria-rowindex={index + 2}
        data-existing={!row.added}
        data-deleted={row.deleted || undefined}
        data-decomposed={bases.length ? 'true' : undefined}
        className={row.added ? 'row-added' : row.deleted ? 'row-deleted' : ''}
      >
        {bases.length ? (
          <UpgradeCells {...picker} />
        ) : (
          <ItemCell {...picker} prefix={prefix} used={used} />
        )}
        {spell ? (
          <>
            <td>
              <select
                aria-label="Status"
                className={
                  'spell-status' + (original && original.status !== row.status ? ' dirty' : '')
                }
                value={row.status}
                onChange={(e) => void change('status', Number(e.target.value))}
                disabled={row.deleted}
              >
                {data.statuses.map((status, i) => (
                  <option key={i} value={i}>
                    {status}
                  </option>
                ))}
              </select>
            </td>
            {numeric('index', 'inv-spell-misc1', 'Misc1')}
          </>
        ) : (
          numeric('count', prefix + '-count', 'Count')
        )}
        {area === 'inventory' &&
          (g.split ? (
            <>
              {numeric('class', 'inv-misc1hi', g.category === 'armor' ? 'Slot' : 'Class')}
              {numeric('index', 'inv-misc1lo', g.category === 'armor' ? 'Slot Idx' : 'Class Idx')}
            </>
          ) : (
            numeric('index', 'inv-misc1val', g.category === 'rings' ? 'Ring Slot' : 'Item Type')
          ))}
        {g.durable &&
          numeric(
            'durability',
            area === 'inventory' ? 'inv-durability' : 'inv-dep-durability',
            'DUR',
          )}
        <td>
          <button
            className={'row-del' + (row.deleted ? ' row-restore' : '')}
            aria-label={row.deleted ? 'Undo delete' : row.added ? 'Discard new row' : 'Delete row'}
            onClick={() => (blank ? setPending() : void edit({ kind: 'delete', key: row.key }))}
          >
            <Icon name={row.deleted ? 'restore' : row.added ? 'close' : 'trash'} />
          </button>
        </td>
      </tr>
    );
  }
  return (
    <div className="sub-tab-table-body">
      <table
        aria-rowcount={rows.length + (pending ? 2 : 1)}
        id={spell ? 'spellsTableBody' : undefined}
        className={
          spell ? 'grid-table' : 'grid-table ' + prefix + '-table' + (g.maximum ? '' : ' no-count')
        }
        {...attributes(g)}
      >
        <thead>
          <tr>{columns}</tr>
        </thead>
        <WindowedRows
          rows={pending ? [...rows, placeholderRow] : rows}
          renderRow={renderRow}
          columns={columns.length}
          position={area + '-' + g.id}
          offsets={offsets}
        />
      </table>
    </div>
  );
}

export function Items(
  props: ItemProps & {
    selection?: string;
    select: (key: string) => void;
    pending: Record<number, Pending | undefined>;
    setPending: (group: number, fields?: Pending) => void;
    drafting?: number;
  },
) {
  const { area, model, original, data, ask, dirtyGroups, pending, setPending } = props;
  const groups = data.groups.filter((g) => (g.category === 'spells') === (area === 'spells'));
  const current = groups.find((g) => groupKey(g) === props.selection) ?? groups[0]!;
  const active = groupKey(current);
  const menu = useMemo(() => menuFor(data, area, current), [data, area, current]);
  const actions = useRef<HTMLDivElement>(null);
  const originals = useMemo(() => new Map(original.rows.map((r) => [r.key, r])), [original]);
  const rows = useMemo(() => model.rows.filter((r) => r.area === area), [area, model]);
  const selectedRows = useMemo(() => rows.filter((r) => r.group === current.id), [rows, current]);
  function add() {
    if (
      area === 'storage' &&
      rows.filter((r) => !r.deleted).length + Object.values(pending).filter(Boolean).length >=
        data.storage_limit
    ) {
      ask({
        title: 'Storage Full',
        text:
          'Deposit is full (max ' +
          data.storage_limit +
          ' items). Remove items before adding more.',
        confirm: 'OK',
      });
      return;
    }
    if (!pending[current.id]) setPending(current.id, {});
    requestAnimationFrame(() => {
      const body = actions.current?.parentElement?.querySelector(
        area === 'spells'
          ? '.sub-tab-table-body'
          : '.tab-content:not([hidden]) .sub-tab-table-body',
      );
      if (body) body.scrollTop = body.scrollHeight;
    });
  }
  const table = (
    <Table
      {...props}
      menu={menu}
      rows={selectedRows}
      originals={originals}
      pending={pending[menu.group.id]}
      setPending={(fields) => setPending(menu.group.id, fields)}
    />
  );
  if (area === 'spells')
    return (
      <>
        <Fields {...props} tab="spells" />
        {table}
        <div className="sub-tab-actions" ref={actions}>
          <button id="addSpell" className="row-add" aria-label="Add spell" onClick={add}>
            <Icon name="plus" />
            Add Spell
          </button>
        </div>
      </>
    );
  return (
    <div className="sub-tab-container">
      <Tabs
        id={area + 'Groups'}
        name={area === 'inventory' ? 'Inventory categories' : 'Storage categories'}
        active={active}
        select={props.select}
        tabs={groups.map((group) => ({
          id: groupKey(group),
          label: group.label,
          dirty: dirtyGroups.has(group.id) || props.drafting === group.id,
          panel: group === current && table,
        }))}
      />
      <div className="sub-tab-actions" ref={actions}>
        <button
          className={'row-add ' + (area === 'inventory' ? 'inv-add' : 'dep-add')}
          data-tab={active}
          {...attributes(current)}
          onClick={add}
        >
          Add {current.label}
        </button>
        {area === 'inventory' && (
          <span
            className="inv-warning"
            data-tooltip={help['inv-warning']}
            data-tooltip-if-truncated="true"
          >
            {help['inv-warning']}
          </span>
        )}
      </div>
    </div>
  );
}
