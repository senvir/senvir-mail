import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";

import { CustomPrefixDialog } from "@/components/anon/custom-prefix-dialog";
import { useGenerate } from "@/components/anon/use-generate";
import { ErrorText } from "@/components/form";
import { Loading } from "@/components/page-pending";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { type AnonState, useAnonState } from "@/lib/anon";
import { fallbackErrorKey } from "@/lib/api";
import { keys, useDomains, useUpdateDomain } from "@/lib/queries";
import { settingsLink } from "@/lib/settings-tabs";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 生成好了、或者点了"去设置"，页面要跳走的时候（手机上用来顺手收起抽屉） */
  onLeave?: () => void;
};

/**
 * 侧栏匿名这一边的"+"：和匿名页生成地址是同一套（同样的域名、格式、前缀规则），只是在原地弹窗。
 * 前缀不填就随机生成；生成好了直接打开这个地址。
 */
export function NewAnonDialog(props: Props) {
  const { t } = useTranslation();
  const state = useAnonState();
  if (state.data) return <NewAnonReady state={state.data} {...props} />;
  return (
    <Notice {...props}>
      {state.isError ? <DialogDescription role="alert">{t("anon.loadFailed")}</DialogDescription> : <Loading />}
    </Notice>
  );
}

function NewAnonReady({ state, open, onOpenChange, onLeave }: Props & { state: AnonState }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { generate, dialog } = useGenerate(state);
  // 新地址用哪个域名：没挑过就用设置里的默认域名，和匿名页一样
  const [domainId, setDomainId] = useState<number | null>(null);
  const domain =
    state.domains.find((item) => item.id === domainId) ??
    state.domains.find((item) => item.id === state.defaultDomainId) ??
    state.domains[0];

  if (!domain) return <EnableDomain open={open} onOpenChange={onOpenChange} onLeave={onLeave} />;

  return (
    <>
      <CustomPrefixDialog
        optional
        open={open}
        onOpenChange={onOpenChange}
        domains={state.domains}
        domainId={domain.id}
        onDomainChange={setDomainId}
        onGenerate={async (localPart) => {
          const result = await generate({ domainId: domain.id, localPart });
          if (result.status === "done") {
            void qc.invalidateQueries({ queryKey: keys.pool });
            void qc.invalidateQueries({ queryKey: keys.counts });
            onLeave?.();
            void navigate({ to: "/admin/anon/$addressId", params: { addressId: String(result.address.id) } });
          }
          return result;
        }}
      />
      {dialog}
    </>
  );
}

/**
 * 还没有能生成匿名地址的域名：有只用于长期的域名，就问一句要不要把它改成"两者都用"，改完弹窗直接变成生成表单；
 * 一个域名都没有，才让人去设置里添加。
 */
function EnableDomain({ open, onOpenChange, onLeave }: Props) {
  const { t } = useTranslation();
  const domains = useDomains();
  const update = useUpdateDomain();
  const candidates = (domains.data ?? []).filter((item) => item.purpose === "long");
  const [pickedId, setPickedId] = useState<number | null>(null);
  const picked = candidates.find((item) => item.id === pickedId) ?? candidates[0];
  const toSettings = (label: string, variant: "default" | "outline") => (
    <Button asChild variant={variant}>
      <Link
        {...settingsLink("domains")}
        onClick={() => {
          onOpenChange(false);
          onLeave?.();
        }}
      >
        {label}
      </Link>
    </Button>
  );

  return (
    <Notice open={open} onOpenChange={onOpenChange}>
      {!domains.data ? (
        domains.isError ? (
          <DialogDescription role="alert">{t(fallbackErrorKey(domains.error))}</DialogDescription>
        ) : (
          <Loading />
        )
      ) : picked ? (
        <>
          <DialogDescription>{t("anon.enableDomainBody")}</DialogDescription>
          {candidates.length > 1 ? (
            <Select value={String(picked.id)} onValueChange={(next) => setPickedId(Number(next))}>
              <SelectTrigger aria-label={t("anon.domainLabel")} className="meta-text w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="meta-text">
                {candidates.map((item) => (
                  <SelectItem key={item.id} value={String(item.id)}>
                    {item.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <p className="meta-text text-sm">{picked.name}</p>
          )}
          <ErrorText>{update.error ? t(fallbackErrorKey(update.error)) : null}</ErrorText>
          <DialogFooter>
            {toSettings(t("unclaimed.goSettings"), "outline")}
            <Button
              type="button"
              disabled={update.isPending}
              onClick={() => update.mutate({ id: picked.id, purpose: "both" })}
            >
              {t("anon.enableDomain")}
            </Button>
          </DialogFooter>
        </>
      ) : (
        <>
          <DialogDescription>{t("inbox.noDomainsBody")}</DialogDescription>
          <DialogFooter>{toSettings(t("inbox.goSettings"), "default")}</DialogFooter>
        </>
      )}
    </Notice>
  );
}

/** 还不能生成时（在加载、没加载出来、没有匿名域名）弹的那个说明框 */
function Notice({ open, onOpenChange, children }: Props & { children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("nav.newAnon")}</DialogTitle>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}
