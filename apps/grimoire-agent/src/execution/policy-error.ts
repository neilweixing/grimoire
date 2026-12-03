export class PolicyError extends Error {}

/** A host permission decision, distinct from tool or argument failures. */
export class PermissionDeniedError extends PolicyError {}

export class SkillSelectionError extends PolicyError {
  readonly code = "skill_selection_changed" as const;
}
