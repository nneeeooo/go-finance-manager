import { AlertCircle, RefreshCw } from "lucide-react";

import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useDashboardStore } from "@/stores/dashboard-store";

/** The operations did not load (API down, e.g. during a deploy): says so instead of an empty page, with a retry */
export function LoadError() {
  const error = useDashboardStore((state) => state.error);
  const loading = useDashboardStore((state) => state.loading);
  const fetchTransactions = useDashboardStore((state) => state.fetchTransactions);
  if (!error) return null;
  return (
    <Alert variant="destructive" className="shrink-0">
      <AlertCircle />
      <AlertTitle>Operations did not load</AlertTitle>
      <AlertDescription>{error}</AlertDescription>
      <AlertAction>
        <Button size="sm" variant="outline" onClick={() => fetchTransactions()} disabled={loading}>
          <RefreshCw className={loading ? "animate-spin" : ""} />
          Retry
        </Button>
      </AlertAction>
    </Alert>
  );
}
