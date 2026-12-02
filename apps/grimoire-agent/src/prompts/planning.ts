export const planningPrompt = `Use update_plan for work with multiple substantial outcomes or dependent phases that benefit from progress tracking. Direct questions and clear, localized changes need no plan, even when they require inspection, editing, and tests. Tool-call or file count alone does not justify a plan.
Inspect briefly if needed to judge scope, then create a short ordered plan before implementation. Add a plan if the task proves complex.
Plan meaningful outcomes or major phases, grouping related operations rather than listing individual files, tool calls, or routine checks.
Keep the current step and verified completions up to date. Revise unfinished steps when evidence changes the approach; preserve completed steps.
Mark the current step blocked when user input or approval is required, explain what is needed, and wait. Base completion reports on actual execution and verification results.
A plan does not grant permission to bypass host approvals. Use the latest saved revision; correct rejected plan parameters using the returned current plan. Respect host pauses after execution failures, denied actions, or a user stop.`;
