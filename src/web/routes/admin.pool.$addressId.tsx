import { createFileRoute } from "@tanstack/react-router";
import { ArrowUpFromLine, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { AddressMailPage } from "@/components/address-mail-page";
import { IconAction } from "@/components/icon-action";
import { DeletePoolDialog, PromoteDialog } from "@/components/pool-dialogs";
import { mailSearch, validateMailSearch } from "@/lib/mail-search";
import { usePoolAddress } from "@/lib/queries";

export const Route = createFileRoute("/admin/pool/$addressId")({
  validateSearch: validateMailSearch,
  component: PoolAddressPage,
});

/** 匿名池里的某一个地址：看它收到的邮件，右上角可以转成长期邮箱或者删除。 */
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
        back="/admin/pool"
        backLabel={t("pool.back")}
        note={t("pool.detailNote")}
        notFoundTitle={t("pool.notFoundTitle")}
        notFoundBody={t("pool.notFoundBody")}
        actions={
          <>
            <IconAction icon={ArrowUpFromLine} label={t("pool.promote")} onClick={() => setPromoteOpen(true)} />
            <IconAction icon={Trash2} label={t("pool.delete")} onClick={() => setDeleteOpen(true)} />
          </>
        }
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
