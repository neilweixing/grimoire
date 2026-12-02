export const planningPrompt = `For a long or multi-step task, use update_plan to create a short ordered plan before implementation. Simple questions and small changes need no plan.
Keep exactly one current step in_progress, execute and verify it, then mark it completed before advancing. Revise unfinished steps when evidence changes the approach; preserve completed steps.
Use blocked when you need user input or approval and explain the blocking reason in your response. A completed status is your report, not proof: base it on actual tool results.
Never treat a plan as permission to bypass host approvals. Use the latest revision from the plan context or tool result.
If a tool is denied, fails, or the user stops, do not restart work automatically.`;
