import type { ComponentProps, KeyboardEvent } from "react";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { Check, ChevronRight, Search as SearchIcon } from "lucide-react";

export const Root = Dropdown.Root;
export const Trigger = Dropdown.Trigger;
export const Sub = Dropdown.Sub;
export const RadioGroup = Dropdown.RadioGroup;

function searchableKeyboard(event: KeyboardEvent<HTMLDivElement>) {
  if (event.nativeEvent.isComposing || event.target instanceof HTMLInputElement)
    return;
  const search = event.currentTarget.querySelector<HTMLInputElement>(
    ".cascade-menu-search input",
  );
  if (!search || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
  const items = [
    ...event.currentTarget.querySelectorAll<HTMLElement>(
      '[role^="menuitem"]:not([data-disabled])',
    ),
  ];
  if (
    (event.key === "ArrowUp" && event.target === items[0]) ||
    (event.key === "ArrowDown" && event.target === items.at(-1))
  ) {
    event.preventDefault();
    event.stopPropagation();
    search.focus({ preventScroll: true });
  }
}

export function Content({
  className = "",
  ...props
}: ComponentProps<typeof Dropdown.Content>) {
  return (
    <Dropdown.Portal>
      <Dropdown.Content
        side="top"
        align="end"
        sideOffset={8}
        collisionPadding={12}
        loop
        {...props}
        className={`cascade-menu z-[100] flex flex-col w-[228px] max-w-[min(_calc(100vw_-_24px),_var(--radix-dropdown-menu-content-available-width,_calc(100vw_-_24px))_)] max-h-[min(_360px,_var(--radix-dropdown-menu-content-available-height,_calc(100dvh_-_24px))_)] pt-[5px] pr-[5px] pb-[5px] pl-[5px] overflow-y-auto [border:1px_solid_var(--border)] rounded-[var(--menu-radius)] bg-surface [box-shadow:var(--menu-shadow)] text-ink text-[14px] leading-[20px] [&.model-menu]:w-[288px] [@media_(max-width:_560px)]:w-[calc((100vw_-_32px)_*_0.4)] ${className}`}
      />
    </Dropdown.Portal>
  );
}
export function SubContent({
  className = "",
  onKeyDownCapture,
  ...props
}: ComponentProps<typeof Dropdown.SubContent>) {
  return (
    <Dropdown.Portal>
      <Dropdown.SubContent
        sideOffset={4}
        alignOffset={-5}
        collisionPadding={12}
        loop
        {...props}
        className={`cascade-menu z-[100] flex flex-col max-w-[min(_calc(100vw_-_24px),_var(--radix-dropdown-menu-content-available-width,_calc(100vw_-_24px))_)] max-h-[min(_360px,_var(--radix-dropdown-menu-content-available-height,_calc(100dvh_-_24px))_)] pt-[5px] pr-[5px] pb-[5px] pl-[5px] overflow-y-auto [border:1px_solid_var(--border)] rounded-[var(--menu-radius)] bg-surface [box-shadow:var(--menu-shadow)] text-ink text-[14px] leading-[20px] [&.model-menu]:w-[288px] [@media_(max-width:_560px)]:w-[calc((100vw_-_32px)_*_0.4)] cascade-submenu w-[304px] [@media_(max-width:_560px)]:w-[calc((100vw_-_32px)_*_0.6)] ${className}`}
        onKeyDownCapture={(event) => {
          searchableKeyboard(event);
          if (!event.defaultPrevented) onKeyDownCapture?.(event);
        }}
      />
    </Dropdown.Portal>
  );
}
export function Item({
  className = "",
  ...props
}: ComponentProps<typeof Dropdown.Item>) {
  return (
    <Dropdown.Item
      {...props}
      className={`cascade-menu-item flex items-center gap-[6px] shrink-0 w-full min-h-[36px] pt-[8px] pr-[12px] pb-[8px] pl-[12px] [border:0] rounded-[var(--menu-row-radius)] bg-transparent text-ink text-left [font-family:inherit] text-[14px] leading-[20px] cursor-pointer [outline:none] select-none [&[data-highlighted]]:bg-accent-soft [&[aria-checked=true]]:bg-accent-soft [&:focus-visible]:[outline:1px_solid_var(--accent)] [&:focus-visible]:[outline-offset:-2px] [&[data-disabled]]:opacity-[0.45] [&[data-disabled]]:cursor-not-allowed [&_>_svg]:shrink-0 ${className}`}
    />
  );
}
export function SubTrigger({
  className = "",
  children,
  ...props
}: ComponentProps<typeof Dropdown.SubTrigger>) {
  return (
    <Dropdown.SubTrigger
      {...props}
      className={`cascade-menu-item flex items-center gap-[6px] shrink-0 w-full min-h-[36px] pt-[8px] pr-[12px] pb-[8px] pl-[12px] [border:0] rounded-[var(--menu-row-radius)] bg-transparent text-ink text-left [font-family:inherit] text-[14px] leading-[20px] cursor-pointer [outline:none] select-none [&[data-highlighted]]:bg-accent-soft [&[aria-checked=true]]:bg-accent-soft [&:focus-visible]:[outline:1px_solid_var(--accent)] [&:focus-visible]:[outline-offset:-2px] [&[data-disabled]]:opacity-[0.45] [&[data-disabled]]:cursor-not-allowed [&_>_svg]:shrink-0 cascade-menu-subtrigger [&[data-state=open]]:bg-accent-soft ${className}`}
    >
      {children}
      <ChevronRight size={14} className={"menu-sub-arrow shrink-0"} />
    </Dropdown.SubTrigger>
  );
}
export function RadioItem({
  className = "",
  children,
  ...props
}: ComponentProps<typeof Dropdown.RadioItem>) {
  return (
    <Dropdown.RadioItem
      {...props}
      className={`cascade-menu-item flex items-center gap-[6px] shrink-0 w-full min-h-[36px] pt-[8px] pr-[12px] pb-[8px] pl-[12px] [border:0] rounded-[var(--menu-row-radius)] bg-transparent text-ink text-left [font-family:inherit] text-[14px] leading-[20px] cursor-pointer [outline:none] select-none [&[data-highlighted]]:bg-accent-soft [&[aria-checked=true]]:bg-accent-soft [&:focus-visible]:[outline:1px_solid_var(--accent)] [&:focus-visible]:[outline-offset:-2px] [&[data-disabled]]:opacity-[0.45] [&[data-disabled]]:cursor-not-allowed [&_>_svg]:shrink-0 ${className}`}
    >
      {children}
      <Dropdown.ItemIndicator
        className={"menu-check shrink-0 inline-flex items-center"}
      >
        <Check size={14} />
      </Dropdown.ItemIndicator>
    </Dropdown.RadioItem>
  );
}
export function Label({
  className = "",
  ...props
}: ComponentProps<typeof Dropdown.Label>) {
  return (
    <Dropdown.Label
      {...props}
      className={`cascade-menu-label shrink-0 pt-[8px] pr-[12px] pb-[8px] pl-[12px] text-text text-[12px] leading-[18px] [overflow-wrap:anywhere] ${className}`}
    />
  );
}
export function Separator() {
  return (
    <Dropdown.Separator
      className={
        "cascade-menu-separator h-[1px] shrink-0 mt-[4px] mr-[8px] mb-[4px] ml-[8px] bg-border"
      }
    />
  );
}
export function Empty({ children }: { children: React.ReactNode }) {
  return (
    <div
      className={
        "cascade-menu-empty pt-[12px] pr-[12px] pb-[12px] pl-[12px] text-text text-[14px] leading-[20px]"
      }
      role="status"
    >
      {children}
    </div>
  );
}
export function Search({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
}) {
  return (
    <div
      className={
        "cascade-menu-search flex items-center gap-[6px] shrink-0 mt-[4px] mr-[7px] mb-[8px] ml-[7px] pt-[8px] pr-[8px] pb-[8px] pl-[8px] [border:1px_solid_var(--border)] rounded-[8px] bg-canvas text-muted [&_input]:w-full [&_input]:min-w-0 [&_input]:pt-0 [&_input]:pr-0 [&_input]:pb-0 [&_input]:pl-0 [&_input]:[border:0] [&_input]:rounded-none [&_input]:bg-transparent [&_input]:text-ink [&_input]:text-[14px] [&_input]:leading-[20px] [&_input]:[outline:none] [&_input]:[box-shadow:none] [&:focus-within]:border-accent-border [&_>_svg]:shrink-0"
      }
    >
      <SearchIcon size={14} />
      <input
        type="text"
        value={value}
        aria-label={label}
        placeholder={label}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" || event.key === "Tab") return;
          event.stopPropagation();
          if (event.nativeEvent.isComposing) return;
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            const items = [
              ...event.currentTarget
                .closest('[role="menu"]')!
                .querySelectorAll<HTMLElement>(
                  '[role^="menuitem"]:not([data-disabled])',
                ),
            ];
            (event.key === "ArrowUp" ? items.at(-1) : items[0])?.focus({
              preventScroll: true,
            });
          } else if (event.key === "Enter") event.preventDefault();
        }}
      />
    </div>
  );
}
