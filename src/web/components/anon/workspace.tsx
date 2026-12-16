import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Globe, PencilLine, RefreshCw, Trash2 } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { AddressKeys } from "@/components/anon/address-keys";
import { CustomPrefixDialog } from "@/components/anon/custom-prefix-dialog";
import { AnonReading } from "@/components/anon/reading";
import { type GenerateResult, useGenerate } from "@/components/anon/use-generate";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { CopyButton } from "@/components/copy";
import { ErrorText } from "@/components/form";
import { IconAction } from "@/components/icon-action";
import { SimpleMailRow } from "@/components/mail/simple-mail-row";
import { EmptyState } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  type AnonAddress,
  type AnonState,
  anonKeys,
  pickedAnonDomain,
  readCurrentAddress,
  rememberCurrentAddress,
  useAnonAddresses,
  useAnonMessages,
  useDeleteAnonAddress,
} from "@/lib/anon";
import { splitAddress } from "@/lib/format";
import { useRealtime } from "@/lib/realtime";
import { cn } from "@/lib/utils";

/**
 * 临时邮箱页：最上面是正在用的临时地址（键帽 + 复制），下面是它的收件箱，再下面是所有临时地址。
 * 点开一封信时，整页换成读信。必须登录才能到这里。
 */
export function AnonWorkspace({
  state,
  mailId,
  onOpenMail,
}: {
  state: AnonState;
  /** 网址里 ?mail= 指的那封信；没有就是在看收件箱 */
  mailId: number | null;
  onOpenMail: (id: number | null, options?: { replace?: boolean }) => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const addresses = useAnonAddresses(true);
  const list = addresses.data ?? [];
  const [chosen, setChosen] = useState<number | null>(readCurrentAddress);
  const current = list.find((item) => item.id === chosen) ?? list[0] ?? null;
  const messages = useAnonMessages(current?.id ?? null);
  const mails = messages.data?.pages.flatMap((page) => page.items) ?? [];

  useRealtime(true, {
    onMail: (addressIds) => {
      void qc.invalidateQueries({ queryKey: anonKeys.addresses });
      for (const id of addressIds) void qc.invalidateQueries({ queryKey: anonKeys.messagesOf(id) });
    },
    onResume: () => {
      void qc.invalidateQueries({ queryKey: anonKeys.addresses });
      void qc.invalidateQueries({ queryKey: anonKeys.messages });
    },
  });

  // 新地址用哪个域名：没挑过就用管理员设的默认域名
  const [domainId, setDomainId] = useState<number | null>(null);
  const domain = pickedAnonDomain(state.domains, domainId, state.defaultDomainId);
  const { generate, pending, dialog } = useGenerate();
  const [error, setError] = useState<string | null>(null);
  const [customOpen, setCustomOpen] = useState(false);
  const [removing, setRemoving] = useState<AnonAddress | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const remove = useDeleteAnonAddress();

  const choose = (id: number) => {
    setChosen(id);
    rememberCurrentAddress(id);
    setError(null);
    if (mailId !== null) onOpenMail(null);
  };

  const make = async (localPart?: string): Promise<GenerateResult> => {
    if (!domain) return { status: "cancelled" };
    setError(null);
    const result = await generate({ domainId: domain.id, localPart });
    if (result.status === "done") choose(result.address.id);
    return result;
  };
  const makeRandom = async () => {
    const result = await make();
    if (result.status === "failed") setError(result.message);
  };

  if (mailId !== null) {
    const index = mails.findIndex((mail) => mail.id === mailId);
    const prev = index > 0 ? mails[index - 1] : undefined;
    const next = index >= 0 ? mails[index + 1] : undefined;
    return (
      <AnonReading
        mailId={mailId}
        onBack={() => onOpenMail(null)}
        onPrev={prev ? () => onOpenMail(prev.id, { replace: true }) : null}
        onNext={next ? () => onOpenMail(next.id, { replace: true }) : null}
      />
    );
  }

  if (!addresses.data) {
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-muted-foreground text-sm">
        {addresses.isError ? (
          <>
            <p role="alert">{t("anon.loadFailed")}</p>
            <Button type="button" variant="outline" size="sm" onClick={() => void addresses.refetch()}>
              {t("common.retry")}
            </Button>
          </>
        ) : (
          <p role="status">{t("common.loading")}</p>
        )}
      </main>
    );
  }

  const noDomain = t("anon.noDomainAdmin");
  const domainPicker =
    domain && state.domains.length > 1 ? (
      <DomainPicker domains={state.domains} value={domain.id} onChange={setDomainId} />
    ) : null;

  return (
    <main className="mx-auto w-full max-w-[640px] flex-1 px-4 pt-8 pb-10 md:px-6 md:pt-10">
      {current ? (
        <section className="grid gap-4">
          <h1 className="font-normal text-muted-foreground text-xs leading-4">{t("anon.addressLabel")}</h1>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
            <AddressKeys address={current.address} />
            <CopyButton text={current.address} className="h-10 px-5" />
          </div>
          {domain ? (
            <div className="-ml-2.5 flex flex-wrap items-center gap-x-1 gap-y-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={pending}
                onClick={() => void makeRandom()}
                className="text-foreground-2"
              >
                <RefreshCw />
                {t("anon.another")}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setCustomOpen(true)}
                className="text-foreground-2"
              >
                <PencilLine />
                {t("anon.custom")}
              </Button>
              {domainPicker ? <div className="ml-2.5 sm:ml-auto">{domainPicker}</div> : null}
            </div>
          ) : (
            <p className="text-[13px] text-muted-foreground">{noDomain}</p>
          )}
          <ErrorText>{error}</ErrorText>
        </section>
      ) : domain ? (
        <section className="grid gap-5">
          <div className="grid gap-1.5">
            <h1 className="font-medium text-xl leading-7">{t("anon.startTitle")}</h1>
            <p className="text-muted-foreground text-sm">{t("anon.startBody")}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="lg" disabled={pending} onClick={() => void makeRandom()}>
              {t("anon.generate")}
            </Button>
            <Button type="button" size="lg" variant="outline" onClick={() => setCustomOpen(true)}>
              {t("anon.custom")}
            </Button>
            {domainPicker ? <div className="sm:ml-auto">{domainPicker}</div> : null}
          </div>
          <ErrorText>{error}</ErrorText>
        </section>
      ) : (
        <div className="py-16">
          <EmptyState icon={Globe} title={t("anon.noDomainTitle")} body={noDomain}>
            <Button asChild variant="outline">
              <Link to="/admin/settings/$tab" params={{ tab: "anon" }}>
                {t("unclaimed.goSettings")}
              </Link>
            </Button>
          </EmptyState>
        </div>
      )}

      {current ? (
        <>
          <section className="mt-10">
            <div className="mb-2 flex h-8 items-center gap-2">
              <h2 className="font-medium text-sm">{t("anon.inbox")}</h2>
              <span className="flex-1" />
              <IconAction
                icon={RefreshCw}
                label={t("common.refresh")}
                onClick={() => {
                  void messages.refetch();
                  void addresses.refetch();
                }}
                className={cn(messages.isRefetching && "[&_svg]:animate-spin motion-reduce:[&_svg]:animate-none")}
              />
            </div>
            <div className="overflow-hidden rounded-lg border bg-card">
              {mails.length > 0 ? (
                <ul aria-label={t("inbox.listLabel")} className="divide-y">
                  {mails.map((mail) => (
                    <SimpleMailRow key={mail.id} mail={mail} onOpen={() => onOpenMail(mail.id)} />
                  ))}
                </ul>
              ) : messages.isPending ? (
                <p role="status" className="px-6 py-10 text-center text-muted-foreground text-sm">
                  {t("common.loading")}
                </p>
              ) : messages.isError ? (
                <div className="flex flex-col items-center gap-3 px-6 py-10 text-center text-muted-foreground text-sm">
                  <p role="alert">{t("inbox.loadFailed")}</p>
                  <Button type="button" variant="outline" size="sm" onClick={() => void messages.refetch()}>
                    {t("common.retry")}
                  </Button>
                </div>
              ) : (
                <div className="px-6 py-10 text-center">
                  <p className="font-medium text-sm">{t("anon.waitingTitle")}</p>
                  <p className="mx-auto mt-1.5 max-w-sm text-balance text-muted-foreground text-sm">
                    {t("anon.waitingBody")}
                  </p>
                </div>
              )}
            </div>
            {messages.hasNextPage ? (
              <div className="mt-3 flex justify-center">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={messages.isFetchingNextPage}
                  onClick={() => void messages.fetchNextPage()}
                >
                  {t("inbox.loadMore")}
                </Button>
              </div>
            ) : null}
          </section>

          <section className="mt-10">
            <div className="mb-2 flex items-baseline gap-2">
              <h2 className="font-medium text-sm">{t("anon.myAddresses")}</h2>
              <span className="meta-text text-muted-foreground text-xs">{list.length}</span>
            </div>
            <p className="mb-3 text-[13px] text-muted-foreground">{t("anon.myAddressesHint")}</p>
            <ul className="divide-y overflow-hidden rounded-lg border bg-card">
              {list.map((item) => {
                const [local, host] = splitAddress(item.address);
                return (
                  <li key={item.id} className="flex min-h-12 flex-wrap items-center gap-x-2 gap-y-1 py-1.5 pr-2 pl-4">
                    <span className="meta-text min-w-0 truncate text-sm">
                      {local}
                      <span className="text-muted-foreground">{host}</span>
                    </span>
                    {item.unread > 0 ? (
                      <Tag>
                        <span aria-hidden="true" className="size-1.5 rounded-full bg-foreground" />
                        {t("anon.newMail", { count: item.unread })}
                      </Tag>
                    ) : null}
                    <span className="flex-1" />
                    {item.id === current.id ? (
                      <span className="px-3 text-muted-foreground text-xs">{t("anon.viewing")}</span>
                    ) : (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={t("anon.switchToLabel", { address: item.address })}
                        onClick={() => choose(item.id)}
                      >
                        {t("anon.switchTo")}
                      </Button>
                    )}
                    <IconAction
                      icon={Trash2}
                      label={t("anon.deleteAddressLabel", { address: item.address })}
                      onClick={() => {
                        setRemoving(item);
                        setConfirmRemove(true);
                      }}
                    />
                  </li>
                );
              })}
            </ul>
          </section>
        </>
      ) : null}

      <p className="mt-10 text-muted-foreground text-xs leading-5">{t("anon.footer")}</p>

      {domain ? (
        <CustomPrefixDialog
          open={customOpen}
          onOpenChange={setCustomOpen}
          domains={state.domains}
          domainId={domain.id}
          onDomainChange={setDomainId}
          onGenerate={make}
        />
      ) : null}
      {dialog}
      <ConfirmDialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title={t("pool.deleteTitle", { address: removing?.address ?? "" })}
        body={t("pool.deleteBody")}
        confirmLabel={t("anon.deleteAddress")}
        pending={remove.isPending}
        onConfirm={() => {
          if (removing) remove.mutate(removing.id, { onSettled: () => setConfirmRemove(false) });
        }}
      />
    </main>
  );
}

/** 地址旁边的小标签（"1 封新邮件""仅这台设备"） */
function Tag({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <span
      title={title}
      className="inline-flex h-5 shrink-0 items-center gap-1.5 rounded-sm border px-1.5 text-[11px] text-foreground-2 leading-none"
    >
      {children}
    </span>
  );
}

/** 新地址用哪个域名。只影响接下来生成的地址，已经有的地址不会变 */
function DomainPicker({
  domains,
  value,
  onChange,
}: {
  domains: AnonState["domains"];
  value: number;
  onChange: (id: number) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <div className="flex items-center gap-2 text-[13px] text-muted-foreground" title={t("anon.domainLabel")}>
      <label htmlFor={id} className="shrink-0">
        {t("anon.domain")}
      </label>
      <Select value={String(value)} onValueChange={(next) => onChange(Number(next))}>
        <SelectTrigger
          id={id}
          aria-label={t("anon.domainLabel")}
          className="meta-text h-8 w-auto max-w-48 text-[13px] md:text-[13px]"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="meta-text">
          {domains.map((item) => (
            <SelectItem key={item.id} value={String(item.id)}>
              {item.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
