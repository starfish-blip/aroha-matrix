export interface ProvenanceLink {
  sourceId: string;
  claimId: string;
  relationship: string;
}

export function validateProvenance(
  links: ProvenanceLink[]
) {
  const failures: string[] = [];

  if (!links.length) {
    failures.push("No provenance relationships recorded");
  }

  for (const link of links) {
    if (!link.sourceId || !link.claimId || !link.relationship) {
      failures.push("Incomplete provenance relationship");
    }
  }

  return {
    valid: failures.length === 0,
    failures
  };
}
