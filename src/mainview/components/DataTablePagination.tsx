import { Table } from "@tanstack/react-table";
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  RefreshCwIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";

// Define props, primarily the TanStack Table instance
interface DataTablePaginationProps<TData> {
  table: Table<TData>;
  totalRowCount?: number | null; // Pass total rows if available
  disabled?: boolean;
  loading?: boolean;
  onRefresh?: () => void;
  refreshing?: boolean;
}

export function DataTablePagination<TData>({
  table,
  totalRowCount,
  disabled,
  loading,
  onRefresh,
  refreshing,
}: DataTablePaginationProps<TData>) {
  const { pageIndex, pageSize } = table.getState().pagination;

  // Calculate display range
  const firstRowIndex = pageIndex * pageSize + 1;
  const lastRowIndex = Math.min(
    firstRowIndex + pageSize - 1,
    totalRowCount ?? Number.MAX_SAFE_INTEGER, // Use totalRowCount if provided
  );

  // Determine total pages accurately if totalRowCount is known
  const calculatedPageCount = totalRowCount
    ? Math.ceil(totalRowCount / pageSize)
    : table.getPageCount(); // Fallback to table's potentially estimated page count

  return (
    <div
      data-testid="data-table-pagination"
      className="flex items-center space-x-1.5"
    >
      {/* Row range display */}
      {!loading && (
        <div
          data-testid="data-table-pagination-range"
          className="flex items-center justify-center text-[11px] font-medium whitespace-nowrap select-text! text-muted-foreground"
        >
          {totalRowCount != null && totalRowCount > 0 // Check if totalRowCount is known and > 0
            ? `${firstRowIndex} - ${lastRowIndex} of ${totalRowCount}`
            : `${table.getRowCount()} rows`}
        </div>
      )}

      {/* Navigation buttons */}
      <div className="flex items-center space-x-1">
        <Button
          variant="ghost"
          className="hidden lg:flex"
          data-testid="data-table-pagination-first-button"
          onClick={() => table.setPageIndex(0)}
          disabled={!table.getCanPreviousPage() || disabled}
          title="Go to first page"
          size="icon"
        >
          <span className="sr-only">Go to first page</span>
          <ChevronsLeft className="size-3.5" />
        </Button>
        <Button
          variant="ghost"
          data-testid="data-table-pagination-previous-button"
          onClick={() => table.previousPage()}
          disabled={!table.getCanPreviousPage() || disabled}
          title="Go to previous page"
          size="icon"
        >
          <span className="sr-only">Go to previous page</span>
          <ChevronLeft className="size-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          data-testid="data-table-pagination-next-button"
          onClick={() => table.nextPage()}
          disabled={!table.getCanNextPage() || disabled}
          title="Go to next page"
        >
          <span className="sr-only">Go to next page</span>
          <ChevronRight className="size-3.5" />
        </Button>
        <Button
          variant="ghost"
          className="hidden lg:flex"
          data-testid="data-table-pagination-last-button"
          onClick={() =>
            table.setPageIndex(
              calculatedPageCount > 0 ? calculatedPageCount - 1 : 0,
            )
          }
          disabled={!table.getCanNextPage() || disabled}
          title="Go to last page"
          size="icon"
        >
          <span className="sr-only">Go to last page</span>
          <ChevronsRight className="size-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          data-testid="data-table-pagination-refresh-button"
          onClick={onRefresh}
          disabled={!onRefresh || disabled || refreshing}
          title="Refresh current page"
        >
          <span className="sr-only">Refresh current page</span>
          <RefreshCwIcon
            className={`size-3.5 ${refreshing ? "animate-spin" : ""}`}
          />
        </Button>
      </div>
    </div>
  );
}
