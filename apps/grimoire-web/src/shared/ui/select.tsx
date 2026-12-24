import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { Check, ChevronDown, Search } from "lucide-react";
import { useI18n } from "../../i18n/i18n";

type SelectOption = {
  value: string;
  label: string;
  description?: string;
  disabled?: boolean;
};

export function Select({
  value,
  onChange,
  options,
  label,
  placeholder,
  disabled = false,
  searchable = false,
  allowCustom = false,
  id,
  className = "",
}: {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  label: string;
  placeholder?: string;
  disabled?: boolean;
  searchable?: boolean;
  allowCustom?: boolean;
  id?: string;
  className?: string;
}) {
  const { t } = useI18n();
  const uid = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const selected = options.find((option) => option.value === value);
  const filtered = options.filter((option) =>
    `${option.label} ${option.value} ${option.description ?? ""}`
      .toLowerCase()
      .includes(query.toLowerCase()),
  );
  const choices: SelectOption[] = [...filtered];
  if (
    allowCustom &&
    query.trim() &&
    query.trim().length <= 200 &&
    !options.some((option) => option.value === query.trim())
  )
    choices.push({
      value: query.trim(),
      label: query.trim(),
      description: t("customModelId"),
    });
  const choose = (option: SelectOption) => {
    if (option.disabled) return;
    onChange(option.value);
    setOpen(false);
    requestAnimationFrame(() => trigger.current?.focus());
  };
  const show = () => {
    if (disabled || trigger.current?.matches(":disabled")) return;
    setQuery("");
    const index = options.findIndex(
      (option) => option.value === value && !option.disabled,
    );
    setActive(
      index >= 0
        ? index
        : Math.max(
            0,
            options.findIndex((option) => !option.disabled),
          ),
    );
    setOpen(true);
  };
  useLayoutEffect(() => {
    if (!open || !popup.current || !trigger.current) return;
    const element = popup.current;
    const place = () => {
      const rect = trigger.current!.getBoundingClientRect();
      const width = Math.min(
        Math.max(rect.width, searchable ? 260 : 180),
        window.innerWidth - 24,
      );
      const anchorTop = Math.max(
        12,
        Math.min(rect.top, window.innerHeight - 12),
      );
      const anchorBottom = Math.max(
        12,
        Math.min(rect.bottom, window.innerHeight - 12),
      );
      const below = window.innerHeight - anchorBottom - 14;
      const above = anchorTop - 14;
      const upwards = below < 240 && above > below;
      const height = Math.min(340, Math.max(80, upwards ? above : below));
      Object.assign(element.style, {
        width: `${width}px`,
        maxHeight: `${height}px`,
        left: `${Math.max(12, Math.min(rect.left, window.innerWidth - width - 12))}px`,
        top: upwards ? "auto" : `${anchorBottom + 6}px`,
        bottom: upwards ? `${window.innerHeight - anchorTop + 6}px` : "auto",
      });
    };
    element.showPopover();
    place();
    (searchable ? search.current : list.current)?.focus({
      preventScroll: true,
    });
    const scroll = (event: Event) => {
      if (!element.contains(event.target as Node)) place();
    };
    window.addEventListener("resize", place);
    document.addEventListener("scroll", scroll, true);
    return () => {
      if (element.isConnected && element.matches(":popover-open"))
        element.hidePopover();
      window.removeEventListener("resize", place);
      document.removeEventListener("scroll", scroll, true);
    };
  }, [open, searchable]);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);
  useEffect(() => {
    if (open && disabled) setOpen(false);
  }, [disabled, open]);
  useEffect(() => {
    if (open)
      document
        .getElementById(`${uid}-option-${active}`)
        ?.scrollIntoView({ block: "nearest" });
  }, [open, active, uid]);
  const keyboard = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (!open) {
      if (["ArrowDown", "ArrowUp"].includes(event.key)) {
        event.preventDefault();
        show();
      }
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
      return;
    }
    if (event.key === "Tab") {
      setOpen(false);
      return;
    }
    const enabled = choices
      .map((option, index) => (option.disabled ? -1 : index))
      .filter((index) => index >= 0);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const current = enabled.indexOf(active);
      const next = current + (event.key === "ArrowDown" ? 1 : -1);
      setActive(enabled[(next + enabled.length) % enabled.length] ?? 0);
    } else if (
      event.key === "Enter" ||
      (event.key === " " && event.target !== search.current)
    ) {
      event.preventDefault();
      if (choices[active]) choose(choices[active]);
    } else if (
      event.target !== search.current &&
      (event.key === "Home" || event.key === "End")
    ) {
      event.preventDefault();
      setActive(
        event.key === "Home" ? (enabled[0] ?? 0) : (enabled.at(-1) ?? 0),
      );
    }
  };
  return (
    <div
      className={`select-control w-full min-w-0 relative ${className}`}
      ref={root}
      onKeyDown={keyboard}
    >
      <button
        type="button"
        id={id}
        ref={trigger}
        className={
          "select-trigger flex items-center justify-between gap-[12px] w-full min-h-[36px] pt-[8px] pr-[10px] pb-[8px] pl-[10px] [border:1px_solid_var(--border)] rounded-[7px] bg-surface text-ink text-left [font-family:inherit] text-[12px] [font-weight:inherit] [font-style:inherit] leading-[inherit] cursor-pointer [transition:border-color_120ms,_box-shadow_120ms] [&_>_span]:min-w-0 [&_>_span]:overflow-hidden [&_>_span]:text-ellipsis [&_>_span]:whitespace-nowrap [&_>_svg]:shrink-0 [&_>_svg]:text-muted [&_>_svg]:[transition:transform_120ms] [&:hover:not(:disabled)]:border-accent-border [&:focus-visible]:border-accent [&:focus-visible]:[outline:none] [&:focus-visible]:[box-shadow:0_0_0_2px_var(--theme-focus,_#a65f4312)] [&[aria-expanded=true]]:border-accent [&[aria-expanded=true]]:[outline:none] [&[aria-expanded=true]]:[box-shadow:0_0_0_2px_var(--theme-focus,_#a65f4312)] [&:disabled]:opacity-[0.45] [&:disabled]:cursor-not-allowed"
        }
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={`${uid}-list`}
        disabled={disabled}
        title={selected?.label || value}
        onClick={() => (open ? setOpen(false) : show())}
      >
        <span className={!value ? "select-placeholder text-muted" : ""}>
          {selected?.label || value || placeholder || t("selectOption")}
        </span>
        <ChevronDown
          size={14}
          className={open ? "chevron-open [transform:rotate(180deg)]" : ""}
        />
      </button>
      {open && (
        <div
          ref={popup}
          popover="manual"
          className={
            "select-popup fixed [inset:auto] mt-0 mr-0 mb-0 ml-0 overflow-hidden [-webkit-app-region:no-drag] text-ink [font-family:inherit] text-[12px] [font-weight:inherit] [font-style:inherit] leading-[inherit] pt-[5px] pr-[5px] pb-[5px] pl-[5px] [border:1px_solid_var(--border)] rounded-[var(--menu-radius)] bg-surface [box-shadow:var(--menu-shadow)] [&:popover-open]:flex [&:popover-open]:flex-col [&::backdrop]:bg-transparent [&_.select-search_input]:w-full [&_.select-search_input]:min-w-0 [&_.select-search_input]:pt-[4px] [&_.select-search_input]:pr-0 [&_.select-search_input]:pb-[4px] [&_.select-search_input]:pl-0 [&_.select-search_input]:[border:0] [&_.select-search_input]:rounded-none [&_.select-search_input]:bg-transparent [&_.select-search_input]:text-ink [&_.select-search_input]:[font-family:inherit] [&_.select-search_input]:[font-size:inherit] [&_.select-search_input]:[font-weight:inherit] [&_.select-search_input]:[font-style:inherit] [&_.select-search_input]:leading-[inherit] [&_.select-search_input]:[outline:none] [&_.select-search_input]:[box-shadow:none]"
          }
        >
          {searchable && (
            <div
              className={
                "select-search flex items-center shrink-0 gap-[8px] pt-[6px] pr-[8px] pb-[10px] pl-[8px] mb-[4px] [border-bottom:1px_solid_var(--border)] text-muted [&_>_svg]:shrink-0"
              }
            >
              <Search size={14} />
              <input
                ref={search}
                value={query}
                aria-label={t("searchOptions")}
                aria-controls={`${uid}-list`}
                aria-activedescendant={
                  choices[active] ? `${uid}-option-${active}` : undefined
                }
                placeholder={
                  allowCustom ? t("enterOrSelectModel") : t("searchOptions")
                }
                onChange={(event) => {
                  setQuery(event.target.value);
                  setActive(0);
                }}
              />
            </div>
          )}
          <div
            id={`${uid}-list`}
            ref={list}
            className={
              "select-options overflow-auto overscroll-contain min-h-0 [outline:none]"
            }
            role="listbox"
            tabIndex={searchable ? -1 : 0}
            aria-label={label}
            aria-activedescendant={
              choices[active] ? `${uid}-option-${active}` : undefined
            }
          >
            {choices.map((option, index) => (
              <button
                type="button"
                id={`${uid}-option-${index}`}
                key={option.value}
                role="option"
                tabIndex={-1}
                aria-selected={option.value === value}
                aria-disabled={option.disabled || undefined}
                disabled={option.disabled}
                className={`select-option flex items-center gap-[12px] w-full min-h-[34px] pt-[8px] pr-[10px] pb-[8px] pl-[10px] [border:0] bg-transparent text-ink text-left [font-family:inherit] text-[12px] [font-weight:inherit] [font-style:inherit] leading-[inherit] cursor-pointer rounded-[var(--menu-row-radius)] [&_>_span]:flex-1 [&_>_span]:min-w-0 [&_>_svg]:shrink-0 [&_>_svg]:text-accent [&.is-highlighted:not(:disabled)]:bg-accent-soft [&[aria-selected=true]]:bg-accent-soft [&:focus-visible]:[outline:1px_solid_var(--accent)] [&:focus-visible]:[outline-offset:-2px] [&:disabled]:opacity-[0.45] [&:disabled]:cursor-not-allowed ${active === index ? "is-highlighted" : ""}`}
                onPointerMove={() => setActive(index)}
                onClick={() => choose(option)}
                title={option.label}
              >
                <span>
                  <span
                    className={
                      "select-option-label block overflow-hidden text-ellipsis whitespace-nowrap"
                    }
                  >
                    {option.label}
                  </span>
                  {option.description && (
                    <span
                      className={
                        "select-option-description block overflow-hidden text-ellipsis whitespace-nowrap mt-[3px] text-[12px] leading-[18px] text-text"
                      }
                    >
                      {option.description}
                    </span>
                  )}
                </span>
                {option.value === value && <Check size={14} />}
              </button>
            ))}
            {!choices.length && (
              <p
                className={
                  "select-empty mt-0 mr-0 mb-0 ml-0 pt-[12px] pr-[10px] pb-[12px] pl-[10px] text-text text-[12px]"
                }
              >
                {allowCustom ? t("enterOrSelectModel") : t("noMatchingOptions")}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
