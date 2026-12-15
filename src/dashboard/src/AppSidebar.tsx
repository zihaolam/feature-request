import { useQuery } from "@tanstack/react-query";
import {
  FolderKanbanIcon,
  InboxIcon,
  LightbulbIcon,
  ListIcon,
  WebhookIcon,
  type LucideIcon,
} from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar";
import { trpc } from "./trpc";
import { initials } from "./format";
import { hrefOf, type View } from "./route";

export const VIEW_LABELS: Record<View, string> = {
  mine: "My requests",
  all: "All requests",
  request: "Request",
  projects: "Projects",
  webhooks: "Webhooks",
};

const REQUEST_VIEWS = [
  ["mine", "My requests", InboxIcon],
  ["all", "All requests", ListIcon],
] as const satisfies readonly (readonly [View, string, LucideIcon])[];

const SETTINGS_VIEWS = [
  ["projects", "Projects", FolderKanbanIcon],
  ["webhooks", "Webhooks", WebhookIcon],
] as const satisfies readonly (readonly [View, string, LucideIcon])[];

function NavGroup({
  label,
  views,
  active,
  badges,
}: {
  label: string;
  views: readonly (readonly [View, string, LucideIcon])[];
  active: View;
  badges?: Partial<Record<View, number>>;
}) {
  const { setOpenMobile } = useSidebar();
  return (
    <SidebarGroup>
      <SidebarGroupLabel>{label}</SidebarGroupLabel>
      <SidebarMenu>
        {views.map(([view, title, Icon]) => (
          <SidebarMenuItem key={view}>
            <SidebarMenuButton
              asChild
              isActive={view === active}
              tooltip={title}
            >
              <a href={hrefOf(view)} onClick={() => setOpenMobile(false)}>
                <Icon />
                <span>{title}</span>
              </a>
            </SidebarMenuButton>
            {badges?.[view] !== undefined && (
              <SidebarMenuBadge>{badges[view]}</SidebarMenuBadge>
            )}
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
    </SidebarGroup>
  );
}

export default function AppSidebar({ active }: { active: View }) {
  const me = useQuery(trpc.me.queryOptions());
  const projects = useQuery(trpc.projects.list.queryOptions());
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild>
              <a href={hrefOf("mine")}>
                <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
                  <LightbulbIcon className="size-4" />
                </div>
                <div className="grid flex-1 text-left text-sm leading-tight">
                  <span className="truncate font-medium">Feature requests</span>
                  <span className="truncate text-xs text-muted-foreground">
                    Lawdify
                  </span>
                </div>
              </a>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <NavGroup label="Requests" views={REQUEST_VIEWS} active={active} />
        <NavGroup
          label="Settings"
          views={SETTINGS_VIEWS}
          active={active}
          badges={
            projects.data ? { projects: projects.data.length } : undefined
          }
        />
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              size="lg"
              className="cursor-default hover:bg-transparent"
            >
              <div className="flex size-8 shrink-0 items-center justify-center rounded-lg border bg-background text-xs font-medium">
                {me.data ? initials(me.data.email) : "…"}
              </div>
              <div className="grid flex-1 text-left text-sm leading-tight">
                <span className="truncate font-medium">
                  {me.data?.email ?? "Loading…"}
                </span>
                <span className="truncate text-xs text-muted-foreground">
                  Cloudflare Access
                </span>
              </div>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
