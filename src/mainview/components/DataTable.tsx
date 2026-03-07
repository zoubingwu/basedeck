import { flexRender, Table as ReactTable } from "@tanstack/react-table";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useCallback, useRef, useState } from "react";
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

interface DataTableProps<TData> {
  table: ReactTable<TData>;
}

function DataTable<TData>({ table }: DataTableProps<TData>) {
  const parentRef = useRef<HTMLDivElement>(null);
  const { rows } = table.getRowModel();

  const [thumbTop, setThumbTop] = useState(0);
  const [thumbHeight, setThumbHeight] = useState(0);
  const [thumbLeft, setThumbLeft] = useState(0);
  const [thumbWidth, setThumbWidth] = useState(0);
  const [isHovered, setIsHovered] = useState(false);

  const syncThumb = useCallback(() => {
    const el = parentRef.current;
    if (!el) return;
    const {
      scrollTop,
      scrollHeight,
      clientHeight,
      scrollLeft,
      scrollWidth,
      clientWidth,
    } = el;

    // Vertical
    if (scrollHeight > clientHeight) {
      const ratio = clientHeight / scrollHeight;
      const trackH = clientHeight - 8;
      const h = Math.max(ratio * trackH, 24);
      setThumbHeight(h);
      setThumbTop((scrollTop / (scrollHeight - clientHeight)) * (trackH - h));
    } else {
      setThumbHeight(0);
    }

    // Horizontal
    if (scrollWidth > clientWidth) {
      const ratio = clientWidth / scrollWidth;
      const trackW = clientWidth - 8;
      const w = Math.max(ratio * trackW, 24);
      setThumbWidth(w);
      setThumbLeft((scrollLeft / (scrollWidth - clientWidth)) * (trackW - w));
    } else {
      setThumbWidth(0);
    }
  }, []);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 36,
    overscan: 2,
  });

  return (
    <div
      data-testid="data-table"
      className="group/scroll relative h-full min-h-0"
      onMouseEnter={() => {
        setIsHovered(true);
        syncThumb();
      }}
      onMouseLeave={() => setIsHovered(false)}
    >
      <div
        ref={parentRef}
        data-testid="data-table-scroll"
        onScroll={syncThumb}
        className="data-table-scroll h-full min-h-0 overflow-auto bg-background tabular-nums"
      >
        <table data-testid="data-table-table" className="min-w-full text-sm">
          <TableHeader
            data-testid="data-table-header"
            className="sticky top-0 z-10 bg-[color-mix(in_srgb,var(--background)_94%,var(--muted))]"
          >
            {table.getHeaderGroups().map((headerGroup) => (
              <TableRow key={headerGroup.id}>
                {headerGroup.headers.map((header) => (
                  <TableHead
                    key={header.id}
                    data-testid="data-table-column-header"
                    data-column-id={header.id}
                    style={{
                      width:
                        header.getSize() === Number.MAX_SAFE_INTEGER
                          ? "auto"
                          : header.getSize(),
                    }}
                    className="border-r border-border/40 px-4 py-2 text-[12px] font-medium tracking-[0.01em] text-muted-foreground last:border-r-0 select-text!"
                  >
                    {flexRender(
                      header.column.columnDef.header,
                      header.getContext(),
                    )}
                  </TableHead>
                ))}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody data-testid="data-table-virtual-list">
            {rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={table.getAllColumns().length} />
              </TableRow>
            ) : (
              <>
                {virtualizer.getVirtualItems().length > 0 && (
                  <tr>
                    <td
                      style={{
                        height: virtualizer.getVirtualItems()[0].start,
                        padding: 0,
                        border: "none",
                      }}
                    />
                  </tr>
                )}
                {virtualizer.getVirtualItems().map((virtualRow) => {
                  const row = rows[virtualRow.index];
                  return (
                    <TableRow
                      key={row.id}
                      data-testid="data-table-row"
                      data-row-id={row.id}
                      data-row-index={virtualRow.index}
                      className={`${virtualRow.index % 2 === 0 ? "bg-background" : "bg-muted/[0.18]"}  hover:bg-muted/60`}
                      style={{ height: virtualRow.size }}
                    >
                      {row.getVisibleCells().map((cell) => (
                        <TableCell
                          key={cell.id}
                          data-testid="data-table-cell"
                          data-column-id={cell.column.id}
                          style={{ width: cell.column.getSize() }}
                          className="max-w-[250px] truncate overflow-hidden px-4 select-text!"
                        >
                          {flexRender(
                            cell.column.columnDef.cell,
                            cell.getContext(),
                          )}
                        </TableCell>
                      ))}
                    </TableRow>
                  );
                })}
                {virtualizer.getVirtualItems().length > 0 && (
                  <tr>
                    <td
                      style={{
                        height:
                          virtualizer.getTotalSize() -
                          virtualizer.getVirtualItems()[
                            virtualizer.getVirtualItems().length - 1
                          ].end,
                        padding: 0,
                        border: "none",
                      }}
                    />
                  </tr>
                )}
              </>
            )}
          </TableBody>
        </table>
      </div>

      {rows.length === 0 && (
        <div
          data-testid="data-table-empty-state"
          className="pointer-events-none absolute inset-0 flex items-center justify-center text-muted-foreground"
        >
          No data
        </div>
      )}

      {/* Custom vertical scrollbar */}
      {thumbHeight > 0 && (
        <div
          data-testid="data-table-vertical-scrollbar"
          className={`pointer-events-none absolute top-1 right-0.5 bottom-1 w-[6px] rounded-full transition-opacity duration-200 ${isHovered ? "opacity-100" : "opacity-0"}`}
        >
          <div
            className="absolute w-full rounded-full bg-border/80"
            style={{ height: thumbHeight, top: thumbTop }}
          />
        </div>
      )}

      {/* Custom horizontal scrollbar */}
      {thumbWidth > 0 && (
        <div
          data-testid="data-table-horizontal-scrollbar"
          className={`pointer-events-none absolute bottom-0.5 left-1 right-1 h-[6px] rounded-full transition-opacity duration-200 ${isHovered ? "opacity-100" : "opacity-0"}`}
        >
          <div
            className="absolute h-full rounded-full bg-border/80"
            style={{ width: thumbWidth, left: thumbLeft }}
          />
        </div>
      )}
    </div>
  );
}

export default DataTable;
