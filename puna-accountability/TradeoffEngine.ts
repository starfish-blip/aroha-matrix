export interface TradeoffAssessment {
  benefits: string[];
  costs: string[];
  risks: string[];
  alternatives: string[];
}

export function assessTradeoffs(
  assessment: TradeoffAssessment
) {
  const warnings: string[] = [];

  if (!assessment.benefits.length)
    warnings.push("No expected benefits recorded");

  if (!assessment.costs.length)
    warnings.push("Costs have not been assessed");

  if (!assessment.risks.length)
    warnings.push("Risks have not been assessed");

  if (!assessment.alternatives.length)
    warnings.push("No alternative decisions recorded");

  return {
    complete: warnings.length === 0,
    warnings
  };
}
