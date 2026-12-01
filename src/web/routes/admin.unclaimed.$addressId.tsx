import { createFileRoute } from "@tanstack/react-router";
import { MailPlus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { AddressMailPage } from "@/components/address-mail-page";
import { IconAction } from "@/components/icon-action";
import { ClaimDialog, DeleteUnclaimedDialog } from "@/components/unclaimed-dialogs";
import { mailSearch, validateMailSearch } from "@/lib/mail-search";
import { useUnclaimedAddress } from "@/lib/queries";

export const Route = createFileRoute("/admin/unclaimed/$addressId")({
  validateSearch: validateMailSearch,
  component: UnclaimedAddressPage,
});

/** 未认领里的某一个地址：看发给它的全部邮件，右上角可以建成正式邮箱或者全部删除。 */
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
        back="/admin/unclaimed"
        backLabel={t("unclaimed.back")}
        note={t("unclaimed.detailNote")}
        notFoundTitle={t("unclaimed.notFoundTitle")}
        notFoundBody={t("unclaimed.notFoundBody")}
        actions={
          <>
            <IconAction icon={MailPlus} label={t("unclaimed.claim")} onClick={() => setClaimOpen(true)} />
            <IconAction icon={Trash2} label={t("unclaimed.deleteAll")} onClick={() => setDeleteOpen(true)} />
          </>
        }
      />
      <ClaimDialog target={target} open={claimOpen} onOpenChange={setClaimOpen} />
      <DeleteUnclaimedDialog
        target={target}
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        onDeleted={() => void navigate({ to: "/admin/unclaimed" })}
      />
    </>
  );
}
