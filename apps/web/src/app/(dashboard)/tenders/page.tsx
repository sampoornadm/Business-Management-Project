"use client";

import {
  TENDER_KIND_LABELS,
  TENDER_KINDS,
  type FilterCondition,
  type TenderKind,
  type TenderSortField,
} from "@bmp/types";
import {
  ActiveFilterChips,
  Button,
  ColumnPicker,
  DataTable,
  DEFAULT_VIEW_ID,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  FilterBar,
  Input,
  PageHeader,
  SavedViewTabs,
  Tabs,
  TabsList,
  TabsTrigger,
  useToast,
} from "@bmp/ui";
import type { PaginationState, SortingState } from "@tanstack/react-table";
import { Download, FilePlus, FileText, SearchX } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import {
  buildTenderColumnDefs,
  TENDER_COLUMNS,
  TENDER_DEFAULT_ORDER,
  TENDER_DEFAULT_VISIBLE_KEYS,
} from "@/components/tenders/tender-column-registry";
import {
  useCreateSavedView,
  useDeleteSavedView,
  useSavedViews,
  useUpdateSavedView,
} from "@/hooks/use-saved-views";
import { useTenders } from "@/hooks/use-tenders";
import { useAuthStore } from "@/lib/auth-store";
import { downloadFile } from "@/lib/download";
import { hasPermission } from "@/lib/permissions";

const PAGE_KEY = "tenders";
const PICKER_COLUMNS = TENDER_COLUMNS.map((c) => ({ key: c.key, label: c.label }));

export default function TendersPage() {
  const { toast } = useToast();
  const roleName = useAuthStore((state) => state.user?.role.name);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [kind, setKind] = useState<TenderKind>("TENDER");
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 20 });
  const [sorting, setSorting] = useState<SortingState>([]);
  const [conditions, setConditions] = useState<FilterCondition[]>([]);
  const [visibleKeys, setVisibleKeys] = useState<string[]>(TENDER_DEFAULT_VISIBLE_KEYS);
  const [columnOrder, setColumnOrder] = useState<string[]>(TENDER_DEFAULT_ORDER);
  const [activeViewId, setActiveViewId] = useState<string>(DEFAULT_VIEW_ID);

  useEffect(() => {
    const timeout = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(timeout);
  }, [search]);

  const savedViewsQuery = useSavedViews(PAGE_KEY);
  const createSavedView = useCreateSavedView();
  const updateSavedView = useUpdateSavedView(PAGE_KEY);
  const deleteSavedView = useDeleteSavedView(PAGE_KEY);
  const savedViews = savedViewsQuery.data ?? [];

  const sortBy = sorting[0]?.id as TenderSortField | undefined;
  const sortDir = sorting[0] ? (sorting[0].desc ? "desc" : "asc") : undefined;

  const tendersQuery = useTenders({
    page: pagination.pageIndex + 1,
    pageSize: pagination.pageSize,
    search: debouncedSearch || undefined,
    kind,
    filters: conditions.length > 0 ? conditions : undefined,
    sortBy,
    sortDir,
  });

  // "Client" is a text column server-side (matches by name, not id — see
  // tenders.filter-columns.ts), but its filter-builder options are derived here from clients
  // actually present in the current view, so users pick from a list instead of typing a name.
  // Recomputed as the page's data changes — the option list reflects what's currently loaded.
  const clientOptions = useMemo(() => {
    const names = new Set((tendersQuery.data?.items ?? []).map((t) => t.client.name));
    return [...names].sort().map((name) => ({ value: name, label: name }));
  }, [tendersQuery.data]);

  const filterableColumns = useMemo(
    () =>
      TENDER_COLUMNS.filter((c) => c.filterable).map((c) =>
        c.key === "clientName" ? { ...c, type: "enum" as const, enumOptions: clientOptions } : c,
      ),
    [clientOptions],
  );

  const canCreate = hasPermission(roleName, "tenders:create");
  const canGenerateDocument = hasPermission(roleName, "tenders:generate_document");
  const hasActiveFilters = Boolean(debouncedSearch || conditions.length > 0);

  // A view saved before a column existed doesn't list it, so it would never show up there:
  // append such columns to the order (and show them when they are on by default).
  function withNewColumns<V extends { visibleColumns: string[]; columnOrder: string[] }>(view: V): V {
    const missing = TENDER_DEFAULT_ORDER.filter((key) => !view.columnOrder.includes(key));
    return {
      ...view,
      columnOrder: [...view.columnOrder, ...missing],
      visibleColumns: [...view.visibleColumns, ...missing.filter((key) => TENDER_DEFAULT_VISIBLE_KEYS.includes(key))],
    };
  }

  function applySavedView(id: string) {
    setActiveViewId(id);
    if (id === DEFAULT_VIEW_ID) {
      setConditions([]);
      setVisibleKeys(TENDER_DEFAULT_VISIBLE_KEYS);
      setColumnOrder(TENDER_DEFAULT_ORDER);
      setSorting([]);
      return;
    }
    const found = savedViews.find((v) => v.id === id);
    if (!found) return;
    const view = withNewColumns(found);
    setConditions(view.filters);
    setVisibleKeys(view.visibleColumns);
    setColumnOrder(view.columnOrder);
    setSorting(view.sortBy ? [{ id: view.sortBy, desc: view.sortDir === "desc" }] : []);
  }

  const savedActiveView = savedViews.find((v) => v.id === activeViewId);
  const activeView = savedActiveView ? withNewColumns(savedActiveView) : null;
  const hasUnsavedChanges =
    activeViewId === DEFAULT_VIEW_ID
      ? conditions.length > 0 ||
        visibleKeys.join(",") !== TENDER_DEFAULT_VISIBLE_KEYS.join(",") ||
        columnOrder.join(",") !== TENDER_DEFAULT_ORDER.join(",") ||
        sorting.length > 0
      : !activeView ||
        JSON.stringify(activeView.filters) !== JSON.stringify(conditions) ||
        activeView.visibleColumns.join(",") !== visibleKeys.join(",") ||
        activeView.columnOrder.join(",") !== columnOrder.join(",") ||
        (activeView.sortBy ?? undefined) !== sortBy ||
        (activeView.sortDir ?? undefined) !== sortDir;

  async function saveCurrentAsNewView(name: string) {
    try {
      const created = await createSavedView.mutateAsync({
        pageKey: PAGE_KEY,
        name,
        filters: conditions,
        visibleColumns: visibleKeys,
        columnOrder,
        sortBy,
        sortDir,
      });
      setActiveViewId(created.id);
      toast({ title: "View saved" });
    } catch (error) {
      toast({
        variant: "destructive",
        title: "Could not save view",
        description: error instanceof Error ? error.message : "Please try again.",
      });
    }
  }

  async function updateActiveView(id: string) {
    try {
      await updateSavedView.mutateAsync({
        id,
        input: { filters: conditions, visibleColumns: visibleKeys, columnOrder, sortBy, sortDir },
      });
      toast({ title: "View updated" });
    } catch (error) {
      toast({
        variant: "destructive",
        title: "Could not update view",
        description: error instanceof Error ? error.message : "Please try again.",
      });
    }
  }

  async function renameView(id: string, name: string) {
    try {
      await updateSavedView.mutateAsync({ id, input: { name } });
    } catch (error) {
      toast({
        variant: "destructive",
        title: "Could not rename view",
        description: error instanceof Error ? error.message : "Please try again.",
      });
    }
  }

  async function deleteView(id: string) {
    try {
      await deleteSavedView.mutateAsync(id);
      if (activeViewId === id) applySavedView(DEFAULT_VIEW_ID);
      toast({ title: "View deleted" });
    } catch (error) {
      toast({
        variant: "destructive",
        title: "Could not delete view",
        description: error instanceof Error ? error.message : "Please try again.",
      });
    }
  }

  async function handleExport(format: "csv" | "xlsx", scope: "view" | "all") {
    const params = new URLSearchParams();
    params.set("format", format);
    params.set("scope", scope);
    params.set("page", String(pagination.pageIndex + 1));
    params.set("pageSize", String(pagination.pageSize));
    if (debouncedSearch) params.set("search", debouncedSearch);
    params.set("kind", kind);
    if (conditions.length > 0) params.set("filters", JSON.stringify(conditions));
    if (sortBy) params.set("sortBy", sortBy);
    if (sortDir) params.set("sortDir", sortDir);
    params.set("columns", visibleKeys.join(","));
    try {
      await downloadFile(`/tenders/export?${params.toString()}`, `tenders-export.${format}`);
    } catch (error) {
      toast({
        variant: "destructive",
        title: "Export failed",
        description: error instanceof Error ? error.message : "Please try again.",
      });
    }
  }

  const newTenderButton = (
    <Button asChild>
      <Link href="/tenders/new">
        <FilePlus className="mr-2 h-4 w-4" /> New tender
      </Link>
    </Button>
  );

  const columns = useMemo(
    () => buildTenderColumnDefs({ visibleKeys, order: columnOrder, canGenerateDocument }),
    [visibleKeys, columnOrder, canGenerateDocument],
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title="Tenders"
        description="Track tenders from draft through award."
        actions={canCreate ? newTenderButton : undefined}
      />

      {/* First thing on the page below the header — which record kind you're browsing is a
          bigger decision than any filter below it, so it gets its own prominent row instead of
          blending into FilterBar's button row. Same segmented-tab control as SavedViewTabs below
          (click either side, no drag/slider), just a different pair of options. Tender
          pre-selected (kind's initial state). */}
      <Tabs
        value={kind}
        onValueChange={(value) => {
          setKind(value as TenderKind);
          setPagination((prev) => ({ ...prev, pageIndex: 0 }));
        }}
      >
        <TabsList>
          {TENDER_KINDS.map((option) => (
            <TabsTrigger key={option} value={option}>
              {TENDER_KIND_LABELS[option]}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      <SavedViewTabs
        views={savedViews.map((v) => ({ id: v.id, name: v.name }))}
        activeId={activeViewId}
        hasUnsavedChanges={hasUnsavedChanges}
        onSelect={applySavedView}
        onSaveNew={saveCurrentAsNewView}
        onRename={renameView}
        onUpdate={updateActiveView}
        onDelete={deleteView}
      />

      <FilterBar>
        <Input
          placeholder="Search by title, tender or submission number"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setPagination((prev) => ({ ...prev, pageIndex: 0 }));
          }}
          className="max-w-xs"
        />
      </FilterBar>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <ActiveFilterChips
          columns={filterableColumns}
          conditions={conditions}
          onChange={(next) => {
            setConditions(next);
            setPagination((prev) => ({ ...prev, pageIndex: 0 }));
          }}
        />
        <div className="flex items-center gap-2">
          <ColumnPicker
            columns={PICKER_COLUMNS}
            visibleKeys={visibleKeys}
            order={columnOrder}
            defaultVisibleKeys={TENDER_DEFAULT_VISIBLE_KEYS}
            defaultOrder={TENDER_DEFAULT_ORDER}
            onChange={({ visibleKeys: nextVisible, order: nextOrder }) => {
              setVisibleKeys(nextVisible);
              setColumnOrder(nextOrder);
            }}
          />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="outline" size="sm">
                <Download className="mr-2 h-4 w-4" /> Export
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => handleExport("csv", "view")}>
                Current view (CSV)
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => handleExport("xlsx", "view")}>
                Current view (XLSX)
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => handleExport("csv", "all")}>
                All matching (CSV)
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => handleExport("xlsx", "all")}>
                All matching (XLSX)
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <DataTable
        columns={columns}
        data={tendersQuery.data?.items ?? []}
        isLoading={tendersQuery.isLoading}
        pageCount={tendersQuery.data?.totalPages ?? 0}
        pagination={pagination}
        onPaginationChange={setPagination}
        sorting={sorting}
        onSortingChange={setSorting}
        emptyState={
          hasActiveFilters ? (
            <EmptyState
              icon={SearchX}
              title="No tenders match your filters"
              description="Try adjusting your search or filters."
            />
          ) : (
            <EmptyState
              icon={FileText}
              title="No tenders yet"
              description="Create your first tender to start tracking it from draft through award."
              action={canCreate ? newTenderButton : undefined}
            />
          )
        }
      />
    </div>
  );
}
