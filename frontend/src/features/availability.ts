/** Something that only makes sense when the server has at least one of these features. */
export interface FeatureRequirement {
  /** Feature ids; met when any one is available. Absent means always met. */
  readonly requiresAnyFeature?: readonly string[];
}

/** True when there is no requirement, or any listed feature is available. An empty list is never met. */
export function isFeatureMet(
  requirement: FeatureRequirement,
  available: ReadonlySet<string>,
): boolean {
  const required = requirement.requiresAnyFeature;
  if (required === undefined) {
    return true;
  }
  return required.some((id) => available.has(id));
}
