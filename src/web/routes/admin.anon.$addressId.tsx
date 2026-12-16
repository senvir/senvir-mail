import { createFileRoute } from "@tanstack/react-router";
import { ArrowUpFromLine, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { AddressMailPage } from "@/components/address-mail-page";
import { DeletePoolDialog, PromoteDialog } from "@/components/pool-dialogs";
import { AnonPicker } from "@/components/view-pickers";
import { mailSearch, validateMailSearch } from "@/lib/mail-search";
import { usePoolAddress } from "@/lib/queries";

export const Route = createFileRoute("/admin/anon/$addressId")({
  validateSearch: validateMailSearch,
  component: AnonAddressPage,
});

/** 某一个匿名地址：看它收到的邮件，「⋯」里可以转成长期邮箱或者删除。换地址用头部的下拉 */
function AnonAddressPage() {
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
        heading={<AnonPicker current={target} />}
        memo={target?.memo}
        meta={[target?.unread ? t("inbox.unreadCount", { count: target.unread }) : null]}
        back="anon"
        backLabel={t("pool.back")}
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
        onDeleted={() => void navigate({ to: "/admin/anon", replace: true })}
      />
    </>
  );
}
