import {
  type Cell,
  flexRender,
  type Header,
  type Table as ReactTable,
} from "@tanstack/react-table";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  type DataTableCellMeta,
  getDataTableCellDetails,
  getDataTableCellType,
  getDataTableCellValueText,
  isDataTableCellExpandable,
} from "@/lib/data-table-cell";
import { DEFAULT_DATA_TABLE_COLUMN_WIDTH } from "@/lib/data-table-column-width";

interface DataTableProps<TData> {
  table: ReactTable<TData>;
}

function DataTable<TData>({ table }: DataTableProps<TData>) {
  const parentRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  const { rows } = table.getRowModel();
  const visibleColumns = table.getVisibleLeafColumns();
  const leafHeaders = table.getLeafHeaders();

  const [openCellId, setOpenCellId] = useState<string | null>(null);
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

    if (scrollHeight > clientHeight) {
      const ratio = clientHeight / scrollHeight;
      const trackHeight = clientHeight - 8;
      const nextHeight = Math.max(ratio * trackHeight, 24);
      setThumbHeight(nextHeight);
      setThumbTop(
        (scrollTop / (scrollHeight - clientHeight)) *
          (trackHeight - nextHeight),
      );
    } else {
      setThumbHeight(0);
    }

    if (scrollWidth > clientWidth) {
      const ratio = clientWidth / scrollWidth;
      const trackWidth = clientWidth - 8;
      const nextWidth = Math.max(ratio * trackWidth, 24);
      setThumbWidth(nextWidth);
      setThumbLeft(
        (scrollLeft / (scrollWidth - clientWidth)) * (trackWidth - nextWidth),
      );
    } else {
      setThumbWidth(0);
    }
  }, []);

  const handleScroll = useCallback(() => {
    setOpenCellId(null);
    syncThumb();
  }, [syncThumb]);

  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 36,
    overscan: 2,
  });
  const columnVirtualizer = useVirtualizer({
    count: visibleColumns.length,
    getScrollElement: () => parentRef.current,
    estimateSize: (index) =>
      visibleColumns[index]?.getSize() ?? DEFAULT_DATA_TABLE_COLUMN_WIDTH,
    horizontal: true,
    overscan: 3,
  });
  const virtualRows = rowVirtualizer.getVirtualItems();
  const virtualColumns = columnVirtualizer.getVirtualItems();
  const virtualPaddingLeft = virtualColumns[0]?.start ?? 0;
  const virtualPaddingRight =
    virtualColumns.length > 0
      ? columnVirtualizer.getTotalSize() -
        virtualColumns[virtualColumns.length - 1].end
      : 0;
  const virtualColumnSpan =
    virtualColumns.length +
    (virtualPaddingLeft > 0 ? 1 : 0) +
    (virtualPaddingRight > 0 ? 1 : 0);
  const columnLayoutSignature = useMemo(
    () =>
      visibleColumns
        .map((column) => `${column.id}:${column.getSize()}`)
        .join("|"),
    [visibleColumns],
  );

  useEffect(() => {
    const observer = new ResizeObserver(() => {
      syncThumb();
    });
    const scrollElement = parentRef.current;
    const tableElement = tableRef.current;

    if (scrollElement) {
      observer.observe(scrollElement);
    }

    if (tableElement) {
      observer.observe(tableElement);
    }

    syncThumb();

    return () => {
      observer.disconnect();
    };
  }, [syncThumb]);

  useEffect(() => {
    columnVirtualizer.measure();
    syncThumb();
  }, [columnLayoutSignature, columnVirtualizer, syncThumb]);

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
        onScroll={handleScroll}
        className="data-table-scroll h-full min-h-0 overflow-auto bg-background tabular-nums"
      >
        <table
          ref={tableRef}
          data-testid="data-table-table"
          className="min-w-full table-fixed text-sm"
          style={{
            width: columnVirtualizer.getTotalSize(),
          }}
        >
          <TableHeader
            data-testid="data-table-header"
            className="sticky top-0 z-10 bg-[color-mix(in_srgb,var(--background)_94%,var(--muted))]"
          >
            <TableRow>
              {virtualPaddingLeft > 0 ? (
                <TableHead
                  aria-hidden="true"
                  style={getVirtualPaddingCellStyle(virtualPaddingLeft)}
                  className="p-0"
                />
              ) : null}
              {virtualColumns.map((virtualColumn) => {
                const header = leafHeaders[virtualColumn.index];

                if (!header) {
                  return null;
                }

                return <DataTableHeaderCell key={header.id} header={header} />;
              })}
              {virtualPaddingRight > 0 ? (
                <TableHead
                  aria-hidden="true"
                  style={getVirtualPaddingCellStyle(virtualPaddingRight)}
                  className="p-0"
                />
              ) : null}
            </TableRow>
          </TableHeader>
          <TableBody data-testid="data-table-virtual-list">
            {rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={Math.max(visibleColumns.length, 1)} />
              </TableRow>
            ) : (
              <>
                {virtualRows.length > 0 && (
                  <tr>
                    <td
                      colSpan={Math.max(virtualColumnSpan, 1)}
                      style={{
                        height: virtualRows[0].start,
                        padding: 0,
                        border: "none",
                      }}
                    />
                  </tr>
                )}
                {virtualRows.map((virtualRow) => {
                  const row = rows[virtualRow.index];
                  const visibleCells = row.getVisibleCells();
                  return (
                    <TableRow
                      key={row.id}
                      data-testid="data-table-row"
                      data-row-id={row.id}
                      data-row-index={virtualRow.index}
                      className={`${virtualRow.index % 2 === 0 ? "bg-background" : "bg-muted/[0.18]"} hover:bg-muted/60`}
                      style={{ height: virtualRow.size }}
                    >
                      {virtualPaddingLeft > 0 ? (
                        <TableCell
                          aria-hidden="true"
                          style={getVirtualPaddingCellStyle(virtualPaddingLeft)}
                          className="p-0"
                        />
                      ) : null}
                      {virtualColumns.map((virtualColumn) => {
                        const cell = visibleCells[virtualColumn.index];

                        if (!cell) {
                          return null;
                        }

                        return (
                          <DataTableValueCell
                            key={cell.id}
                            cell={cell}
                            isOpen={openCellId === cell.id}
                            onOpenChange={(nextOpen) =>
                              setOpenCellId(nextOpen ? cell.id : null)
                            }
                          />
                        );
                      })}
                      {virtualPaddingRight > 0 ? (
                        <TableCell
                          aria-hidden="true"
                          style={getVirtualPaddingCellStyle(
                            virtualPaddingRight,
                          )}
                          className="p-0"
                        />
                      ) : null}
                    </TableRow>
                  );
                })}
                {virtualRows.length > 0 && (
                  <tr>
                    <td
                      colSpan={Math.max(virtualColumnSpan, 1)}
                      style={{
                        height:
                          rowVirtualizer.getTotalSize() -
                          virtualRows[virtualRows.length - 1].end,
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

      {thumbWidth > 0 && (
        <div
          data-testid="data-table-horizontal-scrollbar"
          className={`pointer-events-none absolute right-1 bottom-0.5 left-1 h-[6px] rounded-full transition-opacity duration-200 ${isHovered ? "opacity-100" : "opacity-0"}`}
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

type DataTableHeaderCellProps<TData> = {
  header: Header<TData, unknown>;
};

function DataTableHeaderCell<TData>({
  header,
}: DataTableHeaderCellProps<TData>) {
  return (
    <TableHead
      data-testid="data-table-column-header"
      data-column-id={header.id}
      style={getSizedColumnStyle(header.getSize())}
      className="border-r border-border/40 px-4 py-2 text-[12px] font-medium tracking-[0.01em] text-muted-foreground last:border-r-0 select-text!"
    >
      {flexRender(header.column.columnDef.header, header.getContext())}
    </TableHead>
  );
}

type DataTableValueCellProps<TData> = {
  cell: Cell<TData, unknown>;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
};

function DataTableValueCell<TData>({
  cell,
  isOpen,
  onOpenChange,
}: DataTableValueCellProps<TData>) {
  const rawValue = cell.getValue();
  const columnMeta = cell.column.columnDef.meta as
    | DataTableCellMeta
    | undefined;
  const isExpandable = isDataTableCellExpandable(rawValue);
  const valueType = getDataTableCellType(rawValue, columnMeta?.dataType);
  const valueText = getDataTableCellValueText(rawValue);
  const valueDetails = getDataTableCellDetails(rawValue);
  const columnLabel = getColumnLabel(
    cell.column.columnDef.header,
    cell.column.id,
  );

  return (
    <TableCell
      data-testid="data-table-cell"
      data-cell-id={cell.id}
      data-column-id={cell.column.id}
      data-row-id={cell.row.id}
      style={getSizedColumnStyle(cell.column.getSize())}
      className="overflow-hidden px-4"
    >
      {isExpandable ? (
        <Popover open={isOpen} onOpenChange={onOpenChange}>
          <PopoverTrigger asChild>
            <button
              type="button"
              data-testid="data-table-cell-trigger"
              data-cell-id={cell.id}
              data-column-id={cell.column.id}
              data-row-id={cell.row.id}
              className="focus-visible:ring-ring/50 block w-full cursor-pointer truncate text-left outline-none transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:outline-1"
            >
              {flexRender(cell.column.columnDef.cell, cell.getContext())}
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            side="bottom"
            sideOffset={4}
            withArrow
            data-testid="data-table-cell-popover"
            data-cell-id={cell.id}
            data-column-id={cell.column.id}
            data-row-id={cell.row.id}
            className="w-fit min-w-[16rem] max-w-[40rem] p-0"
          >
            <div className="border-b border-border/60 px-4 py-3">
              <div className="flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <div className="text-[10px] font-medium tracking-[0.12em] text-muted-foreground uppercase">
                    Column
                  </div>
                  <div className="truncate text-sm font-medium text-foreground">
                    {columnLabel}
                  </div>
                </div>
                <div className="rounded-full border border-border/70 bg-muted/[0.3] px-2.5 py-1 font-mono text-[11px] leading-none text-muted-foreground">
                  {valueType}
                </div>
              </div>
              {valueDetails.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {valueDetails.map((detail) => (
                    <div
                      key={detail.label}
                      className="rounded-full border border-border/60 bg-background px-2.5 py-1 text-[11px] text-muted-foreground"
                    >
                      {detail.label}: {detail.value}
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div
              data-testid="data-table-cell-popover-scroll"
              className="max-h-[min(60vh,28rem)] overflow-auto"
            >
              <pre
                data-testid="data-table-cell-popover-value"
                className="force-select-text min-w-0 px-4 py-3 font-mono text-[12px] leading-5 whitespace-pre-wrap break-words text-foreground"
              >
                {valueText}
              </pre>
            </div>
          </PopoverContent>
        </Popover>
      ) : (
        <div className="truncate select-text!">
          {flexRender(cell.column.columnDef.cell, cell.getContext())}
        </div>
      )}
    </TableCell>
  );
}

function getColumnLabel(header: unknown, columnId: string): string {
  if (typeof header === "string" && header.trim()) {
    return header;
  }

  return columnId;
}

function getSizedColumnStyle(size: number): {
  maxWidth: number;
  minWidth: number;
  width: number;
} {
  return {
    width: size,
    minWidth: size,
    maxWidth: size,
  };
}

function getVirtualPaddingCellStyle(width: number): {
  maxWidth: number;
  minWidth: number;
  padding: number;
  width: number;
} {
  return {
    ...getSizedColumnStyle(width),
    padding: 0,
  };
}

export default DataTable;
