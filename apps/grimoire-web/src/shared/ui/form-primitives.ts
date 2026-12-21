/** Shared class tokens for dense form layouts; keeps repeated Tailwind chains in one place. */
export const panelClassName =
  "text-[12px] leading-[20px] [border:1px_solid_var(--theme-border,_#eae0d7)] rounded-[9px] pt-[19px] pr-[19px] pb-[19px] pl-[19px] mt-[20px] [background:var(--theme-panel,_#fffcf7)]";

export const formHeadingClassName =
  "form-heading flex items-center justify-between mb-[18px] [&_h4]:font-semibold [&_h4]:text-[16px] [&_h4]:leading-[24px] [&_h4]:mt-0 [&_h4]:mr-0 [&_h4]:mb-0 [&_h4]:ml-0 [&_h4]:text-ink";

export const formGridClassName =
  "form-grid grid [grid-template-columns:1fr_1fr] gap-[18px_15px] [&_label]:flex [&_label]:flex-col [&_label]:gap-[8px] [&_label]:text-[13px] [&_label]:leading-[20px] [&_label]:text-ink [&_input]:text-[12px] [&_input]:pt-[10px] [&_input]:pr-[10px] [&_input]:pb-[10px] [&_input]:pl-[10px] [&_input]:bg-surface [&_input]:[border:1px_solid_var(--border)] [&_input]:rounded-[5px] [&_input]:min-w-0 [&_input]:w-full [&_input]:text-ink [&_select]:text-[12px] [&_select]:pt-[10px] [&_select]:pr-[10px] [&_select]:pb-[10px] [&_select]:pl-[10px] [&_select]:bg-surface [&_select]:[border:1px_solid_var(--border)] [&_select]:rounded-[5px] [&_select]:min-w-0 [&_select]:w-full [&_select]:text-ink [&_input::placeholder]:[color:var(--theme-muted,_#bcb0a4)] [@media_(max-width:_759px)]:[grid-template-columns:1fr]";

export const textButtonClassName =
  "text-button inline-flex items-center justify-center gap-[6px] leading-[20px] align-middle whitespace-nowrap bg-transparent text-ink text-[12px] pt-[6px] pr-[6px] pb-[6px] pl-[6px] [&_>_svg]:block [&_>_svg]:shrink-0";

export const primaryButtonClassName =
  "primary-button flex items-center justify-center gap-[7px] bg-accent [color:var(--theme-on-accent,_#fffaf5)] pt-[10px] pr-[14px] pb-[10px] pl-[14px] text-[12px] rounded-[6px]";

export const iconButtonClassName =
  "icon-button inline-flex items-center justify-center shrink-0 w-[30px] h-[30px] rounded-[6px] bg-transparent [color:var(--theme-muted,_#95816f)] [&:hover]:[background:var(--theme-hover,_#efe7e0)] [&:hover]:[color:var(--theme-text,_#85573f)]";

export const errorBannerClassName =
  "error-banner flex items-center gap-[7px] [background:var(--theme-danger-soft,_#fbefeb)] [border:1px_solid_var(--theme-danger-border,_#eedad1)] [color:var(--theme-danger,_#a05f45)] text-[12px] rounded-[7px] pt-[12px] pr-[12px] pb-[12px] pl-[12px] leading-[1.6] mt-[10px] mr-0 mb-[10px] ml-0";

export const fullWidthLabelClassName =
  "full-width [grid-column:1/-1] [@media_(max-width:_759px)]:[grid-column:auto]";
