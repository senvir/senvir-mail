import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowUpFromLine, Inbox, MailX, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { AddressHeading } from "@/components/address-heading";
import { IconAction } from "@/components/icon-action";
import { MailView } from "@/components/mail/mail-view";
import { EmptyState } from "@/components/page";
import { DeletePoolDialog, PromoteDialog } from "@/components/pool-dialogs";
import { Button } from "@/components/ui/button";
import { ApiError, fallbackErrorKey } from "@/lib/api";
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
  const id = Number(addressId);
  const address = usePoolAddress(id);
  const [promoteOpen, setPromoteOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  if (!address.data) {
    const missing = address.error instanceof ApiError && address.error.status === 404;
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        {missing ? (
          <EmptyState icon={MailX} title={t("pool.notFoundTitle")} body={t("pool.notFoundBody")}>
            <Button asChild variant="outline">
              <Link to="/admin/pool">{t("pool.back")}</Link>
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
            back="/admin/pool"
            backLabel={t("pool.back")}
            note={t("pool.detailNote")}
          />
        }
        actions={
          <>
            <IconAction icon={ArrowUpFromLine} label={t("pool.promote")} onClick={() => setPromoteOpen(true)} />
            <IconAction icon={Trash2} label={t("pool.delete")} onClick={() => setDeleteOpen(true)} />
          </>
        }
        empty={<EmptyState icon={Inbox} title={t("inbox.emptyTitle")} body={t("inbox.emptyMailboxBody")} />}
      />
      <PromoteDialog target={target} open={promoteOpen} onOpenChange={setPromoteOpen} />
      <DeletePoolDialog
        targets={[target]}
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        onDeleted={() => void navigate({ to: "/admin/pool" })}
      />
    </>
  );
}
