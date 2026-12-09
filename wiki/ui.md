# UI

`finance-ui-react/`: React 19 + Vite SPA, file routes in `src/routes/` (TanStack Router, code-split per page).

## Pages

| Route | What |
|---|---|
| `/` | Dashboard: summary tiles, cash-flow / category charts with bank/account/period filters, virtualized operation list |
| `/accounts` | Accounts per bank, balances, credit lines; links to the import of each account |
| `/import?bank=privatbank\|monobank\|vstbank&account=<id>` | Import, one tab per bank (see [Imports](imports.md)) |
| `/loans` | Loans entered by hand, payment progress |
| `/grace` | Credit-card grace-period helper |
| `/settings` | Theme; admins: registration allow-list |
| `/user` | Profile, sign out |

## Layout

- App shell (`src/routes/__root.tsx`): shadcn **Sidebar**. Desktop: collapsible to an icon rail (`Ctrl/⌘+B`).
  Phones (< 768 px): off-canvas Sheet opened from the top bar; closes when a page is picked.
- Each page is a `flex min-h-0 flex-1 flex-col overflow-y-auto [&>*]:shrink-0` column: the page scrolls, cards
  keep their height (without `shrink-0` the column squeezes cards and clips them).
- Dashboard list: an 8-column grid table on desktop, a two-line row per operation on phones
  (`useIsMobile`), both virtualized.
- Feedback: `sonner` toasts (`<Toaster/>` in the root) for results, `Alert` for errors that need reading.

## shadcn/ui

- `components.json`: style `base-nova` on **Base UI** (`@base-ui/react`), not Radix. Compose with `render`,
  not `asChild`.
- Add components with `npx shadcn@latest add <name>` in `finance-ui-react/`. Answer **no** when it asks to
  overwrite an existing file (ours may be customized). After adding, check:
  - imports of `cn` point to `@/lib/utils` (the CLI once wrote `from "cn"`);
  - nothing pulls `next-themes`: use `useTheme` from `@/components/ThemeProvider`;
  - `npm run lint` passes (`src/hooks/use-mobile.ts` was rewritten with `useSyncExternalStore` for the
    set-state-in-effect rule).
- Installed: alert, badge, button, calendar, card, chart, input, label, popover, progress, radio-group, select,
  separator, sheet, sidebar, skeleton, sonner, table, tabs, tooltip. `provider-buttons.tsx` is ours (sign-in).

## Statement upload flow

1. Account: picked automatically when the bank has exactly one; otherwise a select (or a button to add one).
2. Files: drop zone (tap opens the picker on phones), several files, removable chips; non-`.xlsx` files are
   rejected with a toast; 10 MB total checked before sending.
3. A dry run starts by itself on every change of files or account ("N new of M", newest 20 shown).
4. **Import N**: toast with a link to the dashboard; files cleared, dashboard data reloaded.
