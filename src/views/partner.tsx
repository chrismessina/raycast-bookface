import { Action, ActionPanel, Detail, Icon, List } from "@raycast/api";
import { usePromise } from "@raycast/utils";
import { ErrorDetail, MissingCliDetail, NotAuthedDetail } from "../lib/empty-states";
import { escapeMarkdown, RecordDetail, RecordScreen, rememberRecords } from "../lib/records";
import { runTypedSearch, TYPED_SEARCH } from "../lib/typed-search";
import { UpdateYcCli } from "./updater";

// A YC partner named only by first name ("Gustaf"), as companies and founders
// list them. Resolved through the staff search: one match opens the profile,
// several show a list to choose from.
export function PartnerScreen({ name }: { name: string }) {
  const { data, isLoading, revalidate } = usePromise(
    async (q: string) => {
      const spec = TYPED_SEARCH.staff;
      if (!spec) throw new Error("Staff search is unavailable.");
      return runTypedSearch(spec, q, 0, 10);
    },
    [name],
    {
      onData: (result) => {
        if (result.ok) rememberRecords(result.data.models, "typed");
      },
    },
  );

  if (!data) return <Detail isLoading={isLoading} navigationTitle={name} markdown={`# ${escapeMarkdown(name)}`} />;
  if (!data.ok) {
    if (data.kind === "missing-cli") return <MissingCliDetail onRetry={revalidate} />;
    if (data.kind === "not-authed") return <NotAuthedDetail onRetry={revalidate} />;
    if (data.kind === "update-required") return <UpdateYcCli gate={data.gate} onRetry={revalidate} />;
    return <ErrorDetail message={data.message} rateLimited={data.rateLimited} onRetry={revalidate} />;
  }

  const models = data.data.models;
  // One match: the full profile, with the staff row if the profile search misses.
  const only = models.length === 1 ? models[0] : undefined;
  if (only) return only.ref ? <RecordScreen recordRef={only.ref} fallback={only} /> : <RecordDetail model={only} />;
  if (models.length === 0) {
    return (
      <Detail
        navigationTitle={name}
        markdown={`# ${escapeMarkdown(name)}\n\nThe YC staff search found no partner named "${escapeMarkdown(name)}".`}
        actions={
          <ActionPanel>
            <Action.OpenInBrowser title="Open YC Partners" url="https://www.ycombinator.com/people" />
          </ActionPanel>
        }
      />
    );
  }
  return (
    <List navigationTitle={`Partners named ${name}`}>
      {models.map((m) => (
        <List.Item
          key={m.key}
          icon={m.icon}
          title={m.title}
          subtitle={m.subtitle}
          actions={
            <ActionPanel>
              <Action.Push
                title={m.viewTitle}
                icon={Icon.Eye}
                target={m.ref ? <RecordScreen recordRef={m.ref} fallback={m} /> : <RecordDetail model={m} />}
              />
              <Action.OpenInBrowser title="Open on Bookface" url={m.url} />
            </ActionPanel>
          }
        />
      ))}
    </List>
  );
}
