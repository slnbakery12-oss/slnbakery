import { validateWebhookCfOrderId } from "../supabase/functions/_shared/cashfree.ts";

console.log("=== Production validateWebhookCfOrderId Suite ===\n");

let passed = 0;
let total = 0;

function assertTest(name: string, condition: boolean, details?: any) {
  total++;
  if (condition) {
    passed++;
    console.log(`[PASS] ${name}`);
  } else {
    console.error(`[FAIL] ${name}`, details);
  }
}

// 1. Matching IDs accepted
{
  const rawWebhook = `{
    "data": {
      "order": {
        "order_id": "BC3DFB1E",
        "cf_order_id": 1479915507062118400,
        "order_amount": 99.00
      },
      "payment": {
        "cf_payment_id": 1479745994571784704,
        "payment_status": "SUCCESS"
      }
    }
  }`;

  const res = validateWebhookCfOrderId(rawWebhook, "1479915507062118400");
  assertTest(
    "1. Matching IDs: production helper accepts matching exact cf_order_id",
    res.valid === true && res.cfOrderId === "1479915507062118400",
    res
  );
}

// 2. Mismatching IDs rejected
{
  const rawWebhook = `{
    "data": {
      "order": {
        "order_id": "BC3DFB1E",
        "cf_order_id": 1479915507062118400
      }
    }
  }`;

  const res = validateWebhookCfOrderId(rawWebhook, "1479915507062118999");
  assertTest(
    "2. Mismatching IDs: production helper rejects mismatched gateway order ID",
    res.valid === false &&
      res.error === "Gateway order ID mismatch for this transaction." &&
      res.statusCode === 400,
    res
  );
}

// 3. Missing ID rejected
{
  const rawWebhook = `{
    "data": {
      "order": {
        "order_id": "BC3DFB1E",
        "order_amount": 99.00
      }
    }
  }`;

  const res = validateWebhookCfOrderId(rawWebhook, "1479915507062118400");
  assertTest(
    "3. Missing ID: production helper rejects payload without cf_order_id",
    res.valid === false &&
      res.error === "Invalid webhook payload structure: missing or malformed cf_order_id." &&
      res.statusCode === 400,
    res
  );
}

// 4. Null ID rejected
{
  const rawWebhook = `{
    "data": {
      "order": {
        "order_id": "BC3DFB1E",
        "cf_order_id": null
      }
    }
  }`;

  const res = validateWebhookCfOrderId(rawWebhook, "1479915507062118400");
  assertTest(
    "4. Null ID: production helper rejects explicit null cf_order_id",
    res.valid === false &&
      res.error === "Invalid webhook payload structure: missing or malformed cf_order_id." &&
      res.statusCode === 400,
    res
  );
}

// 5. Empty ID rejected
{
  const rawWebhook = `{
    "data": {
      "order": {
        "order_id": "BC3DFB1E",
        "cf_order_id": ""
      }
    }
  }`;

  const res = validateWebhookCfOrderId(rawWebhook, "1479915507062118400");
  assertTest(
    "5. Empty ID: production helper rejects empty string cf_order_id",
    res.valid === false &&
      res.error === "Invalid webhook payload structure: missing or malformed cf_order_id." &&
      res.statusCode === 400,
    res
  );
}

// 6. Malformed ID rejected
{
  const rawWebhook = `{
    "data": {
      "order": {
        "order_id": "BC3DFB1E",
        "cf_order_id": "malicious$#*id"
      }
    }
  }`;

  const res = validateWebhookCfOrderId(rawWebhook, "malicious$#*id");
  assertTest(
    "6. Malformed ID: production helper rejects invalid characters",
    res.valid === false &&
      res.error === "Invalid webhook payload structure: missing or malformed cf_order_id." &&
      res.statusCode === 400,
    res
  );
}

// 7. Duplicate cf_order_id rejected
{
  const rawWebhook = `{
    "data": {
      "order": {
        "order_id": "BC3DFB1E",
        "cf_order_id": 1479915507062118400,
        "cf_order_id": 1479915507062118401
      }
    }
  }`;

  const res = validateWebhookCfOrderId(rawWebhook, "1479915507062118400");
  assertTest(
    "7. Duplicate cf_order_id: production helper rejects duplicate cf_order_id in order object",
    res.valid === false &&
      res.error?.includes("ambiguous duplicate key 'cf_order_id'") === true &&
      res.statusCode === 400,
    res
  );
}

// 8. Duplicate order key rejected
{
  const rawWebhook = `{
    "data": {
      "order": { "cf_order_id": 1479915507062118400 },
      "order": { "cf_order_id": 1479915507062118401 }
    }
  }`;

  const res = validateWebhookCfOrderId(rawWebhook, "1479915507062118400");
  assertTest(
    "8. Duplicate order key: production helper rejects duplicate order key in data object",
    res.valid === false &&
      res.error?.includes("ambiguous duplicate key 'order'") === true &&
      res.statusCode === 400,
    res
  );
}

// 9. Duplicate key after nested objects rejected
{
  const rawWebhook = `{
    "data": {
      "order": {
        "cf_order_id": 1479915507062118400,
        "customer": { "name": "John", "address": { "city": "Bengaluru" } },
        "cf_order_id": 1479915507062118401
      }
    }
  }`;

  const res = validateWebhookCfOrderId(rawWebhook, "1479915507062118400");
  assertTest(
    "9. Duplicate key after nested objects: production helper rejects duplicate after nested object",
    res.valid === false &&
      res.error?.includes("ambiguous duplicate key 'cf_order_id'") === true &&
      res.statusCode === 400,
    res
  );
}

// 10. Exact 64-bit ID preserved and matched
{
  const large64BitId = "1479745994571784704"; // Beyond Number.MAX_SAFE_INTEGER
  const rawWebhook = `{
    "data": {
      "order": {
        "order_id": "BC3DFB1E",
        "cf_order_id": ${large64BitId}
      }
    }
  }`;

  const parsedWithJs = JSON.parse(rawWebhook);
  const jsTruncatedId = String(parsedWithJs.data.order.cf_order_id);
  const res = validateWebhookCfOrderId(rawWebhook, large64BitId);

  assertTest(
    "10. Exact 64-bit ID preserved: matches exact digits without IEEE-754 truncation",
    res.valid === true &&
      res.cfOrderId === large64BitId &&
      jsTruncatedId === "1479745994571784700" &&
      res.cfOrderId !== jsTruncatedId,
    {
      exactExtracted: res.cfOrderId,
      jsTruncated: jsTruncatedId,
    }
  );
}

console.log(`\nResults: ${passed}/${total} tests passed.`);
if (passed !== total) {
  Deno.exit(1);
}
