import assert from "node:assert/strict";
import test from "node:test";
import {
  isExternalApiAuthorized,
  readBearerToken,
  safeEqualSecret,
} from "./auth";

test("readBearerToken reads Authorization Bearer", () => {
  const request = new Request("http://localhost/api/external/v1", {
    headers: { authorization: "Bearer secret-token" },
  });
  assert.equal(readBearerToken(request), "secret-token");
});

test("readBearerToken rejects missing or non-bearer header", () => {
  assert.equal(
    readBearerToken(new Request("http://localhost/api/external/v1")),
    null
  );
  assert.equal(
    readBearerToken(
      new Request("http://localhost/api/external/v1", {
        headers: { authorization: "Basic abc" },
      })
    ),
    null
  );
});

test("safeEqualSecret compares equal and different values", () => {
  assert.equal(safeEqualSecret("same-key", "same-key"), true);
  assert.equal(safeEqualSecret("same-key", "other-key"), false);
});

test("isExternalApiAuthorized uses ERP_EXTERNAL_API_KEY", () => {
  const previous = process.env.ERP_EXTERNAL_API_KEY;
  process.env.ERP_EXTERNAL_API_KEY = "test-external-key";

  try {
    const ok = new Request("http://localhost/api/external/v1", {
      headers: { authorization: "Bearer test-external-key" },
    });
    const bad = new Request("http://localhost/api/external/v1", {
      headers: { authorization: "Bearer wrong-key" },
    });

    assert.equal(isExternalApiAuthorized(ok), true);
    assert.equal(isExternalApiAuthorized(bad), false);
  } finally {
    if (previous === undefined) {
      delete process.env.ERP_EXTERNAL_API_KEY;
    } else {
      process.env.ERP_EXTERNAL_API_KEY = previous;
    }
  }
});
