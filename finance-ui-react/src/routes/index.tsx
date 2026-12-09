import FinanceChart from "@/components/FinanceChart";
import TransactionsTable from "@/components/TransactionsTable";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect } from "react";
import { useDashboardStore } from "@/stores/dashboard-store";
import { LoginRequired } from "@/components/PageHeader";
import { useAuthStore } from "@/stores/auth-store";
import { Skeleton } from "@/components/ui/skeleton";
import { LoadError } from "@/components/LoadError";

export const Route = createFileRoute("/")({
  component: Home,
});

function Home() {
  const { transactions, fetchTransactions } = useDashboardStore();
  const { user, initialized } = useAuthStore();

  useEffect(() => {
    if (!initialized || !user) {
      return;
    }

    fetchTransactions().catch(console.error);
  }, [initialized, user, fetchTransactions]);

  if (!initialized) {
    return <Skeleton className="h-64 w-full" />;
  }

  if (!user) {
    return <LoginRequired />;
  }

  // Phones: the page scrolls and the list gets most of a screen; desktop: the table fills what the chart leaves
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
      <LoadError />
      <div className="shrink-0">
        <FinanceChart transactions={transactions} />
      </div>

      <div className="h-[75dvh] shrink-0 overflow-hidden rounded-lg border md:h-auto md:min-h-96 md:flex-1 md:shrink">
        <TransactionsTable transactions={transactions} />
      </div>
    </div>
  );
}
