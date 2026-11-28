// ==============================================================================
// SRI LAXMI NARASIMHA BAKERY
// Supabase Edge Function: cashfree-webhook
// Path: supabase/functions/cashfree-webhook/index.ts
//
// Handles asynchronous Cashfree Payment Gateway webhooks (API v2023-08-01).
// Verifies HMAC-SHA256 signature using raw text body before parsing.
// Supports:
//   1. PAYMENT_SUCCESS_WEBHOOK: Idempotently captures payment via confirm_cashfree_payment_verified
//      and records a SUCCESS attempt in public.cashfree_payment_attempts.
//   2. PAYMENT_FAILED_WEBHOOK: Records gateway failure telemetry without mutating payments.status.
//   3. PAYMENT_USER_DROPPED_WEBHOOK: Records abandoned session telemetry without mutating payments.status.
// ==============================================================================

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.8";
import {
  validateCashfreeWebhookTimestamp,
  verifyCashfreeWebhookSignature,
  parseInrToPaise,
  extractExactJsonPath,
  validateWebhookCfOrderId,
} from "../_shared/cashfree.ts";

/**
 * Computes a standard SHA-256 hex string using Web Crypto API.
 */
async function computeSha256Hex(data: string): Promise<string> {
  const encoder = new TextEncoder();
  const hashBuffer = await crypto.subtle.digest("SHA-256", encoder.encode(data));
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, "0")).join("");
}

serve(async (req: Request) => {
  // 1. Accept POST requests only
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json" },
    });
  }

  // 2. Read headers: x-webhook-timestamp & x-webhook-signature
  const timestamp = req.headers.get("x-webhook-timestamp");
  const signature = req.headers.get("x-webhook-signature");

  if (!timestamp || !signature) {
    console.warn("[Cashfree Webhook] Missing signature headers.", {
      operation: "verify_headers",
      category: "missing_signature_headers",
    });
    return new Response(
      JSON.stringify({ error: "Missing required webhook authentication headers." }),
      { status: 401, headers: { "Content-Type": "application/json" } }
    );
  }

  // 3. Validate timestamp format and clock skew before signature verification
  const timestampValidation = validateCashfreeWebhookTimestamp(timestamp);
  if (!timestampValidation.valid) {
    console.warn("[Cashfree Webhook] Invalid webhook timestamp.", {
      operation: "validate_timestamp",
      category: "invalid_timestamp",
    });
    return new Response(
      JSON.stringify({ error: timestampValidation.error || "Invalid webhook timestamp." }),
      { status: 401, headers: { "Content-Type": "application/json" } }
    );
  }

  // 4. Read request body as raw text. Never parse before signature verification.
  let rawBody: string;
  try {
    rawBody = await req.text();
  } catch {
    console.error("[Cashfree Webhook] Failed to read request body stream.", {
      operation: "read_body",
      category: "body_read_error",
    });
    return new Response(
      JSON.stringify({ error: "Unable to read request body." }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }

  // 5. Retrieve Cashfree secret key securely from environment
  const cashfreeSecret = Deno.env.get("CASHFREE_SECRET_KEY");
  if (!cashfreeSecret) {
    console.error("[Configuration] Missing CASHFREE_SECRET_KEY in server environment.");
    return new Response(
      JSON.stringify({ error: "Server configuration error: Webhook secret not configured." }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }

  // 6. Verify HMAC-SHA256 signature using the raw body and CASHFREE_SECRET_KEY
  const isValidSignature = await verifyCashfreeWebhookSignature(
    rawBody,
    timestamp,
    signature,
    cashfreeSecret
  );

  if (!isValidSignature) {
    console.warn("[Cashfree Webhook] Invalid webhook signature.", {
      operation: "verify_signature",
      category: "signature_verification_failed",
    });
    return new Response(
      JSON.stringify({ error: "Invalid webhook signature." }),
      { status: 401, headers: { "Content-Type": "application/json" } }
    );
  }

  // 7. Parse JSON only after signature verification
  let payload: any;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    console.warn("[Cashfree Webhook] Malformed JSON payload after verified signature.", {
      operation: "parse_json",
      category: "malformed_json",
    });
    return new Response(
      JSON.stringify({ error: "Malformed JSON payload." }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }

  // 8. Validate supported event types:
  //    - PAYMENT_SUCCESS_WEBHOOK
  //    - PAYMENT_FAILED_WEBHOOK
  //    - PAYMENT_USER_DROPPED_WEBHOOK
  const eventType = typeof payload?.type === "string" ? payload.type.trim() : "";
  const supportedEvents = [
    "PAYMENT_SUCCESS_WEBHOOK",
    "PAYMENT_FAILED_WEBHOOK",
    "PAYMENT_USER_DROPPED_WEBHOOK",
  ];

  if (!supportedEvents.includes(eventType)) {
    return new Response(
      JSON.stringify({
        received: true,
        ignored: true,
        reason: `Ignored event type: ${eventType || "UNKNOWN"}`,
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  }

  // 9. Validate the Cashfree payload structure (API v2023-08-01):
  const orderData = payload?.data?.order;
  const paymentData = payload?.data?.payment;

  // PAYMENT_USER_DROPPED_WEBHOOK may have a missing or partial payment object, but must have orderData.
  // PAYMENT_FAILED_WEBHOOK and PAYMENT_SUCCESS_WEBHOOK must have both valid order and payment objects.
  if (!orderData || typeof orderData !== "object") {
    console.warn("[Cashfree Webhook] Missing order object in payload data.", {
      operation: "validate_payload",
      category: "invalid_payload_structure",
    });
    return new Response(
      JSON.stringify({ error: "Invalid webhook payload structure: missing order details." }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }

  if (eventType === "PAYMENT_FAILED_WEBHOOK" && (!paymentData || typeof paymentData !== "object")) {
    console.warn("[Cashfree Webhook] Missing payment object in PAYMENT_FAILED_WEBHOOK.", {
      operation: "validate_payload",
      category: "invalid_payload_structure",
    });
    return new Response(
      JSON.stringify({ error: "Invalid webhook payload structure: missing payment details for failed event." }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }

  const rawMerchantOrderReference = orderData.order_id;
  const merchantOrderReference = typeof rawMerchantOrderReference === "string"
    ? rawMerchantOrderReference.trim()
    : "";

  if (!merchantOrderReference) {
    console.warn("[Cashfree Webhook] Missing order reference.", {
      operation: "validate_payload",
      category: "missing_identifier",
    });
    return new Response(
      JSON.stringify({ error: "Missing required order reference." }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }

  // Validate event_time safely
  let eventTimeStr: string;
  if (payload?.event_time !== undefined && payload?.event_time !== null) {
    if (typeof payload.event_time !== "string" || isNaN(Date.parse(payload.event_time))) {
      console.warn("[Cashfree Webhook] Invalid event_time supplied in payload.", {
        operation: "validate_event_time",
        category: "invalid_timestamp",
      });
      return new Response(
        JSON.stringify({ error: "Invalid webhook payload structure: invalid event_time." }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      );
    }
    eventTimeStr = new Date(payload.event_time).toISOString();
  } else {
    eventTimeStr = new Date().toISOString();
  }

  // Extract payment fields safely (for USER_DROPPED, paymentData may be partial or omitted)
  // CRITICAL: Cashfree API v2023-08-01 provides data.payment.cf_payment_id as a 64-bit integer literal
  // (e.g. 1479745994571784704) which exceeds JavaScript Number.MAX_SAFE_INTEGER (9007199254740991).
  // Standard JSON.parse truncates the trailing digits (converting it to 1479745994571784700).
  // We use extractExactJsonPath to safely extract the exact un-rounded string directly from rawBody.
  // NO LOSSY FALLBACK & DUPLICATE KEY DEFENSE:
  // - If duplicate keys exist along the path (e.g. multiple "cf_payment_id", "payment", or "data" keys),
  //   JSON.parse would keep the last occurrence while sequential extraction could differ. We strictly
  //   reject ambiguous duplicate keys with HTTP 400.
  // - If a payment object exists and claims to have cf_payment_id, but the exact string cannot be safely
  //   extracted without precision loss, we strictly reject with HTTP 400.
  let exactCfPaymentId: string | null = null;
  if (paymentData && typeof paymentData === "object") {
    const extraction = extractExactJsonPath(rawBody, ["data", "payment", "cf_payment_id"]);

    if (extraction.hasDuplicateAlongPath) {
      console.warn("[Cashfree Webhook] Duplicate JSON property detected along payment path.", {
        operation: "extract_payment_id",
        category: "duplicate_key_defense",
        duplicateKey: extraction.duplicateKeyName,
      });
      return new Response(
        JSON.stringify({ error: `Invalid webhook payload: ambiguous duplicate key '${extraction.duplicateKeyName || "unknown"}' detected.` }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      );
    }

    exactCfPaymentId = extraction.value;

    // If paymentData has a cf_payment_id field but exact extraction failed or produced invalid chars:
    if ("cf_payment_id" in paymentData && (!exactCfPaymentId || !/^[0-9A-Za-z_-]+$/.test(exactCfPaymentId))) {
      console.warn("[Cashfree Webhook] Failed to safely extract exact cf_payment_id without precision loss.", {
        operation: "extract_payment_id",
        category: "precision_loss_defense",
      });
      return new Response(
        JSON.stringify({ error: "Invalid webhook payload: unable to verify payment ID precision." }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      );
    }
  }

  const cfPaymentId = exactCfPaymentId;

  // Strict Event-Specific Payment Status Validation:
  // - PAYMENT_SUCCESS_WEBHOOK: must have string payment_status === "SUCCESS"
  // - PAYMENT_FAILED_WEBHOOK: must have string payment_status === "FAILED"
  // - PAYMENT_USER_DROPPED_WEBHOOK: always recorded as "USER_DROPPED" regardless of partial payload
  let paymentStatus: string;
  if (eventType === "PAYMENT_SUCCESS_WEBHOOK") {
    const rawStatus = paymentData?.payment_status;
    if (typeof rawStatus !== "string" || rawStatus.trim().toUpperCase() !== "SUCCESS") {
      console.warn("[Cashfree Webhook] Invalid status for PAYMENT_SUCCESS_WEBHOOK.", {
        operation: "validate_payment_status",
        category: "invalid_status",
        rawStatus,
      });
      return new Response(
        JSON.stringify({ error: "Invalid webhook payload structure: PAYMENT_SUCCESS_WEBHOOK must have payment_status SUCCESS." }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      );
    }
    paymentStatus = "SUCCESS";
  } else if (eventType === "PAYMENT_FAILED_WEBHOOK") {
    const rawStatus = paymentData?.payment_status;
    if (typeof rawStatus !== "string" || rawStatus.trim().toUpperCase() !== "FAILED") {
      console.warn("[Cashfree Webhook] Invalid status for PAYMENT_FAILED_WEBHOOK.", {
        operation: "validate_payment_status",
        category: "invalid_status",
        rawStatus,
      });
      return new Response(
        JSON.stringify({ error: "Invalid webhook payload structure: PAYMENT_FAILED_WEBHOOK must have payment_status FAILED." }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      );
    }
    paymentStatus = "FAILED";
  } else {
    // PAYMENT_USER_DROPPED_WEBHOOK
    paymentStatus = "USER_DROPPED";
  }

  // Validate amount (must be finite positive number)
  const rawPaymentAmount = paymentData?.payment_amount ?? orderData?.order_amount;
  const numericAmount = Number(rawPaymentAmount);
  if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
    console.warn("[Cashfree Webhook] Invalid or non-positive amount in payload.", {
      operation: "validate_amount",
      category: "invalid_amount",
      rawAmount: rawPaymentAmount,
    });
    return new Response(
      JSON.stringify({ error: "Invalid webhook payload structure: amount must be a positive number." }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }

  // Strict INR Currency Validation:
  // - Obtain currency from paymentData.payment_currency, falling back to orderData.order_currency only when absent/null.
  // - Do NOT default missing currency to INR. Reject missing, non-string, or non-INR currency with HTTP 400.
  const rawCurrency = (paymentData?.payment_currency !== undefined && paymentData?.payment_currency !== null)
    ? paymentData.payment_currency
    : orderData?.order_currency;

  if (typeof rawCurrency !== "string" || rawCurrency.trim().toUpperCase() !== "INR") {
    console.warn("[Cashfree Webhook] Invalid or unsupported currency in payload.", {
      operation: "validate_currency",
      category: "invalid_currency",
      rawCurrency,
    });
    return new Response(
      JSON.stringify({ error: "Invalid webhook payload structure: currency must be INR." }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }
  const paymentCurrency = "INR";

  const rawPaymentMethod = paymentData?.payment_method;
  const paymentMethodStr = typeof rawPaymentMethod === "string"
    ? rawPaymentMethod
    : (rawPaymentMethod && typeof rawPaymentMethod === "object" ? JSON.stringify(rawPaymentMethod) : null);

  const errorDetails = paymentData?.error_details;
  const errorCode = errorDetails?.error_code || null;
  const errorDescription = errorDetails?.error_description || (eventType === "PAYMENT_USER_DROPPED_WEBHOOK" ? "Customer abandoned the checkout modal." : null);

  // 10. Compute Stable Idempotency Key
  // - If cf_payment_id exists (SUCCESS / FAILED): uniquely identifies that specific bank attempt.
  // - If cf_payment_id is missing: derived from SHA-256 of the signed timestamp + signature with an event-specific prefix.
  let attemptIdempotencyKey: string;
  if (cfPaymentId) {
    attemptIdempotencyKey = `cf_pay_${cfPaymentId}_${eventType}`;
  } else {
    const rawSignatureHash = await computeSha256Hex(`${timestamp}_${signature}`);
    const eventPrefix = eventType === "PAYMENT_USER_DROPPED_WEBHOOK" ? "cf_drop" : "cf_fail";
    attemptIdempotencyKey = `${eventPrefix}_${merchantOrderReference}_${rawSignatureHash.slice(0, 32)}`;
  }

  // 11. Initialize Supabase admin client
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  if (!supabaseUrl || !supabaseServiceKey) {
    console.error("[Configuration] Missing Supabase internal service credentials.");
    return new Response(
      JSON.stringify({ error: "Server configuration error: Database service unreachable." }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }

  const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });

  // 12. Database lookup:
  // Step A: Query public.orders by order_number
  const { data: matchedOrder, error: orderLookupError } = await supabaseAdmin
    .from("orders")
    .select("id, order_number")
    .eq("order_number", merchantOrderReference)
    .maybeSingle();

  if (orderLookupError) {
    console.error("[Database] Failed to lookup order by order_number.", {
      operation: "lookup_order",
      category: "query_error",
      message: orderLookupError.message,
    });
    return new Response(
      JSON.stringify({ error: "Database error looking up order reference. Please retry." }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }

  if (!matchedOrder) {
    console.warn("[Database] No matching order found for merchant order reference.", {
      operation: "lookup_order",
      category: "order_not_found",
    });
    return new Response(
      JSON.stringify({ error: "No matching order found for this order reference." }),
      { status: 404, headers: { "Content-Type": "application/json" } }
    );
  }

  // Step B: Query public.payments for the matched order
  const { data: paymentRecord, error: paymentLookupError } = await supabaseAdmin
    .from("payments")
    .select("id, order_id, amount, currency, method, cf_order_id, status")
    .eq("order_id", matchedOrder.id)
    .maybeSingle();

  if (paymentLookupError) {
    console.error("[Database] Failed to lookup payment by order_id.", {
      operation: "lookup_payment",
      category: "query_error",
      message: paymentLookupError.message,
    });
    return new Response(
      JSON.stringify({ error: "Database error looking up payment reference. Please retry." }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }

  if (!paymentRecord) {
    console.warn("[Database] No matching payment record found for order.", {
      operation: "lookup_payment",
      category: "payment_not_found",
    });
    return new Response(
      JSON.stringify({ error: "No matching payment record found for this order." }),
      { status: 404, headers: { "Content-Type": "application/json" } }
    );
  }

  if (paymentRecord.method !== "cashfree") {
    console.warn("[Database] Payment record method is not cashfree.", {
      operation: "validate_payment_method",
      category: "method_mismatch",
    });
    return new Response(
      JSON.stringify({ error: "Payment method mismatch for this transaction." }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }

  const gatewayCfOrderId = typeof paymentRecord.cf_order_id === "string"
    ? paymentRecord.cf_order_id.trim()
    : "";

  if (!gatewayCfOrderId) {
    console.error("[Database] Payment record missing attached Cashfree gateway order ID.", {
      operation: "validate_cf_order_id",
      category: "missing_gateway_reference",
    });
    return new Response(
      JSON.stringify({ error: "Payment record is missing attached Cashfree gateway reference." }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }

  // Gateway Order ID Verification:
  // Validate exact cf_order_id from raw webhook body and strictly match against registered gateway cf_order_id.
  const orderIdValidation = validateWebhookCfOrderId(rawBody, gatewayCfOrderId);
  if (!orderIdValidation.valid) {
    console.warn("[Cashfree Webhook] Gateway order ID validation failed.", {
      operation: "validate_cf_order_id",
      category: "order_id_validation_error",
      error: orderIdValidation.error,
    });
    return new Response(
      JSON.stringify({ error: orderIdValidation.error || "Gateway order ID validation failed." }),
      { status: orderIdValidation.statusCode || 400, headers: { "Content-Type": "application/json" } }
    );
  }

  const webhookCfOrderId = orderIdValidation.cfOrderId!;

  // Helper to record payment attempt idempotently
  const recordAttempt = async () => {
    const attemptPayload = {
      order_id: matchedOrder.id,
      payment_id: paymentRecord.id,
      cf_order_id: webhookCfOrderId,
      cf_payment_id: cfPaymentId,
      event_type: eventType,
      attempt_status: paymentStatus,
      amount: numericAmount,
      currency: paymentCurrency,
      error_code: errorCode,
      error_description: errorDescription,
      payment_method: paymentMethodStr,
      idempotency_key: attemptIdempotencyKey,
      event_time: eventTimeStr,
      raw_payload: payload,
    };

    const { error: insertError } = await supabaseAdmin
      .from("cashfree_payment_attempts")
      .upsert(attemptPayload, { onConflict: "idempotency_key", ignoreDuplicates: true });

    if (insertError) {
      console.error("[Database] Failed to record cashfree payment attempt.", {
        operation: "record_attempt",
        category: "insert_error",
        message: insertError.message,
      });
      throw new Error(`Failed to record attempt: ${insertError.message}`);
    }
  };

  // 13. BRANCH BY EVENT TYPE
  // ----------------------------------------------------------------------------
  // Case A: PAYMENT_FAILED_WEBHOOK or PAYMENT_USER_DROPPED_WEBHOOK
  // ----------------------------------------------------------------------------
  if (eventType === "PAYMENT_FAILED_WEBHOOK" || eventType === "PAYMENT_USER_DROPPED_WEBHOOK") {
    try {
      await recordAttempt();
    } catch (err: unknown) {
      // Return 500 so Cashfree will retry transient database errors
      return new Response(
        JSON.stringify({ error: "Failed to record payment attempt telemetry. Please retry." }),
        { status: 500, headers: { "Content-Type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({
        success: true,
        recorded: true,
        event_type: eventType,
        order_number: matchedOrder.order_number,
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  }

  // ----------------------------------------------------------------------------
  // Case B: PAYMENT_SUCCESS_WEBHOOK
  // ----------------------------------------------------------------------------
  if (!cfPaymentId) {
    console.warn("[Cashfree Webhook] Missing cf_payment_id for success webhook.", {
      operation: "validate_payload",
      category: "missing_payment_id",
    });
    return new Response(
      JSON.stringify({ error: "Missing required cf_payment_id for success confirmation." }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }

  if (paymentStatus !== "SUCCESS") {
    console.warn("[Cashfree Webhook] Payment status is not SUCCESS for success event.", {
      operation: "validate_payment_status",
      category: "non_success_status",
      status: paymentStatus,
    });
    return new Response(
      JSON.stringify({
        received: true,
        ignored: true,
        reason: `Payment status is ${paymentStatus}. Only SUCCESS payments are confirmed.`,
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  }

  if (paymentCurrency !== "INR") {
    console.warn("[Cashfree Webhook] Payment currency mismatch.", {
      operation: "validate_currency",
      category: "currency_mismatch",
    });
    return new Response(
      JSON.stringify({ error: `Unsupported currency: ${paymentCurrency}. Sri Laxmi Narasimha Bakery only accepts INR.` }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }

  // Validate payment amount has exact INR decimal precision (no more than 2 decimal places)
  const webhookAmountParsed = parseInrToPaise(rawPaymentAmount);
  if (!webhookAmountParsed.valid) {
    console.warn("[Cashfree Webhook] Invalid webhook payment amount format.", {
      operation: "validate_amount",
      category: "invalid_amount_format",
    });
    return new Response(
      JSON.stringify({ error: "Invalid payment amount format in webhook payload." }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }

  const dbAmountParsed = parseInrToPaise(paymentRecord.amount);
  if (!dbAmountParsed.valid) {
    console.error("[Database] Invalid amount stored in payment record.", {
      operation: "validate_amount",
      category: "invalid_db_amount",
    });
    return new Response(
      JSON.stringify({ error: "Invalid payment amount stored in database." }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }

  if (webhookAmountParsed.paise !== dbAmountParsed.paise) {
    console.error("[Validation] Amount mismatch between webhook and database record.", {
      operation: "validate_amount",
      category: "amount_mismatch",
    });
    return new Response(
      JSON.stringify({ error: "Payment amount does not match expected order total." }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }

  const validatedAmount = webhookAmountParsed.paise / 100;
  const resolvedOrderId: string = paymentRecord.order_id;

  // Execute confirm_cashfree_payment_verified RPC
  const { data: confirmResult, error: confirmError } = await supabaseAdmin.rpc(
    "confirm_cashfree_payment_verified",
    {
      p_order_id: resolvedOrderId,
      p_cf_order_id: webhookCfOrderId,
      p_cf_payment_id: cfPaymentId,
      p_amount: validatedAmount,
      p_currency: "INR",
      p_cf_webhook_signature: signature,
      p_gateway_response: payload,
    }
  );

  if (confirmError) {
    console.error("[Database RPC] confirm_cashfree_payment_verified RPC execution failed.", {
      operation: "confirm_payment",
      category: "rpc_execution_error",
      message: confirmError.message,
    });
    return new Response(
      JSON.stringify({ error: "Failed to confirm payment in database. Please retry." }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }

  if (!confirmResult?.success) {
    if (confirmResult?.is_already_refund_pending || confirmResult?.payment_status === "refund_pending") {
      console.warn("[Cashfree Webhook] Late payment received for cancelled/rejected order; marked refund_pending.", {
        operation: "confirm_payment",
        category: "late_payment_refund_pending",
      });

      // Record successful payment attempt before acknowledging refund_pending to gateway
      try {
        await recordAttempt();
      } catch (err: unknown) {
        return new Response(
          JSON.stringify({ error: "Payment flagged for refund, but failed to record attempt record. Please retry." }),
          { status: 500, headers: { "Content-Type": "application/json" } }
        );
      }

      return new Response(
        JSON.stringify({
          success: true,
          action: "refund_pending",
          message: confirmResult.error || "Order was previously cancelled. Payment flagged for refund.",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    console.error("[Database RPC] confirm_cashfree_payment_verified rejected confirmation.", {
      operation: "confirm_payment",
      category: "confirmation_rejected",
      rejectionReason: confirmResult?.error || "Unknown rejection",
    });
    return new Response(
      JSON.stringify({ error: confirmResult?.error || "Payment confirmation could not be completed." }),
      { status: 409, headers: { "Content-Type": "application/json" } }
    );
  }

  // Payment was confirmed or already confirmed idempotently.
  // Now record the attempt in cashfree_payment_attempts.
  try {
    await recordAttempt();
  } catch (err: unknown) {
    // Return retryable 500 error so Cashfree will retry if attempt insertion fails
    return new Response(
      JSON.stringify({ error: "Payment confirmed, but failed to record attempt record. Please retry." }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }

  const isAlreadyConfirmed = Boolean(confirmResult?.is_already_confirmed);

  return new Response(
    JSON.stringify({
      success: true,
      order_id: resolvedOrderId,
      order_number: confirmResult?.order_number,
      cf_payment_id: cfPaymentId,
      status: confirmResult?.status || "placed",
      is_already_confirmed: isAlreadyConfirmed,
    }),
    { status: 200, headers: { "Content-Type": "application/json" } }
  );
});
