import { Link, Outlet, createRootRoute, useRouterState } from "@tanstack/react-router";
import { useEffect } from "react";
import { CalendarClock, FileSpreadsheet, Landmark, LayoutDashboard, Settings, UserRound, Wallet, type LucideIcon } from "lucide-react";

import { ThemeProvider } from "@/components/ThemeProvider";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useAuthStore } from "@/stores/auth-store";

export const Route = createRootRoute({
  component: Root,
});

type Page = { to: string; label: string; icon: LucideIcon };

const MAIN: Page[] = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard },
  { to: "/accounts", label: "Accounts", icon: Wallet },
  { to: "/import", label: "Import", icon: FileSpreadsheet },
  { to: "/loans", label: "Loans", icon: Landmark },
  { to: "/grace", label: "Grace period", icon: CalendarClock },
];
const FOOTER: Page[] = [
  { to: "/settings", label: "Settings", icon: Settings },
  { to: "/user", label: "User", icon: UserRound },
];

const isActive = (path: string, to: string) => (to === "/" ? path === "/" : path.startsWith(to));

function NavItems({ pages }: { pages: Page[] }) {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const { setOpenMobile } = useSidebar();
  return (
    <SidebarMenu>
      {pages.map(({ to, label, icon: Icon }) => (
        <SidebarMenuItem key={to}>
          <SidebarMenuButton
            isActive={isActive(path, to)}
            tooltip={label}
            // the mobile sheet closes once a page is picked
            render={<Link to={to} onClick={() => setOpenMobile(false)} />}
          >
            <Icon />
            <span>{label}</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ))}
    </SidebarMenu>
  );
}

/** Title of the open page, for the top bar */
function CurrentTitle() {
  const path = useRouterState({ select: (s) => s.location.pathname });
  return <span className="truncate font-medium">{[...MAIN, ...FOOTER].find((p) => isActive(path, p.to))?.label}</span>;
}

function Root() {
  const loadUser = useAuthStore((state) => state.loadUser);
  const email = useAuthStore((state) => state.user?.email);

  useEffect(() => {
    loadUser();
  }, [loadUser]);

  return (
    <ThemeProvider defaultTheme="dark" storageKey="vite-ui-theme">
      <TooltipProvider>
        <SidebarProvider>
          <Sidebar collapsible="icon">
            <SidebarHeader>
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton size="lg" render={<Link to="/" />}>
                    <span className="flex aspect-square size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                      <Wallet className="size-4" />
                    </span>
                    <span className="flex min-w-0 flex-col leading-tight">
                      <span className="truncate font-semibold">Finance</span>
                      {email && <span className="truncate text-xs text-muted-foreground">{email}</span>}
                    </span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarHeader>
            <SidebarContent>
              <SidebarGroup>
                <SidebarGroupContent>
                  <NavItems pages={MAIN} />
                </SidebarGroupContent>
              </SidebarGroup>
            </SidebarContent>
            <SidebarFooter>
              <NavItems pages={FOOTER} />
            </SidebarFooter>
            <SidebarRail />
          </Sidebar>

          {/* Pages fill the viewport and scroll inside themselves (the dashboard table has its own scroller) */}
          <SidebarInset className="h-dvh min-w-0 overflow-hidden">
            <header className="flex h-12 shrink-0 items-center gap-2 border-b px-3">
              <SidebarTrigger className="-ml-1" />
              <CurrentTitle />
            </header>
            <div className="flex min-h-0 flex-1 flex-col gap-3 p-3 sm:p-4">
              <Outlet />
            </div>
          </SidebarInset>
          <Toaster position="top-center" richColors />
        </SidebarProvider>
      </TooltipProvider>
    </ThemeProvider>
  );
}
