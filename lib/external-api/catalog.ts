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
    defaultPeriod:
      "snapshot — поточний місяць (Europe/Kyiv); зміни — поточний тиждень субота–п’ятниця",
    maxRangeDays: 366,
  },
  endpoints: [
    {
      method: "GET",
      path: "/api/external/v1",
      description: "Каталог доступних read-only ендпоінтів",
    },
    {
      method: "GET",
      path: "/api/external/v1/snapshot",
      description:
        "Аналітичний snapshot за період і рекомендовані ціни продажу фракцій для внутрішнього ринку та експорту",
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
      path: "/api/external/v1/inventory",
      description: "Залишки готової продукції та виробничих матеріалів",
    },
    {
      method: "GET",
      path: "/api/external/v1/debts",
      description: "Борги з залишком і зведення боргу за доставку сировини",
    },
    {
      method: "GET",
      path: "/api/external/v1/shifts",
      description: "Зміни за період з працівниками та випуском",
      query: ["from", "to", "status"],
    },
    {
      method: "GET",
      path: "/api/external/v1/openapi",
      description: "OpenAPI 3.0 схема для Custom GPT Actions та інших HTTP-клієнтів",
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
        "Read-only доступ до зрізів ERP для стороннього ШІ. Усі запити потребують Authorization: Bearer.",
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
      "/api/external/v1": {
        get: {
          operationId: "getCatalog",
          summary: "Каталог API",
          responses: { "200": { description: "OK" } },
        },
      },
      "/api/external/v1/snapshot": {
        get: {
          operationId: "getSnapshot",
          summary:
            "Snapshot за період і рекомендовані ціни фракцій як на /statistics?tab=cost",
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
      "/api/external/v1/inventory": {
        get: {
          operationId: "getInventory",
          summary: "Залишки складу",
          responses: { "200": { description: "OK" } },
        },
      },
      "/api/external/v1/debts": {
        get: {
          operationId: "getDebts",
          summary: "Борги",
          responses: { "200": { description: "OK" } },
        },
      },
      "/api/external/v1/shifts": {
        get: {
          operationId: "getShifts",
          summary: "Зміни за період",
          parameters: [
            { name: "from", in: "query", schema: { type: "string", format: "date" } },
            { name: "to", in: "query", schema: { type: "string", format: "date" } },
            {
              name: "status",
              in: "query",
              schema: { type: "string", enum: ["active", "completed", "all"] },
            },
          ],
          responses: { "200": { description: "OK" } },
        },
      },
    },
  };
}
