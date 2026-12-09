import { describe, expect, it } from "vitest";

import { calculateSummaryByCurrency } from "@/lib/chart-utils";
import { graceReport, payNext } from "@/lib/grace";
import { remainingPayments, totalToRepay, type Loan } from "@/lib/loans";
import type { Account, Transaction } from "@/types";

// Money in minor units; dates in local time, as the app reads them
const tx = (id: string, account: string, amount: number, at: string, category = ""): Transaction => ({
  id, account_id: account, bank_id: 1, amount, currency: 980, mcc: 0, category, description: id, occurred_at: new Date(at).toISOString(),
});
const card = (bank: number, balance: number): Account => ({ id: "card", userId: "u", bank, name: "Card", currency: 980, balance, credit_limit: 100000 });

describe("grace period", () => {
  // Today's debt of 1 000.00 is made of the newest spending: 400 in February, 600 in January
  const spending = [tx("jan", "card", -60000, "2026-01-15T12:00"), tx("feb", "card", -40000, "2026-02-03T12:00")];

  it("Monobank: January's debt is free until the last day of February", () => {
    const report = graceReport(card(1, -100000), spending, new Date(2026, 1, 10))!;
    expect(report.buckets.map((b) => [b.month.getMonth(), b.owed, b.deadline.getMonth(), b.deadline.getDate()])).toEqual([
      [0, 60000, 1, 28],
      [1, 40000, 2, 31],
    ]);
    expect(payNext(report)).toEqual({ amount: 60000, by: new Date(2026, 1, 28, 23, 59, 59) });
  });

  it("PrivatBank: January's debt is free until 25 February, overdue after it", () => {
    const report = graceReport(card(2, -100000), spending, new Date(2026, 1, 26))!;
    expect(report.buckets[0]).toMatchObject({ owed: 60000, deadline: new Date(2026, 1, 25, 23, 59, 59), overdue: true });
    // the first open deadline is March's 25th; the overdue January debt is due with it
    expect(payNext(report)).toEqual({ amount: 100000, by: new Date(2026, 2, 25, 23, 59, 59) });
  });

  it("a card holding own money owes nothing", () => {
    expect(graceReport(card(1, 5000), spending)!.owed).toBe(0);
  });
});

describe("loans", () => {
  const loan: Loan = {
    id: "l", name: "Phone", bank: 2, currency: 980, principal: 1000000, payment: 100000, last_payment: 50000,
    payments_total: 4, payments_paid: 2, first_due: "2026-01-10",
  };

  it("the last payment uses last_payment and the debt ends at 0", () => {
    const rows = remainingPayments(loan, new Date(2026, 1, 15));
    expect(rows.map((r) => [r.number, r.amount, r.left, r.due.getMonth(), r.due.getDate()])).toEqual([
      [3, 100000, 50000, 2, 31],
      [4, 50000, 0, 3, 30],
    ]);
    expect(totalToRepay(loan)).toBe(350000);
  });
});

describe("summary", () => {
  it("a move from an own PrivatBank card to Monobank is neither income nor expense", () => {
    const summary = calculateSummaryByCurrency([
      tx("privat-out", "privat", -1000000, "2026-03-01T10:00", "Переказ на свою картку"),
      tx("mono-in", "mono", 1000000, "2026-03-01T10:05"),
      tx("salary", "mono", 4500000, "2026-03-02T09:00"),
      tx("coffee", "mono", -8000, "2026-03-02T10:00"),
    ]);
    expect(summary).toEqual([{ currency: 980, symbol: expect.any(String), income: 45000, expenses: 80 }]);
  });

  it("the same amount a week later is not the transfer's other side", () => {
    const summary = calculateSummaryByCurrency([
      tx("privat-out", "privat", -1000000, "2026-03-01T10:00", "Переказ на свою картку"),
      tx("refund", "mono", 1000000, "2026-03-08T10:00"),
    ]);
    expect(summary[0].income).toBe(10000);
  });
});
