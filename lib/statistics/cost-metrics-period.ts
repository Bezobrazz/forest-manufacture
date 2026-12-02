export type CostMetricsPeriod = {
  startDay: string;
  endDay: string;
  usedPreviousPeriodFallback: boolean;
};

/**
 * Період для підсумкової собівартості.
 * Якщо в обраному діапазоні немає закупок/поїздок «Сировина» або немає
 * випуску (винагорода + З.П. змін на мішок) — беремо попередній діапазон
 * тієї ж довжини, коли там є повний набір вхідних даних.
 */
export const resolveCostMetricsPeriod = (options: {
  startDay: string;
  endDay: string;
  prevStartDay: string;
  prevEndDay: string;
  hasMaterialCosts: (startDay: string, endDay: string) => boolean;
  hasProduction: (startDay: string, endDay: string) => boolean;
}): CostMetricsPeriod => {
  const {
    startDay,
    endDay,
    prevStartDay,
    prevEndDay,
    hasMaterialCosts,
    hasProduction,
  } = options;

  const hasCostInputs = (from: string, to: string) =>
    hasMaterialCosts(from, to) && hasProduction(from, to);

  if (hasCostInputs(startDay, endDay)) {
    return { startDay, endDay, usedPreviousPeriodFallback: false };
  }

  if (hasCostInputs(prevStartDay, prevEndDay)) {
    return {
      startDay: prevStartDay,
      endDay: prevEndDay,
      usedPreviousPeriodFallback: true,
    };
  }

  return { startDay, endDay, usedPreviousPeriodFallback: false };
};
