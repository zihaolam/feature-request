import { useQuery } from "@tanstack/react-query";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Separator } from "@/components/ui/separator";
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { trpc } from "./trpc";
import AppSidebar, { VIEW_LABELS } from "./AppSidebar";
import ProjectsView, { NewProjectButton } from "./ProjectsView";
import RequestsView from "./RequestsView";
import RequestView from "./RequestView";
import { hrefOf, useRoute } from "./route";
import WebhooksView, { NewWebhookButton } from "./WebhooksView";

/** The page frame: the sidebar, a bar with breadcrumbs and the view's actions, and the view. */
export default function App() {
  const { view, query } = useRoute();
  const requestId = view === "request" ? query.get("id") : null;
  const request = useQuery({
    ...trpc.requests.get.queryOptions({ id: requestId ?? "" }),
    enabled: requestId !== null,
  });
  const back = query.get("back");
  const parent = back === "all" ? "all" : "mine";

  const body = () => {
    switch (view) {
      case "mine":
      case "all":
        return <RequestsView key={view} scope={view} query={query} />;
      case "request":
        return <RequestView id={requestId ?? ""} />;
      case "projects":
        return <ProjectsView />;
      case "webhooks":
        return <WebhooksView />;
    }
  };

  const page =
    view === "request"
      ? request.data
        ? `#${request.data.number} ${request.data.title}`
        : "Request"
      : VIEW_LABELS[view];

  return (
    <SidebarProvider className="h-dvh">
      <AppSidebar active={view === "request" ? parent : view} />
      <SidebarInset className="min-w-0 bg-muted/40">
        <header className="flex h-12 shrink-0 items-center gap-2 border-b bg-background px-4">
          <SidebarTrigger className="-ml-1" />
          <Separator
            orientation="vertical"
            className="mr-2 data-[orientation=vertical]:h-4"
          />
          <Breadcrumb className="min-w-0">
            <BreadcrumbList className="flex-nowrap">
              {view === "request" && (
                <>
                  <BreadcrumbItem className="shrink-0">
                    <BreadcrumbLink href={hrefOf(parent)}>
                      {VIEW_LABELS[parent]}
                    </BreadcrumbLink>
                  </BreadcrumbItem>
                  <BreadcrumbSeparator />
                </>
              )}
              <BreadcrumbItem className="min-w-0">
                <BreadcrumbPage className="truncate font-medium" title={page}>
                  {page}
                </BreadcrumbPage>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
          <div className="ml-auto flex items-center gap-2">
            {view === "projects" && <NewProjectButton />}
            {view === "webhooks" && <NewWebhookButton />}
          </div>
        </header>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-4">
          {body()}
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}
