export const EXTERNAL_API_CATALOG = {
  name: "Forest Manufacture ERP",
  version: "v1",
  readOnly: true,
  auth: {
    type: "bearer",
    header: "Authorization",
    scheme: "Bearer",
    env: "ERP_EXTERNAL_API_KEY",
  },
  dates: {
    format: "YYYY-MM-DD",
    defaultPeriod: "поточний місяць (Europe/Kyiv)",
    maxRangeDays: 366,
  },
  endpoints: [
    {
      method: "GET",
      path: "/api/external/v1/snapshot",
      description:
        "Рекомендовані ціни продажу фракцій для внутрішнього ринку та експорту",
      query: [
        "from",
        "to",
        "monthlyTaxesUah",
        "monthlyElectricityUah",
        "includeManagementSalaryInCost",
        "markupPercent",
        "eurAddPerBag",
      ],
    },
  ],
} as const;

export function buildExternalOpenApi(baseUrl: string) {
  const serverUrl = baseUrl.replace(/\/$/, "");

  return {
    openapi: "3.0.3",
    info: {
      title: "Forest Manufacture ERP External API",
      version: "1.0.0",
      description:
        "Read-only рекомендовані ціни продажу фракцій. Усі запити потребують Authorization: Bearer.",
    },
    servers: [{ url: serverUrl }],
    security: [{ bearerAuth: [] }],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
        },
      },
    },
    paths: {
      "/api/external/v1/snapshot": {
        get: {
          operationId: "getFractionRecommendedPrices",
          summary:
            "Рекомендовані ціни фракцій для внутрішнього ринку та експорту",
          parameters: [
            { name: "from", in: "query", schema: { type: "string", format: "date" } },
            { name: "to", in: "query", schema: { type: "string", format: "date" } },
            {
              name: "monthlyTaxesUah",
              in: "query",
              schema: { type: "number", minimum: 0 },
            },
            {
              name: "monthlyElectricityUah",
              in: "query",
              schema: { type: "number", minimum: 0 },
            },
            {
              name: "includeManagementSalaryInCost",
              in: "query",
              schema: { type: "boolean" },
            },
            {
              name: "markupPercent",
              in: "query",
              schema: { type: "number", minimum: 0 },
            },
            {
              name: "eurAddPerBag",
              in: "query",
              schema: { type: "number", minimum: 0 },
            },
          ],
          responses: { "200": { description: "OK" } },
        },
      },
    },
  };
}
