import { createFileRoute, Link } from "@tanstack/react-router";
import { Inbox, MailPlus, MailX, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { AddressHeading } from "@/components/address-heading";
import { IconAction } from "@/components/icon-action";
import { MailView } from "@/components/mail/mail-view";
import { EmptyState } from "@/components/page";
import { Button } from "@/components/ui/button";
import { ClaimDialog, DeleteUnclaimedDialog } from "@/components/unclaimed-dialogs";
import { ApiError, fallbackErrorKey } from "@/lib/api";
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
  const id = Number(addressId);
  const address = useUnclaimedAddress(id);
  const [claimOpen, setClaimOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  if (!address.data) {
    const missing = address.error instanceof ApiError && address.error.status === 404;
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        {missing ? (
          <EmptyState icon={MailX} title={t("unclaimed.notFoundTitle")} body={t("unclaimed.notFoundBody")}>
            <Button asChild variant="outline">
              <Link to="/admin/unclaimed">{t("unclaimed.back")}</Link>
            </Button>
          </EmptyState>
        ) : (
          <p className="text-muted-foreground text-sm">
            {address.isError ? t(fallbackErrorKey(address.error)) : t("common.loading")}
          </p>
        )}
      </div>
    );
  }

  const target = address.data;
  return (
    <>
      <MailView
        key={target.id}
        scope={{ kind: "mailbox", id: target.id }}
        selectedId={mail ?? null}
        onSelect={(next, { replace }) => void navigate({ search: mailSearch(next), replace })}
        title={
          <AddressHeading
            address={target.address}
            back="/admin/unclaimed"
            backLabel={t("unclaimed.back")}
            note={t("unclaimed.detailNote")}
          />
        }
        actions={
          <>
            <IconAction icon={MailPlus} label={t("unclaimed.claim")} onClick={() => setClaimOpen(true)} />
            <IconAction icon={Trash2} label={t("unclaimed.deleteAll")} onClick={() => setDeleteOpen(true)} />
          </>
        }
        empty={<EmptyState icon={Inbox} title={t("inbox.emptyTitle")} body={t("inbox.emptyMailboxBody")} />}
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
