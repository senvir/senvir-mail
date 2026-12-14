import { createFileRoute } from "@tanstack/react-router";
import { ArrowUpFromLine, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { AddressMailPage } from "@/components/address-mail-page";
import { DeletePoolDialog, PromoteDialog } from "@/components/pool-dialogs";
import { mailSearch, validateMailSearch } from "@/lib/mail-search";
import { usePoolAddress, usePoolList } from "@/lib/queries";

export const Route = createFileRoute("/admin/pool/$addressId")({
  validateSearch: validateMailSearch,
  component: PoolAddressPage,
});

/** 头部地址下拉里的候选：和匿名池列表一样按地址或备注搜，备注显示在地址旁边 */
function usePoolOptions(q: string) {
  const list = usePoolList(q, true);
  const options = list.data?.pages.flatMap((page) =>
    page.items.map(({ id, address, memo }) => ({ id, address, hint: memo })),
  );
  return { options: options ?? [], more: list.hasNextPage, pending: list.isPending };
}

/** 匿名池里的某一个地址：看它收到的邮件，头部可以换到别的地址，「⋯」里可以转成长期邮箱或者删除。 */
function PoolAddressPage() {
  const { t } = useTranslation();
  const { addressId } = Route.useParams();
  const { mail } = Route.useSearch();
  const navigate = Route.useNavigate();
  const address = usePoolAddress(Number(addressId));
  const target = address.data ?? null;
  const [promoteOpen, setPromoteOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  return (
    <>
      <AddressMailPage
        address={address}
        mailId={mail ?? null}
        onSelect={(next, { replace }) => void navigate({ search: mailSearch(next), replace })}
        switcher={{
          useOptions: usePoolOptions,
          placeholder: t("pool.searchPlaceholder"),
          onSwitch: (id) => void navigate({ to: "/admin/pool/$addressId", params: { addressId: String(id) } }),
        }}
        back="/admin/pool"
        backLabel={t("pool.back")}
        note={t("pool.detailNote")}
        notFoundTitle={t("pool.notFoundTitle")}
        notFoundBody={t("pool.notFoundBody")}
        actions={[
          { icon: ArrowUpFromLine, label: t("pool.promote"), onSelect: () => setPromoteOpen(true) },
          { icon: Trash2, label: t("pool.delete"), onSelect: () => setDeleteOpen(true) },
        ]}
      />
      <PromoteDialog target={target} open={promoteOpen} onOpenChange={setPromoteOpen} />
      <DeletePoolDialog
        targets={target ? [target] : []}
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        onDeleted={() => void navigate({ to: "/admin/pool" })}
      />
    </>
  );
}
