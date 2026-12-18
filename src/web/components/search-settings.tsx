import { useTranslation } from "react-i18next";

import { NumberSetting, SettingsBlock } from "@/components/settings-parts";
import { useServerSettings, useUpdateSettings } from "@/lib/queries";
import { SEARCH_SEGMENT } from "../../shared/rules";

/** 搜索：一次搜索往前查多少封邮件。改了由设置页右上角的"保存"一起存 */
export function SearchBlock() {
  const { t } = useTranslation();
  const settings = useServerSettings();
  const update = useUpdateSettings();

  return (
    <SettingsBlock id="search" title={t("settings.search")}>
      <NumberSetting
        label={t("settings.searchSegment")}
        hint={t("settings.searchSegmentHint", { ...SEARCH_SEGMENT })}
        unit={t("settings.searchSegmentUnit")}
        value={settings.data?.searchSegment}
        range={SEARCH_SEGMENT}
        onSave={(searchSegment) => update.mutateAsync({ searchSegment })}
      />
    </SettingsBlock>
  );
}
