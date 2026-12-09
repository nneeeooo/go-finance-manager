import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import currencyCodes from "currency-codes";
import mcc from "mcc";
import { useMemo, useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";

import { BankBadge } from "@/components/BankBadge";
import { useIsMobile } from "@/hooks/use-mobile";
import { formatMoney } from "@/lib/banks";
import { filterTransactionsBySelection } from "@/lib/chart-utils";
import { cn } from "@/lib/utils";
import { useDashboardStore } from "@/stores/dashboard-store";
import type { Transaction } from "@/types";

type TransactionsTableProps = {
  transactions: Transaction[];
};

// Desktop columns: category, description, bank, date, time, MCC, amount, currency
const COLUMNS = "grid grid-cols-[minmax(0,3fr)_minmax(0,4fr)_3rem_5rem_5rem_4rem_6rem_4rem]";

const category = (t: Transaction) => t.category || mcc.get(t.mcc)?.irs_description || "Unknown";
const date = (iso: string) => new Date(iso).toLocaleDateString("uk-UA");
const time = (iso: string) => new Date(iso).toLocaleTimeString("uk-UA", { hour12: false });
const amountColor = (amount: number) => (amount < 0 ? "" : "text-emerald-600 dark:text-emerald-400");

function TransactionsTable({ transactions }: TransactionsTableProps) {
  const bank = useDashboardStore((state) => state.bank);
  const selectedAccountId = useDashboardStore((state) => state.selectedAccountId);
  const fetched = useDashboardStore((state) => state.fetched);
  const isMobile = useIsMobile();

  const parentRef = useRef<HTMLDivElement>(null);

  const filteredTransactions = useMemo(
    () => filterTransactionsBySelection(transactions, bank, selectedAccountId),
    [transactions, bank, selectedAccountId],
  );

  const rowVirtualizer = useVirtualizer({
    count: filteredTransactions.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => (isMobile ? 60 : 40),
    overscan: 10,
  });

  if (filteredTransactions.length === 0) {
    if (!fetched) return null; // still loading
    return <p className="p-6 text-center text-sm text-muted-foreground">No operations yet. Import a statement to see them here.</p>;
  }

  // Phones: one two-line row per operation instead of an eight-column table
  if (isMobile) {
    return (
      <div ref={parentRef} className="h-full overflow-auto">
        <ul className="relative" style={{ height: `${rowVirtualizer.getTotalSize()}px` }}>
          {rowVirtualizer.getVirtualItems().map((virtualRow) => {
            const t = filteredTransactions[virtualRow.index];
            return (
              <li
                key={t.id}
                ref={rowVirtualizer.measureElement}
                data-index={virtualRow.index}
                className="absolute inset-x-0 top-0 flex items-center gap-3 border-b px-3 py-2"
                style={{ transform: `translateY(${virtualRow.start}px)` }}
              >
                <BankBadge bank={t.bank_id} className="size-8" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm">{t.description}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    {date(t.occurred_at)} · {category(t)}
                  </span>
                </span>
                <span className={cn("shrink-0 text-sm font-medium tabular-nums", amountColor(t.amount))}>
                  {formatMoney(t.amount, t.currency)}
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col">
      <Table className="w-full table-fixed">
        <TableHeader className="block bg-background border-b rounded-t-lg">
          <TableRow className={cn("rounded-t-lg *:flex *:items-center", COLUMNS)}>
            <TableHead>Category</TableHead>
            <TableHead>Description</TableHead>
            <TableHead>Bank</TableHead>
            <TableHead>Date</TableHead>
            <TableHead>Time</TableHead>
            <TableHead>MCC</TableHead>
            <TableHead className="justify-end">Amount</TableHead>
            <TableHead>Currency</TableHead>
          </TableRow>
        </TableHeader>
      </Table>

      <div ref={parentRef} className="min-h-0 flex-1 overflow-auto">
        <Table className="w-full table-fixed">
          <TableBody className="relative block" style={{ height: `${rowVirtualizer.getTotalSize()}px` }}>
            {rowVirtualizer.getVirtualItems().map((virtualRow) => {
              const t = filteredTransactions[virtualRow.index];
              return (
                <TableRow
                  className={cn("absolute inset-x-0 top-0 items-center", COLUMNS)}
                  key={t.id}
                  ref={rowVirtualizer.measureElement}
                  data-index={virtualRow.index}
                  style={{ transform: `translateY(${virtualRow.start}px)` }}
                >
                  <TableCell>
                    <div className="truncate">{category(t)}</div>
                  </TableCell>
                  <TableCell>
                    <div className="truncate" title={t.description}>
                      {t.description}
                    </div>
                  </TableCell>
                  <TableCell>
                    <BankBadge bank={t.bank_id} className="size-6 text-[8px]" />
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{date(t.occurred_at)}</TableCell>
                  <TableCell className="whitespace-nowrap">{time(t.occurred_at)}</TableCell>
                  <TableCell>{t.mcc}</TableCell>
                  <TableCell className={cn("whitespace-nowrap text-right tabular-nums", amountColor(t.amount))}>
                    {(t.amount / 100).toFixed(2)}
                  </TableCell>
                  <TableCell>{currencyCodes.number(String(t.currency))?.code ?? t.currency}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

export default TransactionsTable;
