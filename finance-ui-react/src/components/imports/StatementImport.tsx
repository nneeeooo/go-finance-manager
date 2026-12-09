import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, FileSpreadsheet, Loader2, Plus, Upload, X } from "lucide-react";
import { toast } from "sonner";

import { AccountPicker } from "@/components/AccountPicker";
import { BankBadge } from "@/components/BankBadge";
import { LoginRequired, PageHeader } from "@/components/PageHeader";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { apiError, apiFetch } from "@/lib/api";
import { formatMoney } from "@/lib/banks";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/stores/auth-store";
import { useDashboardStore } from "@/stores/dashboard-store";

type Row = { date: string; category: string; description: string; amount: number; currency: string };
type Result = { total: number; new: number; dry_run: boolean; from: string; to: string; preview: Row[] };

const CURRENCY_NUMBER: Record<string, number> = { UAH: 980, USD: 840, EUR: 978, PLN: 985 };
const day = (iso: string) => new Date(iso).toLocaleDateString("uk-UA");
const isXlsx = (f: File) => f.name.toLowerCase().endsWith(".xlsx");
const MAX_BYTES = 10 << 20; // the API's limit for all files of one request

// The banks whose statements are uploaded as .xlsx (bank ids as the API stores them)
const KINDS = {
  2: { name: "PrivatBank", endpoint: "/imports/privatbank", help: "Privat24 → Card → Statement → Excel (.xlsx)." },
  5: { name: "Власний Рахунок", endpoint: "/imports/vstbank", help: "«Виписка по рахунку» → Excel (.xlsx). Also updates the card's credit limit and balance." },
} as const;
export type StatementBank = keyof typeof KINDS;

/**
 * Pick the account (auto when the bank has one), drop the files: the check runs by itself and shows what is new,
 * then one tap imports it.
 */
export function StatementImport({ bank, preselected }: { bank: StatementBank; preselected?: string }) {
  const kind = KINDS[bank];
  const navigate = useNavigate();
  const user = useAuthStore((state) => state.user);
  const initialized = useAuthStore((state) => state.initialized);
  const allAccounts = useDashboardStore((state) => state.accounts);
  const accounts = useMemo(() => allAccounts.filter((a) => a.bank === bank), [allAccounts, bank]);
  const fetchAccounts = useDashboardStore((state) => state.fetchAccounts);
  const resetTransactions = useDashboardStore((state) => state.resetTransactions);

  const [picked, setPicked] = useState(preselected ?? "");
  const [files, setFiles] = useState<File[]>([]);
  const [preview, setPreview] = useState<Result | null>(null);
  const [busy, setBusy] = useState<"check" | "import" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const request = useRef(0); // a newer check makes an older answer stale

  // The only account of this bank needs no picking
  const accountId = picked || (accounts.length === 1 ? accounts[0].id : "");

  useEffect(() => {
    if (initialized && user) fetchAccounts().catch(console.error);
  }, [initialized, user, fetchAccounts]);

  const send = (dryRun: boolean, list: File[], account: string) => {
    const form = new FormData();
    form.append("account_id", account);
    for (const f of list) form.append("file", f); // overlapping statements count each operation once
    return apiFetch(`${kind.endpoint}${dryRun ? "?dry_run=true" : ""}`, { method: "POST", body: form });
  };

  /** Dry run: how many operations are new. Runs whenever the files or the account change. */
  const check = async (list: File[], account: string) => {
    const id = ++request.current;
    setPreview(null);
    setError(null);
    setBusy(null); // an older check may still be running: its answer is ignored now
    if (list.length === 0 || !account) return;
    if (list.reduce((n, f) => n + f.size, 0) > MAX_BYTES) {
      setError("The files are over 10 MB together: import them in parts.");
      return;
    }
    setBusy("check");
    const response = await send(true, list, account);
    if (id !== request.current) return;
    setBusy(null);
    if (!response.ok) setError(await apiError(response));
    else setPreview(await response.json());
  };

  const addFiles = (incoming: File[]) => {
    const rejected = incoming.filter((f) => !isXlsx(f));
    if (rejected.length) toast.error(`Only .xlsx statements: skipped ${rejected.map((f) => f.name).join(", ")}`);
    const known = new Set(files.map((f) => `${f.name}:${f.size}`));
    const next = [...files, ...incoming.filter((f) => isXlsx(f) && !known.has(`${f.name}:${f.size}`))];
    setFiles(next);
    check(next, accountId);
  };

  const removeFile = (index: number) => {
    const next = files.filter((_, i) => i !== index);
    setFiles(next);
    check(next, accountId);
  };

  const importNow = async () => {
    if (!preview) return;
    setBusy("import");
    const response = await send(false, files, accountId);
    setBusy(null);
    if (!response.ok) {
      setError(await apiError(response));
      return;
    }
    const result: Result = await response.json();
    toast.success(`Imported ${result.new} new of ${result.total} operations`, {
      description: `${day(result.from)} – ${day(result.to)}`,
      action: { label: "Dashboard", onClick: () => navigate({ to: "/" }) },
    });
    setFiles([]);
    setPreview(null);
    resetTransactions(); // the dashboard reloads with the new operations; this clears the accounts too
    fetchAccounts().catch(console.error);
  };

  if (!initialized) return <Skeleton className="h-64 w-full" />;
  if (!user) return <LoginRequired />;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pb-4 [&>*]:shrink-0">
      <PageHeader title={`Import ${kind.name} statement`} description={kind.help} />

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <BankBadge bank={bank} className="size-7" />
            Statement
          </CardTitle>
          <CardDescription>One or several files. Operations already imported are skipped.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {accounts.length !== 1 && (
            <div className="flex flex-col gap-1.5">
              <Label>Account</Label>
              <AccountPicker
                accounts={accounts}
                value={accountId}
                onChange={(id) => {
                  setPicked(id);
                  check(files, id);
                }}
              />
              {accounts.length === 0 && (
                <Link to="/accounts" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "self-start")}>
                  <Plus />
                  Add a {kind.name} account first
                </Link>
              )}
            </div>
          )}

          {accounts.length > 0 && (
            <>
          {/* Drop zone: the whole area is the file picker's button, so a tap works on phones too */}
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              addFiles(Array.from(e.dataTransfer.files));
            }}
            className={cn(
              "flex flex-col items-center gap-2 rounded-lg border-2 border-dashed p-6 text-center transition-colors hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
              dragging && "border-primary bg-muted/50",
            )}
          >
            <Upload className="size-6 text-muted-foreground" />
            <span className="text-sm font-medium">
              <span className="hidden sm:inline">Drop .xlsx statements here or </span>
              <span className="underline">choose files</span>
            </span>
            <span className="text-xs text-muted-foreground">Up to 10 MB together</span>
          </button>
          <input
            ref={inputRef}
            type="file"
            multiple
            hidden
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(e) => {
              addFiles(Array.from(e.target.files ?? []));
              e.target.value = ""; // the same file can be picked again after removing it
            }}
          />

          {files.length > 0 && (
            <ul className="flex flex-wrap gap-2">
              {files.map((f, i) => (
                <li key={`${f.name}:${f.size}`} className="flex max-w-full items-center gap-1.5 rounded-md border bg-muted/40 py-1 pr-1 pl-2 text-sm">
                  <FileSpreadsheet className="size-4 shrink-0 text-muted-foreground" />
                  <span className="truncate">{f.name}</span>
                  <Button variant="ghost" size="icon-xs" aria-label={`Remove ${f.name}`} onClick={() => removeFile(i)} disabled={busy === "import"}>
                    <X />
                  </Button>
                </li>
              ))}
            </ul>
          )}

          {busy === "check" && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              Checking what is new…
            </p>
          )}
          {files.length > 0 && !accountId && <p className="text-sm text-muted-foreground">Choose the account to check the files.</p>}
            </>
          )}
        </CardContent>
      </Card>

      {error && (
        <Alert variant="destructive">
          <AlertCircle />
          <AlertTitle>Could not read the statement</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {preview && (
        <Card>
          <CardHeader>
            <CardTitle>
              {preview.new} new of {preview.total} operations
            </CardTitle>
            <CardDescription>
              {day(preview.from)} – {day(preview.to)}
              {preview.new === 0 && " · everything is already imported"}
            </CardDescription>
            <CardAction>
              <Button onClick={importNow} disabled={busy !== null || preview.new === 0}>
                {busy === "import" ? <Loader2 className="animate-spin" /> : <Upload />}
                Import {preview.new > 0 ? preview.new : ""}
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent>
            {/* Phones: a list; wider screens: a table */}
            <ul className="divide-y sm:hidden">
              {preview.preview.map((r, i) => (
                <li key={i} className="flex items-center gap-3 py-2">
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm">{r.description}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {day(r.date)} · {r.category}
                    </span>
                  </span>
                  <Amount row={r} />
                </li>
              ))}
            </ul>
            <Table className="hidden sm:table">
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Description</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {preview.preview.map((r, i) => (
                  <TableRow key={i}>
                    <TableCell className="tabular-nums text-muted-foreground">{new Date(r.date).toLocaleString("uk-UA")}</TableCell>
                    <TableCell className="max-w-64 truncate" title={r.description}>
                      {r.description}
                    </TableCell>
                    <TableCell className="text-muted-foreground">{r.category}</TableCell>
                    <TableCell className="text-right">
                      <Amount row={r} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {preview.total > preview.preview.length && (
              <p className="mt-2 text-xs text-muted-foreground">
                Newest {preview.preview.length} of {preview.total} shown.
              </p>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function Amount({ row }: { row: Row }) {
  return (
    <span className={cn("shrink-0 text-sm tabular-nums", row.amount < 0 ? "text-red-600 dark:text-red-400" : "text-emerald-600 dark:text-emerald-400")}>
      {formatMoney(row.amount, CURRENCY_NUMBER[row.currency] ?? 980)}
    </span>
  );
}
