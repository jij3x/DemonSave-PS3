import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { Row } from '../backend/generated';

export type ScrollOffsets = RefObject<Map<string, number>>;

const overscan = 6;

// The grid has one line of fixed-size controls per row. Keep the native table,
// sticky header and scrollbar, using empty space for the off-screen records.
export function WindowedRows({
  rows,
  columns,
  renderRow,
  offsets,
  position,
}: {
  rows: Row[];
  columns: number;
  renderRow: (row: Row, index: number) => ReactNode;
  offsets: ScrollOffsets;
  position: string;
}) {
  const body = useRef<HTMLTableSectionElement>(null);
  const [range, setRange] = useState({ start: 0, end: 28, height: 36 });
  const [focused, focus] = useState<string>();
  const large = rows.length > 48;
  useLayoutEffect(() => {
    const element = body.current!.closest<HTMLDivElement>('.sub-tab-table-body')!;
    element.scrollTop = offsets.current.get(position) ?? 0;
    function measure() {
      offsets.current.set(position, element.scrollTop);
      if (!large) return;
      const height =
        body.current!.querySelector('tr[data-existing]')!.getBoundingClientRect().height || 36;
      // WebKit can report negative positions during elastic overscroll.
      const first = Math.max(0, Math.floor(element.scrollTop / height));
      const start = Math.max(0, first - overscan);
      const end = first + Math.ceil(element.clientHeight / height) + overscan + 1;
      setRange((old) =>
        old.start === start && old.end === end && old.height === height
          ? old
          : { start, end, height },
      );
    }
    measure();
    element.addEventListener('scroll', measure);
    const observer = typeof ResizeObserver !== 'undefined' && new ResizeObserver(measure);
    if (observer) observer.observe(element);
    return () => {
      element.removeEventListener('scroll', measure);
      if (observer) observer.disconnect();
    };
  }, [large, offsets, position]);

  const start = large ? Math.min(range.start, rows.length - 1) : 0;
  const end = large ? Math.min(range.end, rows.length) : rows.length;
  const visible: ReactNode[] = [];
  let cursor = 0;
  function space(until: number) {
    if (until > cursor) {
      visible.push(
        <tr key={'space-' + cursor} aria-hidden="true" className="row-spacer">
          <td colSpan={columns} style={{ height: (until - cursor) * range.height }} />
        </tr>,
      );
    }
  }
  function show(i: number) {
    space(i);
    visible.push(renderRow(rows[i]!, i));
    cursor = i + 1;
  }
  // Unmounting a focused input would discard its uncommitted text without
  // firing blur. Keep that one row at its real position during a long scroll.
  const pinned = large && focused ? rows.findIndex((r) => r.key === focused) : -1;
  if (pinned >= 0 && pinned < start) show(pinned);
  for (let i = start; i < end; i++) show(i);
  if (pinned >= end) show(pinned);
  space(rows.length);
  return (
    <tbody
      ref={body}
      onFocus={large ? (e) => focus(e.target.closest('tr')?.dataset.key) : undefined}
      onBlur={large ? () => focus(undefined) : undefined}
    >
      {visible}
    </tbody>
  );
}
