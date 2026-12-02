import { useRef, useState } from "react";
import { ComposerPrimitive, useAui } from "@assistant-ui/react";
import { Layers, Paperclip, Plus } from "lucide-react";
import { useI18n } from "../../i18n/i18n";
import * as Menu from "../../shared/ui/menu";
import { useComposerSkills } from "./composer-skills";
import { insertSkillCommand } from "./skill-completion";

export function ComposerActions() {
  const { t } = useI18n();
  const aui = useAui();
  const { skills, pending, error, reload } = useComposerSkills();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const focusComposer = useRef(false);
  const fileButton = useRef<HTMLButtonElement>(null);
  const choices = skills.filter((skill) =>
    `${skill.name} ${skill.description}`
      .toLowerCase()
      .includes(query.toLowerCase()),
  );
  return (
    <Menu.Root
      modal={false}
      open={open}
      onOpenChange={(value) => {
        setOpen(value);
        if (value) {
          setQuery("");
          void reload();
        }
      }}
    >
      {/* Keep the chooser mounted while the menu closes and the OS dialog is open. */}
      <ComposerPrimitive.AddAttachment
        ref={fileButton}
        hidden
        tabIndex={-1}
        aria-hidden="true"
      />
      <Menu.Trigger asChild>
        <button
          type="button"
          className={
            "composer-more grid [place-items:center] w-[32px] h-[32px] shrink-0 pt-0 pr-0 pb-0 pl-0 [border:0] rounded-[50%] bg-transparent text-muted [&:hover]:bg-accent-soft [&:hover]:text-text [&[data-state=open]]:bg-accent-soft [&[data-state=open]]:text-text"
          }
          aria-label={t("moreActions")}
          title={t("moreActions")}
        >
          <Plus size={18} />
        </button>
      </Menu.Trigger>
      <Menu.Content
        className="composer-action-menu"
        align="start"
        aria-label={t("moreActions")}
        onCloseAutoFocus={(event) => {
          if (focusComposer.current) {
            event.preventDefault();
            focusComposer.current = false;
            document
              .querySelector<HTMLTextAreaElement>(".composer-input")
              ?.focus();
          }
        }}
      >
        <Menu.Item onSelect={() => fileButton.current?.click()}>
          <Paperclip size={16} />
          <span
            className={
              "menu-item-label block flex-1 min-w-0 overflow-hidden text-ellipsis whitespace-nowrap"
            }
          >
            {t("addLocalFiles")}
          </span>
        </Menu.Item>
        <Menu.Sub onOpenChange={() => setQuery("")}>
          <Menu.SubTrigger
            className="composer-skill-trigger"
            disabled={pending || !skills.length}
          >
            <Layers size={16} />
            <span
              className={
                "menu-item-label block flex-1 min-w-0 overflow-hidden text-ellipsis whitespace-nowrap"
              }
            >
              {t(
                pending
                  ? "skillsLoading"
                  : skills.length
                    ? "useSkill"
                    : "noAvailableSkills",
              )}
            </span>
          </Menu.SubTrigger>
          <Menu.SubContent
            className="composer-skill-menu"
            aria-label={t("useSkill")}
          >
            <Menu.Search
              value={query}
              onChange={setQuery}
              label={t("searchOptions")}
            />
            <div
              className={"cascade-menu-list flex-auto min-h-0 overflow-y-auto"}
            >
              {choices.map((skill) => (
                <Menu.Item
                  key={skill.filePath}
                  textValue={skill.name}
                  onSelect={() => {
                    aui.composer.setText(
                      insertSkillCommand(
                        aui.composer.getState().text,
                        skill,
                        skills,
                      ),
                    );
                    focusComposer.current = true;
                    setOpen(false);
                  }}
                >
                  <span className={"menu-item-copy flex-1 min-w-0"}>
                    <span
                      className={
                        "menu-item-label block flex-1 min-w-0 overflow-hidden text-ellipsis whitespace-nowrap"
                      }
                    >
                      {skill.name}
                    </span>
                    {skill.description && (
                      <span
                        className={
                          "menu-item-description [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:2] overflow-hidden [overflow-wrap:anywhere] mt-[4px] text-text text-[12px] leading-[18px]"
                        }
                      >
                        {skill.description}
                      </span>
                    )}
                  </span>
                </Menu.Item>
              ))}
              {!choices.length && (
                <Menu.Empty>{t("noMatchingOptions")}</Menu.Empty>
              )}
            </div>
          </Menu.SubContent>
        </Menu.Sub>
        {error && (
          <Menu.Label
            className={"error-text [color:var(--theme-danger,_#a05f45)]"}
            role="alert"
          >
            {t("skillsLoadFailed")}
          </Menu.Label>
        )}
      </Menu.Content>
    </Menu.Root>
  );
}
