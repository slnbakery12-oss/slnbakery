/**
 * Automated tests for checkout OTP cooldown and duplicate-request logic.
 *
 * Scenarios tested:
 * 1. Initial OTP request.
 * 2. Return to checkout and change COD to Cashfree.
 * 3. Resubmit with the same email within 60 seconds (no duplicate OTP call, reuse existing session).
 * 4. Change email address (requires new OTP call).
 * 5. Resubmit after cooldown expires (requests fresh OTP).
 * 6. Resend OTP (blocked during active cooldown, allowed once cooldown reaches 0).
 * 7. Double-click Place Order (synchronously prevented by guard).
 * 8. Supabase 429 graceful handling when an OTP was already dispatched.
 */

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

// Model of the state and refs used in App.tsx
class CheckoutOtpController {
  // State
  checkoutStep: 'details' | 'otp' = 'details';
  otpDigits: string[] = ['', '', '', '', '', '', '', ''];
  isSendingOtp = false;
  otpResendSeconds = 0;
  checkoutError = '';
  otpError = '';
  notification = '';

  // Checkout Draft State
  checkoutDraft = {
    name: 'Test Customer',
    email: 'customer@example.com',
    phone: '9876543210',
    address: '123 Main St 505528',
    paymentMethod: 'Cash on delivery',
    date: '2026-12-01',
    timeSlot: '10 AM - 1 PM',
  };

  // Refs
  lastOtpEmail = '';
  lastOtpSentAt = 0;
  isSendingOtpRef = false;

  // Mock call counter
  sendOtpCalls: Array<{ email: string; timestamp: number }> = [];

  // Mock for sendEmailOtp
  mockSendEmailOtpResult: { success: boolean; error?: Error } = { success: true };

  async sendEmailOtpMock(email: string): Promise<{ success: boolean; error?: Error }> {
    this.sendOtpCalls.push({ email, timestamp: Date.now() });
    return this.mockSendEmailOtpResult;
  }

  // Emulate placeOrder logic in App.tsx
  async placeOrder(formData: { email: string; paymentMethod: string; name?: string }): Promise<void> {
    if (this.isSendingOtp || this.isSendingOtpRef) {
      return; // Double submission guard
    }

    this.checkoutError = '';
    const customerEmail = formData.email.trim();
    const paymentSelection = formData.paymentMethod.trim();

    // Update draft
    this.checkoutDraft.email = customerEmail;
    this.checkoutDraft.paymentMethod = paymentSelection;

    const normalizedEmail = customerEmail.toLowerCase();
    const elapsedSinceLastOtp = Date.now() - this.lastOtpSentAt;
    const cooldownRemaining = Math.max(
      this.otpResendSeconds,
      this.lastOtpSentAt > 0 ? Math.ceil((60000 - elapsedSinceLastOtp) / 1000) : 0
    );

    // If an OTP was recently sent to this same email and cooldown is still active,
    // reuse the existing OTP session instead of triggering a 429 rate limit error
    if (this.lastOtpEmail === normalizedEmail && cooldownRemaining > 0) {
      this.otpResendSeconds = cooldownRemaining;
      this.checkoutStep = 'otp';
      this.otpDigits = ['', '', '', '', '', '', '', ''];
      this.otpError = '';
      this.notification = `A verification code was already sent to ${normalizedEmail}. Please enter the 8-digit code.`;
      return;
    }

    this.isSendingOtpRef = true;
    this.isSendingOtp = true;
    try {
      const res = await this.sendEmailOtpMock(normalizedEmail);

      if (!res.success || res.error) {
        const errorMsg = res.error?.message || '';
        const isRateLimit =
          errorMsg.toLowerCase().includes('rate limit') ||
          errorMsg.toLowerCase().includes('too many verification requests') ||
          errorMsg.toLowerCase().includes('security purposes');

        const now = Date.now();
        const elapsedSinceDispatch = now - this.lastOtpSentAt;
        const isWithinValidCooldown =
          this.lastOtpSentAt > 0 && elapsedSinceDispatch >= 0 && elapsedSinceDispatch < 60000;

        if (isRateLimit && this.lastOtpEmail === normalizedEmail && isWithinValidCooldown) {
          const fallbackRemaining = Math.max(1, Math.ceil((60000 - elapsedSinceDispatch) / 1000));
          this.otpResendSeconds = fallbackRemaining;
          this.checkoutStep = 'otp';
          this.otpDigits = ['', '', '', '', '', '', '', ''];
          this.otpError = '';
          this.notification = `A verification code was already sent to ${normalizedEmail}. Please enter the 8-digit code.`;
          return;
        }

        this.checkoutError = res.error?.message || 'Unable to send verification code.';
        return;
      }

      this.lastOtpEmail = normalizedEmail;
      this.lastOtpSentAt = Date.now();
      this.checkoutStep = 'otp';
      this.otpDigits = ['', '', '', '', '', '', '', ''];
      this.otpError = '';
      this.otpResendSeconds = 60;
      this.notification = `An 8-digit verification code has been sent to ${normalizedEmail}.`;
    } catch (err) {
      this.checkoutError = err instanceof Error ? err.message : 'Unable to send verification code.';
    } finally {
      this.isSendingOtp = false;
      this.isSendingOtpRef = false;
    }
  }

  // Emulate back button
  handleBackToCheckoutDetails(): void {
    this.checkoutStep = 'details';
    this.otpDigits = ['', '', '', '', '', '', '', ''];
    this.otpError = '';
  }

  // Emulate 8-digit token validation logic from handleVerifyOtpAndContinue
  validateOtpToken(): { valid: boolean; error?: string; token: string } {
    const token = this.otpDigits.join('').trim();
    if (token.length !== 8 || !/^\d{8}$/.test(token)) {
      return { valid: false, error: 'Please enter the complete 8-digit verification code.', token };
    }
    return { valid: true, token };
  }

  // Emulate resend OTP
  async handleResendOtp(): Promise<void> {
    if (this.otpResendSeconds > 0 || this.isSendingOtp || this.isSendingOtpRef) return;
    const targetEmail = (this.checkoutDraft.email || '').trim().toLowerCase();
    if (!targetEmail) {
      this.otpError = 'No email address found.';
      return;
    }

    this.isSendingOtpRef = true;
    this.isSendingOtp = true;
    this.otpError = '';
    try {
      const res = await this.sendEmailOtpMock(targetEmail);
      if (!res.success || res.error) {
        this.otpError = res.error?.message || 'Unable to resend verification code.';
        return;
      }
      this.lastOtpEmail = targetEmail;
      this.lastOtpSentAt = Date.now();
      this.otpResendSeconds = 60;
      this.notification = `A fresh verification code was sent to ${targetEmail}.`;
    } finally {
      this.isSendingOtp = false;
      this.isSendingOtpRef = false;
    }
  }
}

console.log("=== Checkout OTP Cooldown & Deduplication Test Suite ===\n");

// 1. Initial OTP request
{
  const ctrl = new CheckoutOtpController();
  await ctrl.placeOrder({ email: "alice@example.com", paymentMethod: "Cash on delivery" });

  assertTest(
    "1. Initial OTP request sends OTP and sets 60s cooldown",
    ctrl.sendOtpCalls.length === 1 &&
    ctrl.sendOtpCalls[0].email === "alice@example.com" &&
    ctrl.checkoutStep === "otp" &&
    ctrl.otpResendSeconds === 60 &&
    ctrl.lastOtpEmail === "alice@example.com"
  );
}

// 2 & 3. Return to checkout, change COD to Cashfree, and resubmit within 60s
{
  const ctrl = new CheckoutOtpController();
  await ctrl.placeOrder({ email: "alice@example.com", paymentMethod: "Cash on delivery" });

  // Customer navigates back to checkout details
  ctrl.handleBackToCheckoutDetails();

  // Changes payment method from COD to Cashfree and clicks Place order again within cooldown
  await ctrl.placeOrder({ email: "alice@example.com", paymentMethod: "Online Payment (Cashfree)" });

  assertTest(
    "2 & 3. Changing COD to Cashfree and resubmitting within 60s reuses OTP without sending duplicate request",
    ctrl.sendOtpCalls.length === 1 &&
    ctrl.checkoutDraft.paymentMethod === "Online Payment (Cashfree)" &&
    ctrl.checkoutStep === "otp" &&
    ctrl.otpResendSeconds > 0
  );
}

// 4. Change email address: must trigger a new OTP request
{
  const ctrl = new CheckoutOtpController();
  await ctrl.placeOrder({ email: "alice@example.com", paymentMethod: "Cash on delivery" });

  ctrl.handleBackToCheckoutDetails();
  // Customer corrects email address
  await ctrl.placeOrder({ email: "bob@example.com", paymentMethod: "Cash on delivery" });

  assertTest(
    "4. Changing email address dispatches a new OTP request",
    ctrl.sendOtpCalls.length === 2 &&
    ctrl.sendOtpCalls[1].email === "bob@example.com" &&
    ctrl.lastOtpEmail === "bob@example.com" &&
    ctrl.checkoutStep === "otp"
  );
}

// 5. Resubmit after cooldown expires: sends a fresh OTP
{
  const ctrl = new CheckoutOtpController();
  await ctrl.placeOrder({ email: "alice@example.com", paymentMethod: "Cash on delivery" });

  ctrl.handleBackToCheckoutDetails();
  // Simulate 61 seconds passing
  ctrl.otpResendSeconds = 0;
  ctrl.lastOtpSentAt = Date.now() - 61000;

  await ctrl.placeOrder({ email: "alice@example.com", paymentMethod: "Online Payment (Cashfree)" });

  assertTest(
    "5. Resubmitting after cooldown expires requests a fresh OTP",
    ctrl.sendOtpCalls.length === 2 &&
    ctrl.checkoutStep === "otp" &&
    ctrl.otpResendSeconds === 60
  );
}

// 6. Resend OTP: blocked while cooldown is active, allowed when expired
{
  const ctrl = new CheckoutOtpController();
  await ctrl.placeOrder({ email: "alice@example.com", paymentMethod: "Cash on delivery" });

  // Calling resend while cooldown > 0 should do nothing
  await ctrl.handleResendOtp();
  const blockedCount = ctrl.sendOtpCalls.length;

  // Expire cooldown
  ctrl.otpResendSeconds = 0;
  await ctrl.handleResendOtp();
  const allowedCount = ctrl.sendOtpCalls.length;

  assertTest(
    "6. Resend OTP is blocked while cooldown is active and allowed when expired",
    blockedCount === 1 && allowedCount === 2 && ctrl.otpResendSeconds === 60
  );
}

// 7. Double-click Place Order: synchronous ref blocks the second call
{
  const ctrl = new CheckoutOtpController();

  // Trigger two placeOrder calls concurrently
  const p1 = ctrl.placeOrder({ email: "alice@example.com", paymentMethod: "Cash on delivery" });
  const p2 = ctrl.placeOrder({ email: "alice@example.com", paymentMethod: "Cash on delivery" });
  await Promise.all([p1, p2]);

  assertTest(
    "7. Double-click Place Order synchronously prevents duplicate OTP requests",
    ctrl.sendOtpCalls.length === 1
  );
}

// 8. Same email + recent successful OTP + 429: reuse existing OTP
{
  const ctrl = new CheckoutOtpController();
  await ctrl.placeOrder({ email: "alice@example.com", paymentMethod: "Cash on delivery" });

  ctrl.handleBackToCheckoutDetails();
  // Clear the resend state seconds, but keep lastOtpSentAt within the 60s cooldown (e.g. 10s elapsed)
  ctrl.otpResendSeconds = 0;
  ctrl.lastOtpSentAt = Date.now() - 10000;
  ctrl.lastOtpEmail = "alice@example.com";
  ctrl.mockSendEmailOtpResult = {
    success: false,
    error: new Error("Too many verification requests. Please wait a few moments before trying again."),
  };

  await ctrl.placeOrder({ email: "alice@example.com", paymentMethod: "Cash on delivery" });

  assertTest(
    "8. Same email + recent successful OTP + 429: reuse existing OTP",
    ctrl.checkoutStep === "otp" &&
    ctrl.checkoutError === "" &&
    ctrl.otpResendSeconds > 0
  );
}

// 9. Same email + expired OTP timestamp + 429: show error, do not reuse OTP
{
  const ctrl = new CheckoutOtpController();
  await ctrl.placeOrder({ email: "alice@example.com", paymentMethod: "Cash on delivery" });

  ctrl.handleBackToCheckoutDetails();
  // Simulate expired timestamp (e.g. 65s ago)
  ctrl.otpResendSeconds = 0;
  ctrl.lastOtpSentAt = Date.now() - 65000;
  ctrl.lastOtpEmail = "alice@example.com";
  ctrl.mockSendEmailOtpResult = {
    success: false,
    error: new Error("Too many verification requests. Please wait a few moments before trying again."),
  };

  await ctrl.placeOrder({ email: "alice@example.com", paymentMethod: "Cash on delivery" });

  assertTest(
    "9. Same email + expired OTP timestamp + 429: show error, do not reuse OTP",
    ctrl.checkoutStep === "details" &&
    ctrl.checkoutError.includes("Too many verification requests")
  );
}

// 10. Same email + no recorded successful OTP + 429: show error
{
  const ctrl = new CheckoutOtpController();
  // Customer never had a successful OTP dispatch (lastOtpSentAt = 0, lastOtpEmail = '')
  ctrl.lastOtpSentAt = 0;
  ctrl.lastOtpEmail = "";
  ctrl.mockSendEmailOtpResult = {
    success: false,
    error: new Error("Too many verification requests. Please wait a few moments before trying again."),
  };

  await ctrl.placeOrder({ email: "alice@example.com", paymentMethod: "Cash on delivery" });

  assertTest(
    "10. Same email + no recorded successful OTP + 429: show error",
    ctrl.checkoutStep === "details" &&
    ctrl.checkoutError.includes("Too many verification requests")
  );
}

// 11. 8-digit OTP validation: valid 8-digit code (e.g. '12345678')
{
  const ctrl = new CheckoutOtpController();
  ctrl.otpDigits = ['1', '2', '3', '4', '5', '6', '7', '8'];
  const res = ctrl.validateOtpToken();
  assertTest(
    "11. 8-digit OTP: valid 8-digit code accepted",
    res.valid === true && res.token === "12345678"
  );
}

// 12. 8-digit OTP validation: leading zeros preserved (e.g. '00472189', '00000000', '09812345')
{
  const ctrl = new CheckoutOtpController();
  ctrl.otpDigits = ['0', '0', '4', '7', '2', '1', '8', '9'];
  const res1 = ctrl.validateOtpToken();

  ctrl.otpDigits = ['0', '0', '0', '0', '0', '0', '0', '0'];
  const res2 = ctrl.validateOtpToken();

  ctrl.otpDigits = ['0', '9', '8', '1', '2', '3', '4', '5'];
  const res3 = ctrl.validateOtpToken();

  assertTest(
    "12. 8-digit OTP: leading zeros preserved (00472189, 00000000, 09812345)",
    res1.valid === true && res1.token === "00472189" &&
    res2.valid === true && res2.token === "00000000" &&
    res3.valid === true && res3.token === "09812345"
  );
}

// 13. 8-digit OTP validation: invalid lengths rejected (4-, 5-, 6-, 7-, and 9-digit)
{
  const ctrl = new CheckoutOtpController();
  // 4 digits rejected
  ctrl.otpDigits = ['1', '2', '3', '4'];
  const res4 = ctrl.validateOtpToken();

  // 5 digits rejected
  ctrl.otpDigits = ['1', '2', '3', '4', '5'];
  const res5 = ctrl.validateOtpToken();

  // 6 digits rejected
  ctrl.otpDigits = ['1', '2', '3', '4', '5', '6'];
  const res6 = ctrl.validateOtpToken();

  // 7 digits rejected
  ctrl.otpDigits = ['1', '2', '3', '4', '5', '6', '7'];
  const res7 = ctrl.validateOtpToken();

  // Incomplete 8 slots (trailing empty)
  ctrl.otpDigits = ['1', '2', '3', '4', '5', '6', '7', ''];
  const resIncomplete = ctrl.validateOtpToken();

  // 9 digits rejected
  ctrl.otpDigits = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
  const res9 = ctrl.validateOtpToken();

  assertTest(
    "13. 8-digit OTP: invalid lengths rejected (4-, 5-, 6-, 7-, and 9-digit)",
    res4.valid === false && Boolean(res4.error?.includes("8-digit")) &&
    res5.valid === false && Boolean(res5.error?.includes("8-digit")) &&
    res6.valid === false && Boolean(res6.error?.includes("8-digit")) &&
    res7.valid === false && Boolean(res7.error?.includes("8-digit")) &&
    resIncomplete.valid === false &&
    res9.valid === false
  );
}

// 14. 8-digit OTP validation: non-numeric inputs rejected
{
  const ctrl = new CheckoutOtpController();
  ctrl.otpDigits = ['1', '2', 'a', '4', '5', '6', '7', '8'];
  const res = ctrl.validateOtpToken();
  assertTest(
    "14. 8-digit OTP: non-numeric inputs rejected",
    res.valid === false && Boolean(res.error?.includes("8-digit"))
  );
}

console.log(`\nResults: ${passed}/${total} passed (${Math.round((passed / total) * 100)}%)`);
if (passed !== total) {
  Deno.exit(1);
}
