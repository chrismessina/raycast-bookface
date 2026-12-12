import { unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { countOf, failToast, getErrorMessage } from "@chrismessina/raycast-kit";
import { createContext, useContext } from "react";
import { Action, ActionPanel, Clipboard, Icon, Keyboard, List, showInFinder, showToast, Toast } from "@raycast/api";
import { useCachedState } from "@raycast/utils";
import { UpdateYcCli } from "../views/updater";
import { exportTypedSearchCsv, ROWS_PER_FILE } from "./csv-export";
import {
  CachedRecordDetail,
  CopyActions,
  heldRecord,
  ListMetadata,
  RecordScreen,
  RelatedActions,
  type RecordModel,
} from "./records";
import { csvSpecFor } from "./typed-search";
import { SEARCH_TYPE_LABELS, STAFF_LABEL, type SearchFilter } from "./types";

// Carries the active query and dropdown filter down to per-item actions (e.g.
// CSV export) without threading them through every row. The search command
// wraps its list body in the provider. `filterType` is the selected type, or
// undefined when the dropdown is on "All".
export const SearchContext = createContext<{
  query: string;
  filterType?: SearchFilter;
}>({ query: "" });

export function filterLabel(f: SearchFilter): string {
  return f === "staff" ? STAFF_LABEL : SEARCH_TYPE_LABELS[f];
}

// A filename that never collides with an earlier export: the run's local
// timestamp keeps a re-export from overwriting, or mixing with, an older set.
// `part` is set when the export spans more than one file.
function csvFileName(query: string, cliType: string, runStamp: string, part?: number): string {
  const slug =
    query
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "search";
  return `yc-${slug}-${cliType}-${runStamp}${part ? `-part-${part}` : ""}.csv`;
}

// "2026-12-08-143205", local time.
function runStampNow(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

// Export the FULL matching set for the active dropdown filter via the typed
// search (`yc tools run search.<type>`), which pages through every match.
// Saves sequential files of up to ROWS_PER_FILE rows to ~/Downloads, or copies
// the first ROWS_PER_FILE rows.
//
// Keyed off the dropdown filter, NOT the hovered item: these actions render
// only when the dropdown is on a type with a CSV typed search (csvSpecFor).
function ExportCsvActions() {
  const { query, filterType } = useContext(SearchContext);
  const spec = csvSpecFor(filterType);
  if (!filterType || !spec) return null;
  const exportSpec = spec;
  const exportType = spec.fileSlug;
  const label = filterLabel(filterType);

  function progressHandlers(toast: Toast, verb: string) {
    return {
      onProgress: (fetched: number, total: number) => {
        toast.title = `${verb} ${label}…`;
        toast.message = `${fetched.toLocaleString()} of ${countOf(total, "row")}`;
      },
      onRateLimited: (seconds: number) => {
        toast.message = `Rate limited. Resuming in ${seconds}s…`;
      },
    };
  }

  async function save() {
    const toast = await showToast({ style: Toast.Style.Animated, title: `Exporting ${label}…` });
    const dir = join(homedir(), "Downloads");
    const written: string[] = [];
    const runStamp = runStampNow();
    try {
      if (!query.trim()) throw new Error("Enter a search query first.");
      const result = await exportTypedSearchCsv(query, exportSpec, {
        ...progressHandlers(toast, "Exporting"),
        onChunk: async (chunk) => {
          // Number the parts whenever the export may span files: from the first
          // chunk if the total says so, and always from the second.
          const multi = chunk.index > 1 || chunk.total > ROWS_PER_FILE;
          const path = join(dir, csvFileName(query, exportType, runStamp, multi ? chunk.index : undefined));
          // "wx": fail rather than overwrite an existing file. The file is
          // ours once created, so a write that fails partway (disk full)
          // removes it instead of leaving a truncated CSV behind.
          try {
            await writeFile(path, chunk.csv, { encoding: "utf8", flag: "wx" });
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "EEXIST") await unlink(path).catch(() => {});
            throw error;
          }
          written.push(path);
        },
      });
      if (result.rows === 0) throw new Error(`No ${label} matched "${query}".`);
      toast.style = Toast.Style.Success;
      toast.title = `Exported ${countOf(result.rows, "row")}`;
      toast.message =
        written.length > 1 ? `${countOf(written.length, "file")} in ~/Downloads` : written[0].replace(homedir(), "~");
      toast.primaryAction = { title: "Show in Finder", onAction: () => showInFinder(written[0]) };
    } catch (error) {
      const saved = written.length > 0 ? `Saved ${countOf(written.length, "file")} before it stopped.` : undefined;
      failToast(toast, error, {
        title: "Export Failed",
        // The override replaces the clipboard message too, so the raw error is
        // already in it; the file paths go in copyContext.
        message: saved ? `${getErrorMessage(error)} ${saved}` : undefined,
        copyContext: [`yc tools run ${exportSpec.tool} export`, ...written].join("\n"),
      });
    }
  }

  async function copy() {
    const toast = await showToast({ style: Toast.Style.Animated, title: `Copying ${label}…` });
    try {
      if (!query.trim()) throw new Error("Enter a search query first.");
      let copied = 0;
      const result = await exportTypedSearchCsv(query, exportSpec, {
        ...progressHandlers(toast, "Copying"),
        onChunk: async (chunk) => {
          await Clipboard.copy(chunk.csv);
          copied = chunk.rows;
          return false; // one chunk is all the clipboard gets
        },
      });
      if (copied === 0) throw new Error(`No ${label} matched "${query}".`);
      toast.style = Toast.Style.Success;
      toast.title = `Copied ${countOf(copied, "row")} as CSV`;
      toast.message =
        result.total > copied
          ? `First ${copied.toLocaleString()} of ${result.total.toLocaleString()}. Export saves them all.`
          : undefined;
    } catch (error) {
      failToast(toast, error, { title: "Copy Failed", copyContext: `yc tools run ${exportSpec.tool} copy` });
    }
  }

  return (
    <>
      <Action
        title={`Export ${label} as CSV`}
        icon={Icon.Download}
        shortcut={{ modifiers: ["cmd", "shift"], key: "e" }}
        onAction={save}
      />
      <Action
        title={`Copy ${label} as CSV`}
        icon={Icon.Clipboard}
        shortcut={Keyboard.Shortcut.Common.Copy}
        onAction={copy}
      />
    </>
  );
}

type RecordListItemProps = {
  model: RecordModel;
  isShowingDetail: boolean;
  toggleDetail: () => void;
};

// One search result. Enter opens the record inside Raycast from the data the
// row already has, with no CLI call. "Open on Bookface" is the fallback, then
// the related records (fetched only if not already downloaded).
// One remembered Details choice per kind of record, the same for an untyped
// and a typed row ("yc_company-1" and "company-1" are both companies).
function recordKind(model: RecordModel): string {
  const prefix = model.key.slice(0, model.key.lastIndexOf("-"));
  if (prefix === "yc_company" || prefix === "non_yc_company") return "company";
  if (prefix === "comment") return "post";
  if (prefix === "knowledge_base") return "startup_library";
  return prefix;
}

export function RecordListItem({ model, isShowingDetail, toggleDetail }: RecordListItemProps) {
  // The sidebar and actions show everything held for this record, not only
  // what this row's search returned. The row's own title and accessories stay.
  const display = heldRecord(model);
  // Show/Hide Details drops the metadata rows so long prose gets the whole
  // sidebar. Remembered per kind of record: hiding them on posts leaves
  // companies alone.
  const [showMetadata, setShowMetadata] = useCachedState(`show-details-${recordKind(model)}`, true);
  const target =
    model.enrich && model.ref ? (
      <RecordScreen recordRef={model.ref} fallback={model} />
    ) : (
      <CachedRecordDetail model={model} />
    );
  return (
    <List.Item
      icon={model.icon}
      title={model.title}
      subtitle={isShowingDetail ? undefined : model.subtitle}
      accessories={isShowingDetail ? undefined : model.accessories}
      detail={
        isShowingDetail ? (
          <List.Item.Detail
            markdown={display.markdown}
            metadata={showMetadata ? <ListMetadata metadata={display.metadata} url={display.url} /> : undefined}
          />
        ) : undefined
      }
      actions={
        <ActionPanel>
          <ActionPanel.Section>
            <Action.Push title={model.viewTitle} icon={Icon.Eye} target={target} />
            <Action.OpenInBrowser title="Open on Bookface" url={model.url} />
            <Action
              title={isShowingDetail ? "Hide Sidebar" : "Show Sidebar"}
              icon={Icon.AppWindowSidebarRight}
              shortcut={{ modifiers: ["cmd", "shift"], key: "d" }}
              onAction={toggleDetail}
            />
            {isShowingDetail ? (
              <Action
                title={showMetadata ? "Hide Details" : "Show Details"}
                icon={Icon.AlignLeft}
                shortcut={{ modifiers: ["cmd", "shift"], key: "y" }}
                onAction={() => setShowMetadata((v) => !v)}
              />
            ) : null}
          </ActionPanel.Section>
          <RelatedActions related={display.related} partners={display.partners} />
          <ActionPanel.Section>
            <CopyActions model={display} />
            {/* Renders only when the dropdown is on a type with a CSV export. */}
            <ExportCsvActions />
            <Action.Push
              title="Update YC CLI"
              icon={Icon.Download}
              target={<UpdateYcCli />}
              shortcut={{ modifiers: ["cmd", "shift"], key: "u" }}
            />
          </ActionPanel.Section>
        </ActionPanel>
      }
    />
  );
}
