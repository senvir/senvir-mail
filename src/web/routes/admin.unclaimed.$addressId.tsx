import { createFileRoute } from "@tanstack/react-router";
import { MailPlus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { AddressMailPage } from "@/components/address-mail-page";
import { AddressSwitcher } from "@/components/address-switcher";
import { ClaimDialog, DeleteUnclaimedDialog } from "@/components/unclaimed-dialogs";
import { mailSearch, validateMailSearch } from "@/lib/mail-search";
import { useUnclaimedAddress, useUnclaimedList } from "@/lib/queries";

export const Route = createFileRoute("/admin/unclaimed/$addressId")({
  validateSearch: validateMailSearch,
  component: UnclaimedAddressPage,
});

/** 头部地址下拉里的候选：和未认领列表一样按地址搜 */
function useUnclaimedOptions(q: string) {
  const list = useUnclaimedList(q, true);
  const groups = list.data?.groups ?? [];
  return {
    options: groups.map(({ id, address }) => ({ id, address })),
    // 服务端只给最近来信的那些地址；搜索时是在全部里找，不算被截断（和未认领列表的判断一致）
    more: !q && (list.data?.total.addresses ?? 0) > groups.length,
    pending: list.isPending,
  };
}

/** 未认领里的某一个地址：看发给它的全部邮件，头部可以换到别的地址，「⋯」里可以建成正式邮箱或者全部删除。 */
function UnclaimedAddressPage() {
  const { t } = useTranslation();
  const { addressId } = Route.useParams();
  const { mail } = Route.useSearch();
  const navigate = Route.useNavigate();
  const address = useUnclaimedAddress(Number(addressId));
  const target = address.data ?? null;
  const [claimOpen, setClaimOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  return (
    <>
      <AddressMailPage
        address={address}
        mailId={mail ?? null}
        onSelect={(next, { replace }) => void navigate({ search: mailSearch(next), replace })}
        heading={
          target ? (
            <AddressSwitcher
              address={target.address}
              currentId={target.id}
              useOptions={useUnclaimedOptions}
              placeholder={t("unclaimed.searchPlaceholder")}
              onSwitch={(id) => void navigate({ to: "/admin/unclaimed/$addressId", params: { addressId: String(id) } })}
            />
          ) : null
        }
        back="unclaimed"
        backLabel={t("unclaimed.back")}
        note={t("unclaimed.detailNote")}
        notFoundTitle={t("unclaimed.notFoundTitle")}
        notFoundBody={t("unclaimed.notFoundBody")}
        actions={[
          { icon: MailPlus, label: t("unclaimed.claim"), onSelect: () => setClaimOpen(true) },
          { icon: Trash2, label: t("unclaimed.deleteAll"), onSelect: () => setDeleteOpen(true) },
        ]}
      />
      <ClaimDialog target={target} open={claimOpen} onOpenChange={setClaimOpen} />
      <DeleteUnclaimedDialog
        targets={target ? [target] : []}
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        onDeleted={() => void navigate({ to: "/admin/manage/$tab", params: { tab: "unclaimed" } })}
      />
    </>
  );
}
