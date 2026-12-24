import { Link, useNavigate } from "@tanstack/react-router";
import { Trash2, UserRoundX } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { AddressText } from "@/components/address-text";
import { CopyIcon } from "@/components/copy";
import { IconAction } from "@/components/icon-action";
import { SimpleMailRow } from "@/components/mail/simple-mail-row";
import { addressLinkClass } from "@/components/manage/memo-input";
import { PickBar, PickBox, usePicked } from "@/components/manage/pick-bar";
import { EmptyState, LoadFailed, SearchField } from "@/components/page";
import { Loading } from "@/components/page-pending";
import { Button } from "@/components/ui/button";
import { ClaimDialog, DeleteUnclaimedDialog, type UnclaimedTarget } from "@/components/unclaimed-dialogs";
import { formatListTime } from "@/lib/format";
import { useDebounced } from "@/lib/hooks";
import { type UnclaimedGroup, useDomains, useUnclaimedList, useUnclaimedTotal } from "@/lib/queries";
import { settingsLink } from "@/lib/settings-tabs";
import { cn } from "@/lib/utils";

const NO_GROUPS: UnclaimedGroup[] = [];

/**
 * 邮箱管理 · 未认领：发到没建过的地址的邮件，按地址分组，最近来信的排前面。
 * 每个地址下面直接露出最近几封；可以一键建成正式邮箱（邮件跟着过去），也可以勾选一批全部删除。
 */
export function UnclaimedTab() {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const q = useDebounced(query.trim(), 300);
  const list = useUnclaimedList(q);
  const domains = useDomains();
  const groups = list.data?.groups ?? NO_GROUPS;
  const total = list.data?.total;
  // 封数合计单独拉，不跟着新邮件重数，页面开着时可能比列表旧一点
  const mails = useUnclaimedTotal().data;
  const picks = usePicked(groups);
  // 有没有哪个域名开着"收进未认领"：都没开的话，这里永远不会有邮件，空状态要说清楚去哪儿开
  const collecting = (domains.data ?? []).some((domain) => domain.unknownPolicy === "unclaimed");

  const [target, setTarget] = useState<UnclaimedTarget | null>(null);
  const [claimOpen, setClaimOpen] = useState(false);
  const [deleting, setDeleting] = useState<UnclaimedTarget[]>([]);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const askDelete = (targets: UnclaimedTarget[]) => {
    setDeleting(targets);
    setDeleteOpen(true);
  };

  return (
    <>
      <PickBar
        picks={picks}
        total={groups.length}
        actions={
          <Button type="button" variant="outline" size="sm" onClick={() => askDelete(picks.pickedItems)}>
            <Trash2 />
            {t("unclaimed.deleteManyAction", { count: picks.pickedItems.length })}
          </Button>
        }
      >
        <SearchField
          value={query}
          onChange={setQuery}
          placeholder={t("unclaimed.searchPlaceholder")}
          label={t("unclaimed.searchLabel")}
          className="md:max-w-xs"
        />
        <span className="flex-1 max-md:hidden" />
        {total && total.addresses > 0 && mails !== undefined ? (
          <span className="shrink-0 text-muted-foreground text-xs max-sm:hidden">
            {t("unclaimed.summary", { addresses: total.addresses, messages: mails })}
          </span>
        ) : null}
      </PickBar>

      {list.isPending ? (
        <Loading />
      ) : list.isError ? (
        <LoadFailed text={t("unclaimed.loadFailed")} onRetry={() => void list.refetch()} />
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
                  <Link {...settingsLink("domains")}>{t("unclaimed.goSettings")}</Link>
                </Button>
              )}
            </EmptyState>
          )}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-3xl">
            {groups.map((group) => (
              <Group
                key={group.id}
                group={group}
                picked={picks.has(group.id)}
                onPick={() => picks.toggle(group.id)}
                onClaim={() => {
                  setTarget(group);
                  setClaimOpen(true);
                }}
                onDelete={() => askDelete([group])}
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
      <DeleteUnclaimedDialog
        targets={deleting}
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        onDeleted={picks.clear}
      />
    </>
  );
}

function Group({
  group,
  picked,
  onPick,
  onClaim,
  onDelete,
}: {
  group: UnclaimedGroup;
  picked: boolean;
  onPick: () => void;
  onClaim: () => void;
  onDelete: () => void;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const params = { addressId: String(group.id) };

  return (
    <section className={cn("border-b py-4 pr-2 pl-4 last:border-b-0 md:pr-4 md:pl-6", picked && "bg-foreground/4")}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <PickBox checked={picked} onChange={onPick} label={t("manage.selectOne", { address: group.address })} />
        <div className="min-w-0 flex-1 basis-56">
          <div className="flex items-center gap-1">
            <h2 className="min-w-0 truncate">
              <Link to="/admin/unclaimed/$addressId" params={params} className={addressLinkClass}>
                <AddressText address={group.address} />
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
        <ul className="mt-3 ml-6.5 divide-y overflow-hidden rounded-lg border bg-card">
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
          className="mt-2 ml-6.5 inline-block rounded-sm text-[13px] text-foreground-2 underline underline-offset-4 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          {t("unclaimed.viewAll", { count: group.messages })}
        </Link>
      ) : null}
    </section>
  );
}
