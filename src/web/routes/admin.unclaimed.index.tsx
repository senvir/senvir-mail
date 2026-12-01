import { createFileRoute, Link } from "@tanstack/react-router";
import { Search, Trash2, UserRoundX } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { CopyIcon } from "@/components/copy";
import { IconAction } from "@/components/icon-action";
import { LiveDot } from "@/components/live-dot";
import { SimpleMailRow } from "@/components/mail/simple-mail-row";
import { EmptyState, PageHeader } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ClaimDialog, DeleteUnclaimedDialog, type UnclaimedTarget } from "@/components/unclaimed-dialogs";
import { formatListTime, splitAddress } from "@/lib/format";
import { useDebounced } from "@/lib/hooks";
import { type UnclaimedGroup, useDomains, useUnclaimedList } from "@/lib/queries";

export const Route = createFileRoute("/admin/unclaimed/")({
  component: UnclaimedPage,
});

/**
 * 未认领：发到没建过的地址的邮件，按地址分组，最近来信的排前面。
 * 每个地址下面直接露出最近几封；可以一键建成正式邮箱（邮件跟着过去），也可以全部删除。
 */
function UnclaimedPage() {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const q = useDebounced(query.trim(), 300);
  const list = useUnclaimedList(q);
  const domains = useDomains();
  const groups = list.data?.groups ?? [];
  const total = list.data?.total;
  // 有没有哪个域名开着"收进未认领"：都没开的话，这里永远不会有邮件，空状态要说清楚去哪儿开
  const collecting = (domains.data ?? []).some(
    (domain) => domain.purpose !== "anon" && domain.unknownPolicy === "unclaimed",
  );

  const [target, setTarget] = useState<UnclaimedTarget | null>(null);
  const [claimOpen, setClaimOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title={t("unclaimed.title")} description={t("unclaimed.description")} actions={<LiveDot />} />

      <div className="flex h-12 shrink-0 items-center gap-3 border-b px-4 md:px-6">
        <div className="relative min-w-0 flex-1 md:max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("unclaimed.searchPlaceholder")}
            aria-label={t("unclaimed.searchLabel")}
            className="h-8 bg-card pr-2 pl-8 shadow-none md:text-[13px]"
          />
        </div>
        <span className="flex-1 max-md:hidden" />
        {total && total.addresses > 0 ? (
          <span className="shrink-0 text-muted-foreground text-xs">
            {t("unclaimed.summary", { addresses: total.addresses, messages: total.messages })}
          </span>
        ) : null}
      </div>

      {list.isPending ? (
        <p className="p-6 text-center text-muted-foreground text-sm">{t("common.loading")}</p>
      ) : list.isError ? (
        <div className="flex flex-col items-center gap-3 p-6 text-center text-muted-foreground text-sm">
          <p>{t("unclaimed.loadFailed")}</p>
          <Button type="button" variant="outline" size="sm" onClick={() => void list.refetch()}>
            {t("common.retry")}
          </Button>
        </div>
      ) : groups.length === 0 ? (
        <div className="flex flex-1 items-center justify-center overflow-y-auto p-6">
          {q ? (
            <p className="text-muted-foreground text-sm">{t("unclaimed.noMatch")}</p>
          ) : (
            <EmptyState
              icon={UserRoundX}
              title={t("unclaimed.emptyTitle")}
              body={collecting || !domains.data ? t("unclaimed.emptyBody") : t("unclaimed.offBody")}
            >
              {collecting || !domains.data ? null : (
                <Button asChild variant="outline">
                  <Link to="/admin/settings" hash="domains">
                    {t("unclaimed.goSettings")}
                  </Link>
                </Button>
              )}
            </EmptyState>
          )}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-3xl px-4 py-2 md:px-6">
            {groups.map((group) => (
              <Group
                key={group.id}
                group={group}
                onClaim={() => {
                  setTarget(group);
                  setClaimOpen(true);
                }}
                onDelete={() => {
                  setTarget(group);
                  setDeleteOpen(true);
                }}
              />
            ))}
            {!q && total && total.addresses > groups.length ? (
              <p className="py-4 text-center text-muted-foreground text-xs">
                {t("unclaimed.capped", { count: groups.length })}
              </p>
            ) : null}
          </div>
        </div>
      )}

      <ClaimDialog target={target} open={claimOpen} onOpenChange={setClaimOpen} />
      <DeleteUnclaimedDialog target={target} open={deleteOpen} onOpenChange={setDeleteOpen} />
    </div>
  );
}

function Group({ group, onClaim, onDelete }: { group: UnclaimedGroup; onClaim: () => void; onDelete: () => void }) {
  const { t, i18n } = useTranslation();
  const navigate = Route.useNavigate();
  const [local, domain] = splitAddress(group.address);
  const params = { addressId: String(group.id) };

  return (
    <section className="border-b py-4 last:border-b-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-56">
          <div className="flex items-center gap-1">
            <h2 className="min-w-0 truncate">
              <Link
                to="/admin/unclaimed/$addressId"
                params={params}
                className="meta-text rounded-sm font-medium text-sm underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                {local}
                <span className="font-normal text-muted-foreground">{domain}</span>
              </Link>
            </h2>
            <CopyIcon text={group.address} label={t("inbox.copyAddress")} />
          </div>
          <p className="mt-0.5 text-muted-foreground text-xs">
            {group.lastMailAt === null
              ? t("unclaimed.groupEmpty")
              : t("unclaimed.groupMeta", {
                  count: group.messages,
                  time: formatListTime(group.lastMailAt, i18n.language, t("time.yesterday")),
                })}
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={onClaim}>
          {t("unclaimed.claim")}
        </Button>
        <IconAction icon={Trash2} label={t("unclaimed.deleteAll")} onClick={onDelete} />
      </div>

      {group.latest.length > 0 ? (
        <ul className="mt-3 divide-y overflow-hidden rounded-lg border bg-card">
          {group.latest.map((mail) => (
            <SimpleMailRow
              key={mail.id}
              mail={mail}
              onOpen={() => void navigate({ to: "/admin/unclaimed/$addressId", params, search: { mail: mail.id } })}
            />
          ))}
        </ul>
      ) : null}
      {group.messages > group.latest.length ? (
        <Link
          to="/admin/unclaimed/$addressId"
          params={params}
          className="mt-2 inline-block rounded-sm text-[13px] text-foreground-2 underline underline-offset-4 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          {t("unclaimed.viewAll", { count: group.messages })}
        </Link>
      ) : null}
    </section>
  );
}
