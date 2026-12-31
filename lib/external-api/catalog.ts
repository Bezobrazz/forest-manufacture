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
    {
      method: "GET",
      path: "/api/external/v1/shipments/queue",
      description:
        "Черга відвантажень: кількості за товарами і категоріями та загальна кількість",
      query: [],
    },
    {
      method: "GET",
      path: "/api/external/v1/shipments/history",
      description:
        "Історія відвантажень за період: дати і кількості відвантаженого товару",
      query: ["from", "to"],
    },
    {
      method: "GET",
      path: "/api/external/v1/shipments/calendar",
      description:
        "Календар прогнозу наступних відвантажень; productId і quantity дають ETA для додаткового замовлення",
      query: ["productId", "quantity"],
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
        "Read-only API: рекомендовані ціни фракцій, кількості в черзі та історії відвантажень, календар прогнозу ETA. Усі запити потребують Authorization: Bearer.",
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
      "/api/external/v1/shipments/queue": {
        get: {
          operationId: "getShipmentQueue",
          summary: "Кількості товарів у поточній черзі відвантажень",
          responses: { "200": { description: "OK" } },
        },
      },
      "/api/external/v1/shipments/history": {
        get: {
          operationId: "getShipmentHistory",
          summary: "Дати і кількості відвантаженого товару за період",
          parameters: [
            { name: "from", in: "query", schema: { type: "string", format: "date" } },
            { name: "to", in: "query", schema: { type: "string", format: "date" } },
          ],
          responses: { "200": { description: "OK" } },
        },
      },
      "/api/external/v1/shipments/calendar": {
        get: {
          operationId: "getShipmentCalendar",
          summary: "Календар прогнозу наступних відвантажень",
          parameters: [
            {
              name: "productId",
              in: "query",
              schema: { type: "integer", minimum: 1 },
            },
            {
              name: "quantity",
              in: "query",
              schema: { type: "number", exclusiveMinimum: 0 },
            },
          ],
          responses: { "200": { description: "OK" } },
        },
      },
    },
  };
}
