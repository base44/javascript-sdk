import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import nock from "nock";
import { Base44Error, createClient } from "../../src/index.ts";
import type {
  MountableCheckout,
  PayPalEmbeddedCheckout,
  StripeEmbeddedCheckout,
  WixEmbeddedCheckout,
} from "../../src/modules/payments.types.ts";

describe("Payments module", () => {
  const appId = "test-app-id";
  const serverUrl = "https://base44.app";
  const base = `/api/apps/${appId}/payments`;
  let base44: ReturnType<typeof createClient>;
  let scope: nock.Scope;

  beforeEach(() => {
    base44 = createClient({
      serverUrl,
      appId,
      token: "user-token",
      serviceToken: "service-token",
    });
    scope = nock(serverUrl);
  });

  afterEach(() => {
    nock.cleanAll();
  });

  test("createCheckout sends the shipping fee, tax, and discount as given", async () => {
    const params = {
      items: [{ name: "T-shirt", amount: 2500, quantity: 1, shippable: true }],
      success_path: "/thank-you",
      presentation: "embedded" as const,
      shipping: { amount: 500 },
      tax: 120,
      discount: 200,
    };
    const response = {
      checkout_id: "order_1",
      currency: "usd",
      amount_total: 2920,
      redirect_url: null,
      embedded: null,
    };
    scope.post(`${base}/checkout-sessions`, params).reply(200, response);

    const checkout = await base44.asServiceRole.payments.createCheckout(params);

    expect(checkout).toEqual(response);
    expect(scope.isDone()).toBe(true);
  });

  test("createCheckout posts the snake_case body with the service token", async () => {
    const params = {
      items: [{ name: "T-shirt", amount: 2500, quantity: 2 }],
      currency: "usd",
      success_path: "/thank-you",
      presentation: "redirect" as const,
    };
    const response = {
      checkout_id: "cs_123",
      currency: "usd",
      amount_total: 5000,
      redirect_url: "https://checkout.stripe.com/c/cs_123",
      embedded: null,
    };
    scope
      .post(`${base}/checkout-sessions`, params)
      .matchHeader("authorization", "Bearer service-token")
      .reply(200, response);

    const checkout = await base44.asServiceRole.payments.createCheckout(params);

    expect(checkout).toEqual(response);
    expect(scope.isDone()).toBe(true);
  });

  test("completeCheckout posts to the encoded checkout id with the user token", async () => {
    scope
      .post(`${base}/checkout-sessions/ORDER%2F1/complete`)
      .matchHeader("authorization", "Bearer user-token")
      .reply(200, { checkout_id: "ORDER/1", status: "paid" });

    const result = await base44.payments.completeCheckout("ORDER/1");

    expect(result).toEqual({ checkout_id: "ORDER/1", status: "paid" });
    expect(scope.isDone()).toBe(true);
  });

  test("listPurchases sends filters as query parameters and omits unset ones", async () => {
    const page = {
      items: [{ checkout_id: "cs_1", status: "paid", items: [] }],
      next_cursor: "next",
    };
    scope
      .get(`${base}/purchases`)
      .query({ buyer_email: "buyer@example.com", limit: "10" })
      .reply(200, page);

    const result = await base44.asServiceRole.payments.listPurchases({
      buyer_email: "buyer@example.com",
      limit: 10,
      cursor: undefined,
    });

    expect(result).toEqual(page);
    expect(scope.isDone()).toBe(true);
  });

  test("listPurchases works without params", async () => {
    scope.get(`${base}/purchases`).reply(200, { items: [], next_cursor: null });

    const result = await base44.payments.listPurchases();

    expect(result.next_cursor).toBeNull();
    expect(scope.isDone()).toBe(true);
  });

  test("refund posts the payment, amount and idempotency key", async () => {
    const params = { payment_id: "pi_1", amount: 500, idempotency_key: "r-1" };
    scope.post(`${base}/refunds`, params).reply(200, {
      refund_id: "re_1",
      payment_id: "pi_1",
      amount: 500,
      currency: "usd",
      status: "succeeded",
    });

    const refund = await base44.asServiceRole.payments.refund(params);

    expect(refund.refund_id).toBe("re_1");
    expect(scope.isDone()).toBe(true);
  });

  test("cancelSubscription sends at_period_end, and an empty body by default", async () => {
    const state = {
      subscription_id: "sub_1",
      status: "active",
      cancel_at_period_end: true,
    };
    scope
      .post(`${base}/subscriptions/sub_1/cancel`, { at_period_end: true })
      .reply(200, state)
      .post(`${base}/subscriptions/sub_1/cancel`, {})
      .reply(200, { ...state, status: "canceled", cancel_at_period_end: false });

    await expect(
      base44.asServiceRole.payments.cancelSubscription("sub_1", {
        at_period_end: true,
      })
    ).resolves.toEqual(state);
    await expect(
      base44.asServiceRole.payments.cancelSubscription("sub_1")
    ).resolves.toMatchObject({ status: "canceled" });
    expect(scope.isDone()).toBe(true);
  });

  test("pauseSubscription and resumeSubscription post to their routes", async () => {
    scope
      .post(`${base}/subscriptions/sub_1/pause`)
      .reply(200, { subscription_id: "sub_1", status: "paused", cancel_at_period_end: false })
      .post(`${base}/subscriptions/sub_1/resume`)
      .reply(200, { subscription_id: "sub_1", status: "active", cancel_at_period_end: false });

    await expect(
      base44.asServiceRole.payments.pauseSubscription("sub_1")
    ).resolves.toMatchObject({ status: "paused" });
    await expect(
      base44.asServiceRole.payments.resumeSubscription("sub_1")
    ).resolves.toMatchObject({ status: "active" });
    expect(scope.isDone()).toBe(true);
  });

  test("errors reject with the envelope's code and message", async () => {
    scope.post(`${base}/refunds`).reply(502, {
      error: { code: "refund_failed", message: "Outcome unknown", details: {} },
    });

    const error = await base44.asServiceRole.payments
      .refund({ payment_id: "pi_1", amount: 500, idempotency_key: "r-1" })
      .catch((e) => e);

    expect(error).toBeInstanceOf(Base44Error);
    expect(error.status).toBe(502);
    expect(error.code).toBe("refund_failed");
    expect(error.message).toBe("Outcome unknown");
  });

  test("id methods reject an empty id without a request", async () => {
    await expect(base44.payments.completeCheckout("")).rejects.toThrow(
      "Checkout ID is required"
    );
    await expect(
      base44.asServiceRole.payments.pauseSubscription("")
    ).rejects.toThrow("Subscription ID is required");
  });

  test("the user module has no service-only methods", () => {
    expect("createCheckout" in base44.payments).toBe(false);
    expect("refund" in base44.payments).toBe(false);
    expect("mountCheckout" in base44.asServiceRole.payments).toBe(false);
  });
});

// A minimal DOM, since the unit tests run in node without jsdom.
class FakeElement {
  attributes: Record<string, string> = {};
  children: FakeElement[] = [];
  listeners: Record<string, Array<() => void>> = {};
  parent: FakeElement | null = null;
  constructor(public tagName: string) {}
  setAttribute(name: string, value: string) {
    this.attributes[name] = value;
  }
  appendChild(child: FakeElement) {
    child.parent = this;
    this.children.push(child);
    return child;
  }
  addEventListener(type: string, listener: () => void) {
    (this.listeners[type] ??= []).push(listener);
  }
  removeEventListener(type: string, listener: () => void) {
    this.listeners[type] = (this.listeners[type] ?? []).filter((l) => l !== listener);
  }
  remove() {
    if (this.parent) {
      this.parent.children = this.parent.children.filter((c) => c !== this);
      this.parent = null;
    }
  }
  click() {
    (this.listeners.click ?? []).forEach((l) => l());
  }
}

describe("mountCheckout", () => {
  // Fresh module state per test, since script loads and Stripe mounts are page-wide.
  let mountCheckout: typeof import("../../src/modules/payments-checkout.ts").mountCheckout;
  let container: FakeElement;
  let loadScript: ReturnType<typeof vi.fn>;
  let completeCheckout: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    vi.resetModules();
    ({ mountCheckout } = await import("../../src/modules/payments-checkout.ts"));
    container = new FakeElement("div");
    vi.stubGlobal("document", {
      createElement: (tag: string) => new FakeElement(tag),
    });
    vi.stubGlobal("window", {});
    loadScript = vi.fn().mockResolvedValue(undefined);
    getConfig = vi.fn().mockResolvedValue(config);
    completeCheckout = vi.fn();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const paypalEmbedded = (
    overrides: Partial<PayPalEmbeddedCheckout> = {}
  ): PayPalEmbeddedCheckout => ({
    provider: "paypal",
    client_id: "client-1",
    merchant_id: "MERCHANT1",
    partner_attribution_id: null,
    intent: "capture",
    ...overrides,
  });

  function installPayPal() {
    const session = {
      start: vi.fn().mockResolvedValue(undefined),
      destroy: vi.fn(),
    };
    let callbacks: any;
    const sdk = {
      findEligibleMethods: vi.fn().mockResolvedValue({ isEligible: () => true }),
      createPayPalOneTimePaymentSession: vi.fn((cb) => ((callbacks = cb), session)),
      createPayPalSubscriptionPaymentSession: vi.fn((cb) => ((callbacks = cb), session)),
    };
    const paypal = { createInstance: vi.fn().mockResolvedValue(sdk) };
    loadScript.mockImplementation(async () => {
      (window as any).paypal = paypal;
    });
    return { paypal, sdk, session, callbacks: () => callbacks };
  }

  const config = {
    paypal: { script_url: "https://www.sandbox.paypal.com/web-sdk/v6/core" },
    stripe: { script_url: "https://js.stripe.com/v3/" },
    wix: { script_url: "https://tpa.wixapps.net/payment-elements/payment-elements.js" },
  };
  let getConfig: ReturnType<typeof vi.fn>;
  const deps = () => ({ completeCheckout, getConfig, loadScript });

  const stripeCheckout = (): MountableCheckout => ({
    checkout_id: "cs_1",
    currency: "usd",
    embedded: {
      provider: "stripe",
      publishable_key: "pk_test_1",
      client_secret: "cs_secret",
    } satisfies StripeEmbeddedCheckout,
  });

  test("renders a PayPal button that starts the server-created order", async () => {
    const { paypal, sdk, session } = installPayPal();
    const checkout = { checkout_id: "ORDER1", currency: "usd", embedded: paypalEmbedded() };

    const mount = await mountCheckout(container as any, checkout, {}, deps());

    expect(loadScript).toHaveBeenCalledWith(
      "https://www.sandbox.paypal.com/web-sdk/v6/core"
    );
    expect(paypal.createInstance).toHaveBeenCalledWith({
      clientId: "client-1",
      merchantId: "MERCHANT1",
      components: ["paypal-payments"],
      pageType: "checkout",
    });
    expect(sdk.findEligibleMethods).toHaveBeenCalledWith({ currencyCode: "USD" });

    const button = container.children[0];
    expect(button.tagName).toBe("paypal-button");
    expect(button.attributes.type).toBe("pay");

    button.click();
    expect(session.start).toHaveBeenCalledWith(
      { presentationMode: "auto" },
      expect.any(Promise)
    );
    await expect(session.start.mock.calls[0][1]).resolves.toEqual({ orderId: "ORDER1" });

    mount.destroy();
    expect(container.children).toHaveLength(0);
    expect(session.destroy).toHaveBeenCalledTimes(1);
  });

  describe("PayPal checkout created on click", () => {
    const onClickConfig = {
      ...config,
      paypal: {
        ...config.paypal,
        button: { client_id: "client-1", merchant_id: "MERCHANT1", partner_attribution_id: null },
      },
    };
    const spec = (createCheckout: () => Promise<MountableCheckout>) => ({
      provider: "paypal" as const,
      currency: "usd",
      intent: "capture" as const,
      createCheckout,
    });

    test("shows the button before any order exists and creates it on the click", async () => {
      const { paypal, session, callbacks } = installPayPal();
      getConfig.mockResolvedValue(onClickConfig);
      const createCheckout = vi.fn().mockResolvedValue({
        checkout_id: "ORDER1", currency: "usd", embedded: paypalEmbedded(),
      });
      completeCheckout.mockResolvedValue({ checkout_id: "ORDER1", status: "paid" });
      const onComplete = vi.fn();

      await mountCheckout(container as any, spec(createCheckout), { onComplete }, deps());

      expect(paypal.createInstance).toHaveBeenCalledWith(
        expect.objectContaining({ clientId: "client-1", merchantId: "MERCHANT1" })
      );
      expect(createCheckout).not.toHaveBeenCalled();

      container.children[0].click();
      await expect(session.start.mock.calls[0][1]).resolves.toEqual({ orderId: "ORDER1" });
      expect(createCheckout).toHaveBeenCalledTimes(1);

      await callbacks().onApprove({});
      expect(completeCheckout).toHaveBeenCalledWith("ORDER1");
      expect(onComplete).toHaveBeenCalledWith({ checkout_id: "ORDER1", status: "paid" });
    });

    test("refuses a created checkout that isn't the one the button was drawn for", async () => {
      const { session } = installPayPal();
      getConfig.mockResolvedValue(onClickConfig);
      const onError = vi.fn();
      const createCheckout = vi.fn().mockResolvedValue({
        checkout_id: "SUB1", currency: "usd", embedded: paypalEmbedded({ intent: "subscription" }),
      });
      session.start.mockImplementation((_options: unknown, id: Promise<unknown>) => id);

      await mountCheckout(container as any, spec(createCheckout), { onError }, deps());
      container.children[0].click();

      await vi.waitFor(() => expect(onError).toHaveBeenCalled());
      expect(onError.mock.calls[0][0].message).toContain("doesn't match the PayPal button");
    });

    test("rejects until the app's PayPal can take payments", async () => {
      installPayPal();

      await expect(
        mountCheckout(container as any, spec(vi.fn()), {}, deps())
      ).rejects.toThrow("PayPal isn't ready");
    });

    test("after a payment, re-enabling the button can't create a second order", async () => {
      const { session, callbacks } = installPayPal();
      getConfig.mockResolvedValue(onClickConfig);
      const createCheckout = vi.fn().mockResolvedValue({
        checkout_id: "ORDER1", currency: "usd", embedded: paypalEmbedded(),
      });
      completeCheckout.mockResolvedValue({ checkout_id: "ORDER1", status: "paid" });

      const mount = await mountCheckout(container as any, spec(createCheckout), {}, deps());
      container.children[0].click();
      await session.start.mock.calls[0][1];
      await callbacks().onApprove({});

      mount.setDisabled(false);
      container.children[0].click();

      expect(createCheckout).toHaveBeenCalledTimes(1);
      expect(session.start).toHaveBeenCalledTimes(1);
    });

    test("a disabled button ignores clicks", async () => {
      const { session } = installPayPal();
      getConfig.mockResolvedValue(onClickConfig);
      const createCheckout = vi.fn();

      const mount = await mountCheckout(container as any, spec(createCheckout), {}, deps());
      mount.setDisabled(true);
      container.children[0].click();

      expect(session.start).not.toHaveBeenCalled();
      expect(createCheckout).not.toHaveBeenCalled();
    });
  });

  test("uses the subscriptions component and passes the partner attribution id", async () => {
    const { paypal, sdk, session } = installPayPal();
    const checkout = {
      checkout_id: "I-SUB1",
      currency: "usd",
      embedded: paypalEmbedded({
        intent: "subscription",
        partner_attribution_id: "BN-CODE",
      }),
    };

    await mountCheckout(container as any, checkout, {}, deps());

    expect(loadScript).toHaveBeenCalledWith("https://www.sandbox.paypal.com/web-sdk/v6/core");
    expect(paypal.createInstance).toHaveBeenCalledWith(
      expect.objectContaining({
        partnerAttributionId: "BN-CODE",
        components: ["paypal-subscriptions"],
      })
    );
    expect(sdk.findEligibleMethods).toHaveBeenCalledWith({
      currencyCode: "USD",
      paymentFlow: "RECURRING_PAYMENT",
    });
    expect(sdk.createPayPalSubscriptionPaymentSession).toHaveBeenCalled();

    container.children[0].click();
    await expect(session.start.mock.calls[0][1]).resolves.toEqual({
      subscriptionId: "I-SUB1",
    });
  });

  test("completes the checkout on approve and reports declines to onError", async () => {
    const { callbacks } = installPayPal();
    const onComplete = vi.fn();
    const onError = vi.fn();
    const checkout = { checkout_id: "ORDER1", currency: "usd", embedded: paypalEmbedded() };
    await mountCheckout(container as any, checkout, { onComplete, onError }, deps());

    completeCheckout.mockResolvedValueOnce({ checkout_id: "ORDER1", status: "paid" });
    await callbacks().onApprove({ orderId: "ORDER1" });
    expect(completeCheckout).toHaveBeenCalledWith("ORDER1");
    expect(onComplete).toHaveBeenCalledWith({ checkout_id: "ORDER1", status: "paid" });

    const declined = Object.assign(new Error("declined"), { code: "payment_declined" });
    completeCheckout.mockRejectedValueOnce(declined);
    await expect(callbacks().onApprove({ orderId: "ORDER1" })).resolves.toBeUndefined();
    expect(onError).toHaveBeenCalledWith(declined);
    // The button stays so the buyer can try again.
    expect(container.children).toHaveLength(1);
  });

  test("rejects when PayPal isn't eligible", async () => {
    const { sdk } = installPayPal();
    sdk.findEligibleMethods.mockResolvedValue({ isEligible: () => false });
    const checkout = { checkout_id: "ORDER1", currency: "usd", embedded: paypalEmbedded() };

    await expect(mountCheckout(container as any, checkout, {}, deps())).rejects.toThrow(
      "PayPal isn't available"
    );
    expect(container.children).toHaveLength(0);
  });

  test("rejects when another PayPal SDK version is on the page", async () => {
    (window as any).paypal = { Buttons: () => {} };
    const checkout = { checkout_id: "ORDER1", currency: "usd", embedded: paypalEmbedded() };

    await expect(mountCheckout(container as any, checkout, {}, deps())).rejects.toThrow(
      "Another PayPal JS SDK version"
    );
  });

  test("reports cancel and start failures, and ignores clicks while completing", async () => {
    const { session, callbacks } = installPayPal();
    const onCancel = vi.fn();
    const onError = vi.fn();
    const checkout = { checkout_id: "ORDER1", currency: "usd", embedded: paypalEmbedded() };
    await mountCheckout(container as any, checkout, { onCancel, onError }, deps());
    const button = container.children[0] as FakeElement & { disabled?: boolean };

    callbacks().onCancel({});
    expect(onCancel).toHaveBeenCalledTimes(1);

    const popupBlocked = new Error("popup blocked");
    session.start.mockRejectedValueOnce(popupBlocked);
    button.click();
    await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(popupBlocked));

    let finish!: (value: unknown) => void;
    completeCheckout.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    const approving = callbacks().onApprove({ orderId: "ORDER1" });
    expect(button.disabled).toBe(true);
    button.click();
    expect(session.start).toHaveBeenCalledTimes(1);
    finish({ checkout_id: "ORDER1", status: "paid" });
    await approving;
    // A paid order can't be approved again, so the button stays disabled.
    expect(button.disabled).toBe(true);
  });

  test("re-enables the button after a failed completion", async () => {
    const { callbacks } = installPayPal();
    const checkout = { checkout_id: "ORDER1", currency: "usd", embedded: paypalEmbedded() };
    await mountCheckout(container as any, checkout, { onError: vi.fn() }, deps());
    const button = container.children[0] as FakeElement & { disabled?: boolean };

    completeCheckout.mockRejectedValueOnce(new Error("declined"));
    await callbacks().onApprove({ orderId: "ORDER1" });

    expect(button.disabled).toBe(false);
  });

  test("an onComplete that throws isn't reported as a failed payment", async () => {
    const { callbacks } = installPayPal();
    const onError = vi.fn();
    const onComplete = vi.fn(() => {
      throw new Error("navigation failed");
    });
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const checkout = { checkout_id: "ORDER1", currency: "usd", embedded: paypalEmbedded() };
    await mountCheckout(container as any, checkout, { onComplete, onError }, deps());
    completeCheckout.mockResolvedValueOnce({ checkout_id: "ORDER1", status: "paid" });

    await expect(callbacks().onApprove({ orderId: "ORDER1" })).resolves.toBeUndefined();

    expect(onComplete).toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  test("still completes an approved payment after destroy, without calling back", async () => {
    const { callbacks } = installPayPal();
    const onComplete = vi.fn();
    const checkout = { checkout_id: "ORDER1", currency: "usd", embedded: paypalEmbedded() };
    const mount = await mountCheckout(container as any, checkout, { onComplete }, deps());
    completeCheckout.mockResolvedValueOnce({ checkout_id: "ORDER1", status: "paid" });

    mount.destroy();
    await callbacks().onApprove({ orderId: "ORDER1" });

    expect(completeCheckout).toHaveBeenCalledWith("ORDER1");
    expect(onComplete).not.toHaveBeenCalled();
  });

  test("falls back to createPayPalSubscriptionSession", async () => {
    const { sdk } = installPayPal();
    delete (sdk as any).createPayPalSubscriptionPaymentSession;
    (sdk as any).createPayPalSubscriptionSession = vi.fn(() => ({ start: vi.fn() }));
    const checkout = {
      checkout_id: "I-SUB1",
      currency: "usd",
      embedded: paypalEmbedded({ intent: "subscription" }),
    };

    await mountCheckout(container as any, checkout, {}, deps());

    expect((sdk as any).createPayPalSubscriptionSession).toHaveBeenCalled();
  });

  test("mounts Stripe Embedded Checkout with the client secret", async () => {
    const embeddedCheckout = { mount: vi.fn(), destroy: vi.fn() };
    const stripe = { initEmbeddedCheckout: vi.fn().mockResolvedValue(embeddedCheckout) };
    const Stripe = vi.fn(() => stripe);
    loadScript.mockImplementation(async () => {
      (window as any).Stripe = Stripe;
    });
    const mount = await mountCheckout(container as any, stripeCheckout(), {}, deps());

    expect(loadScript).toHaveBeenCalledWith("https://js.stripe.com/v3/");
    expect(Stripe).toHaveBeenCalledWith("pk_test_1");
    const options = stripe.initEmbeddedCheckout.mock.calls[0][0];
    await expect(options.fetchClientSecret()).resolves.toBe("cs_secret");
    expect(embeddedCheckout.mount).toHaveBeenCalledWith(container);

    mount.destroy();
    mount.destroy();
    expect(embeddedCheckout.destroy).toHaveBeenCalledTimes(1);
  });

  test("falls back to Stripe's renamed createEmbeddedCheckoutPage", async () => {
    const embeddedCheckout = { mount: vi.fn(), destroy: vi.fn() };
    const stripe = { createEmbeddedCheckoutPage: vi.fn().mockResolvedValue(embeddedCheckout) };
    (window as any).Stripe = vi.fn(() => stripe);

    await mountCheckout(container as any, stripeCheckout(), {}, deps());

    // Already on the page, so the script isn't loaded again.
    expect(loadScript).not.toHaveBeenCalled();
    expect(stripe.createEmbeddedCheckoutPage).toHaveBeenCalled();
  });

  test("destroys the previous Stripe checkout before mounting another", async () => {
    const first = { mount: vi.fn(), destroy: vi.fn() };
    const second = { mount: vi.fn(), destroy: vi.fn() };
    const stripe = {
      initEmbeddedCheckout: vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second),
    };
    const Stripe = vi.fn(() => stripe);
    (window as any).Stripe = Stripe;

    // Started together, as React strict mode does.
    const [a, b] = await Promise.all([
      mountCheckout(container as any, stripeCheckout(), {}, deps()),
      mountCheckout(container as any, stripeCheckout(), {}, deps()),
    ]);

    expect(first.destroy).toHaveBeenCalledTimes(1);
    // Stripe needs the previous instance gone before it creates the next one.
    expect(first.destroy.mock.invocationCallOrder[0]).toBeLessThan(
      stripe.initEmbeddedCheckout.mock.invocationCallOrder[1]
    );
    expect(second.mount).toHaveBeenCalledWith(container);
    expect(Stripe).toHaveBeenCalledTimes(1);
    a.destroy();
    expect(first.destroy).toHaveBeenCalledTimes(1);
    b.destroy();
    expect(second.destroy).toHaveBeenCalledTimes(1);
  });

  test("mounts the next Stripe checkout after one fails to create", async () => {
    const embeddedCheckout = { mount: vi.fn(), destroy: vi.fn() };
    const stripe = {
      initEmbeddedCheckout: vi
        .fn()
        .mockRejectedValueOnce(new Error("expired session"))
        .mockResolvedValueOnce(embeddedCheckout),
    };
    (window as any).Stripe = vi.fn(() => stripe);

    await expect(mountCheckout(container as any, stripeCheckout(), {}, deps())).rejects.toThrow(
      "expired session"
    );
    await mountCheckout(container as any, stripeCheckout(), {}, deps());

    expect(embeddedCheckout.mount).toHaveBeenCalledWith(container);
  });

  test("rejects a Stripe.js without Embedded Checkout", async () => {
    (window as any).Stripe = vi.fn(() => ({}));

    await expect(mountCheckout(container as any, stripeCheckout(), {}, deps())).rejects.toThrow(
      "doesn't support Embedded Checkout"
    );
  });

  test("destroys the Stripe checkout when mounting it fails", async () => {
    const embeddedCheckout = {
      mount: vi.fn(() => {
        throw new Error("bad element");
      }),
      destroy: vi.fn(),
    };
    (window as any).Stripe = vi.fn(() => ({
      initEmbeddedCheckout: vi.fn().mockResolvedValue(embeddedCheckout),
    }));

    await expect(mountCheckout(container as any, stripeCheckout(), {}, deps())).rejects.toThrow(
      "bad element"
    );
    expect(embeddedCheckout.destroy).toHaveBeenCalledTimes(1);
  });

  test("loads the live PayPal script when the config names it", async () => {
    installPayPal();
    getConfig.mockResolvedValue({
      ...config,
      paypal: { script_url: "https://www.paypal.com/web-sdk/v6/core" },
    });
    const checkout = { checkout_id: "ORDER1", currency: "usd", embedded: paypalEmbedded() };

    await mountCheckout(container as any, checkout, {}, deps());

    expect(loadScript).toHaveBeenCalledWith("https://www.paypal.com/web-sdk/v6/core");
  });

  test.each([
    ["another host", "https://evil.example.com/web-sdk/v6/core"],
    ["a lookalike host", "https://www.paypal.com.evil.example.com/sdk"],
    ["plain http", "http://www.paypal.com/web-sdk/v6/core"],
    ["a port", "https://www.paypal.com:8443/web-sdk/v6/core"],
    ["credentials", "https://user@www.paypal.com/web-sdk/v6/core"],
    ["a relative path", "/web-sdk/v6/core"],
    ["javascript:", "javascript:alert(1)//www.paypal.com"],
    ["data:", "data:text/javascript,1"],
    ["a trailing dot", "https://www.paypal.com./web-sdk/v6/core"],
    ["a number", 123],
    ["an object", {}],
  ])("rejects a PayPal script URL with %s and adds no script", async (_, url) => {
    installPayPal();
    getConfig.mockResolvedValue({ ...config, paypal: { script_url: url } });
    const checkout = { checkout_id: "ORDER1", currency: "usd", embedded: paypalEmbedded() };

    await expect(mountCheckout(container as any, checkout, {}, deps())).rejects.toThrow(
      "no valid PayPal script URL"
    );
    expect(loadScript).not.toHaveBeenCalled();
  });

  test("rejects a missing config without loading a script", async () => {
    installPayPal();
    getConfig.mockResolvedValue(null);
    const checkout = { checkout_id: "ORDER1", currency: "usd", embedded: paypalEmbedded() };

    await expect(mountCheckout(container as any, checkout, {}, deps())).rejects.toThrow(
      "no valid PayPal script URL"
    );
    expect(loadScript).not.toHaveBeenCalled();
  });

  test("loads the normalized URL it checked", async () => {
    installPayPal();
    getConfig.mockResolvedValue({
      ...config,
      paypal: { script_url: " HTTPS://WWW.PAYPAL.COM/web-sdk/v6/core " },
    });
    const checkout = { checkout_id: "ORDER1", currency: "usd", embedded: paypalEmbedded() };

    await mountCheckout(container as any, checkout, {}, deps());

    expect(loadScript).toHaveBeenCalledWith("https://www.paypal.com/web-sdk/v6/core");
  });

  test("keeps the mounted Stripe checkout when the next one has a bad config", async () => {
    const embeddedCheckout = { mount: vi.fn(), destroy: vi.fn() };
    (window as any).Stripe = vi.fn(() => ({
      initEmbeddedCheckout: vi.fn().mockResolvedValue(embeddedCheckout),
    }));
    await mountCheckout(container as any, stripeCheckout(), {}, deps());

    getConfig.mockResolvedValueOnce({ ...config, stripe: { script_url: "https://evil.example.com/v3/" } });
    await expect(mountCheckout(container as any, stripeCheckout(), {}, deps())).rejects.toThrow(
      "no valid Stripe script URL"
    );

    expect(embeddedCheckout.destroy).not.toHaveBeenCalled();
  });

  test("rejects a Stripe script URL from PayPal's host, and a missing one", async () => {
    getConfig.mockResolvedValueOnce({
      ...config,
      stripe: { script_url: "https://www.paypal.com/web-sdk/v6/core" },
    });
    await expect(mountCheckout(container as any, stripeCheckout(), {}, deps())).rejects.toThrow(
      "no valid Stripe script URL"
    );

    getConfig.mockResolvedValueOnce({ paypal: config.paypal });
    await expect(mountCheckout(container as any, stripeCheckout(), {}, deps())).rejects.toThrow(
      "no valid Stripe script URL"
    );
    expect(loadScript).not.toHaveBeenCalled();
  });

  describe("Wix Payment Element", () => {
    const wixCheckout = (): MountableCheckout => ({
      checkout_id: "ORDER1",
      currency: "usd",
      embedded: {
        provider: "wix",
        client_id: "client-1",
      } satisfies WixEmbeddedCheckout,
    });

    function installWix(confirmPayment = vi.fn().mockResolvedValue({ status: "succeeded" })) {
      const handlers: Record<string, () => void> = {};
      const element = {
        mount: vi.fn().mockResolvedValue(undefined),
        on: vi.fn((event: string, handler: () => void) => (handlers[event] = handler)),
        confirmPayment,
        destroy: vi.fn(),
      };
      const create = vi.fn(() => element);
      const wpe = vi.fn(() => ({ create }));
      loadScript.mockImplementation(async () => {
        (window as any).wpe = wpe;
      });
      vi.stubGlobal("document", {
        createElement: (tag: string) => new FakeElement(tag),
        documentElement: { lang: "de-DE" },
      });
      return {
        wpe,
        create,
        element,
        ready: () => handlers.ready(),
        loadError: () => handlers.loaderror(),
      };
    }

    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

    test("mounts the element with no button of its own, and destroy removes it", async () => {
      const { wpe, create, element } = installWix();

      const mount = await mountCheckout(container as any, wixCheckout(), {}, deps());

      expect(loadScript).toHaveBeenCalledWith(
        "https://tpa.wixapps.net/payment-elements/payment-elements.js"
      );
      expect(wpe).toHaveBeenCalledWith({ getAccessToken: expect.any(Function), locale: "de" });
      expect(create).toHaveBeenCalledWith("checkout", { intentId: "ORDER1" });
      expect(container.children).toHaveLength(1);
      expect(element.mount).toHaveBeenCalledWith(container.children[0]);

      mount.destroy();
      mount.destroy();
      expect(container.children).toHaveLength(0);
      expect(element.destroy).toHaveBeenCalledTimes(1);
    });

    describe("visitor access token", () => {
      let fetchMock: ReturnType<typeof vi.fn>;
      const tokenResponse = (n: number, expiresIn = 3600) => ({
        ok: true,
        status: 200,
        json: async () => ({ access_token: `access-${n}`, refresh_token: `refresh-${n}`, expires_in: expiresIn }),
      });
      const bodies = () => fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body));

      beforeEach(() => {
        let n = 0;
        fetchMock = vi.fn(async () => tokenResponse(++n));
        vi.stubGlobal("fetch", fetchMock);
      });

      async function mountedGetAccessToken(wpe = installWix().wpe) {
        await mountCheckout(container as any, wixCheckout(), {}, deps());
        return wpe.mock.calls.at(-1)![0].getAccessToken;
      }

      test("mints an anonymous visitor once and shares it across calls and mounts", async () => {
        const { wpe } = installWix();
        const first = await mountedGetAccessToken(wpe);
        await expect(Promise.all([first(), first()])).resolves.toEqual(["access-1", "access-1"]);
        const second = await mountedGetAccessToken(wpe);
        await expect(second()).resolves.toBe("access-1");

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(fetchMock).toHaveBeenCalledWith("https://www.wixapis.com/oauth2/token", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ clientId: "client-1", grantType: "anonymous" }),
        });
      });

      test("renews through the refresh token when asked or when it expires", async () => {
        const getAccessToken = await mountedGetAccessToken();
        fetchMock.mockResolvedValueOnce(tokenResponse(1, 30));
        await getAccessToken();

        await expect(getAccessToken()).resolves.toBe("access-1");
        await expect(getAccessToken({ renew: true })).resolves.toBe("access-2");

        expect(bodies().slice(1)).toEqual([
          { refresh_token: "refresh-1", grantType: "refresh_token" },
          { refresh_token: "refresh-1", grantType: "refresh_token" },
        ]);
      });

      test("gives callers during a renewal the renewed token", async () => {
        const { wpe } = installWix();
        const first = await mountedGetAccessToken(wpe);
        const second = await mountedGetAccessToken(wpe);
        await first();

        const renewing = first({ renew: true });
        await expect(second()).resolves.toBe("access-2");
        await expect(renewing).resolves.toBe("access-2");
        expect(fetchMock).toHaveBeenCalledTimes(2);
      });

      test("mints a new visitor when the refresh fails", async () => {
        const getAccessToken = await mountedGetAccessToken();
        await getAccessToken();
        fetchMock.mockResolvedValueOnce({ ok: false, status: 400 });

        await expect(getAccessToken({ renew: true })).resolves.toBe("access-2");

        expect(bodies().map((body) => body.grantType)).toEqual([
          "anonymous",
          "refresh_token",
          "anonymous",
        ]);
      });

      test("throws when the token can't be minted, and tries again on the next call", async () => {
        const getAccessToken = await mountedGetAccessToken();
        fetchMock.mockResolvedValueOnce({ ok: false, status: 503 });

        await expect(getAccessToken()).rejects.toThrow(
          "The Wix anonymous token request failed with status 503"
        );
        await expect(getAccessToken()).resolves.toBe("access-1");
      });
    });

    test("rejects a checkout without a client ID before fetching the config", async () => {
      installWix();
      const checkout = { ...wixCheckout(), embedded: { provider: "wix" as const } };

      await expect(mountCheckout(container as any, checkout, {}, deps())).rejects.toThrow(
        "no client ID"
      );
      expect(getConfig).not.toHaveBeenCalled();
    });

    test("reports readiness and ignores pay() until the element is ready", async () => {
      const { element, ready, loadError } = installWix();
      const onReadyChange = vi.fn();
      const mount = await mountCheckout(container as any, wixCheckout(), { onReadyChange }, deps());
      await flush();

      await mount.pay!();
      expect(element.confirmPayment).not.toHaveBeenCalled();

      ready();
      loadError();
      await mount.pay!();
      expect(element.confirmPayment).not.toHaveBeenCalled();
      ready();
      expect(onReadyChange.mock.calls).toEqual([[true], [false], [true]]);
    });

    test("reports a ready that came during mount only once the app holds the mount", async () => {
      const { element, ready } = installWix();
      element.mount.mockImplementation(async () => ready());
      const onReadyChange = vi.fn();

      await mountCheckout(container as any, wixCheckout(), { onReadyChange }, deps());
      expect(onReadyChange).not.toHaveBeenCalled();
      await flush();

      expect(onReadyChange.mock.calls).toEqual([[true]]);
    });

    test("rejects and cleans up when the element fails to mount", async () => {
      const { element } = installWix();
      element.mount.mockRejectedValue(new Error("auth failed"));

      await expect(mountCheckout(container as any, wixCheckout(), {}, deps())).rejects.toThrow(
        "auth failed"
      );
      expect(container.children).toHaveLength(0);
      expect(element.destroy).toHaveBeenCalledTimes(1);
    });

    test("confirms inside the call, completes the checkout, and refuses to pay twice", async () => {
      const { element, ready } = installWix();
      completeCheckout.mockResolvedValue({ checkout_id: "ORDER1", status: "paid" });
      const onComplete = vi.fn();
      const mount = await mountCheckout(container as any, wixCheckout(), { onComplete }, deps());
      ready();

      const paying = mount.pay!();
      expect(element.confirmPayment).toHaveBeenCalledTimes(1);
      await mount.pay!();
      await paying;

      expect(element.confirmPayment).toHaveBeenCalledTimes(1);
      expect(completeCheckout).toHaveBeenCalledWith("ORDER1");
      expect(onComplete).toHaveBeenCalledWith({ checkout_id: "ORDER1", status: "paid" });
      await mount.pay!();
      expect(element.confirmPayment).toHaveBeenCalledTimes(1);
    });

    test("doesn't charge again when completing the checkout fails after the payment", async () => {
      const { element, ready } = installWix();
      const failure = Object.assign(new Error("closed"), { status: 409 });
      completeCheckout.mockRejectedValue(failure);
      const onError = vi.fn();
      const mount = await mountCheckout(container as any, wixCheckout(), { onError }, deps());
      ready();

      await mount.pay!();
      await mount.pay!();

      expect(onError).toHaveBeenCalledWith(failure);
      expect(completeCheckout).toHaveBeenCalledTimes(1);
      expect(element.confirmPayment).toHaveBeenCalledTimes(1);
    });

    test("tries completing a paid checkout again after a network or server failure", async () => {
      vi.useFakeTimers();
      try {
        const { ready } = installWix();
        const result = { checkout_id: "ORDER1", status: "paid" };
        completeCheckout
          .mockRejectedValueOnce(new Error("network"))
          .mockRejectedValueOnce(Object.assign(new Error("unavailable"), { status: 502 }))
          .mockResolvedValueOnce(result);
        const onComplete = vi.fn();
        const onError = vi.fn();
        const mount = await mountCheckout(container as any, wixCheckout(), { onComplete, onError }, deps());
        ready();

        const paying = mount.pay!();
        await vi.runAllTimersAsync();
        await paying;

        expect(completeCheckout).toHaveBeenCalledTimes(3);
        expect(onComplete).toHaveBeenCalledWith(result);
        expect(onError).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });

    test("reports a paid checkout that still can't be completed after three tries", async () => {
      vi.useFakeTimers();
      try {
        const { ready } = installWix();
        const failure = new Error("network");
        completeCheckout.mockRejectedValue(failure);
        const onError = vi.fn();
        const mount = await mountCheckout(container as any, wixCheckout(), { onError }, deps());
        ready();

        const paying = mount.pay!();
        await vi.runAllTimersAsync();
        await paying;

        expect(completeCheckout).toHaveBeenCalledTimes(3);
        expect(onError).toHaveBeenCalledWith(failure);
      } finally {
        vi.useRealTimers();
      }
    });

    test("completes a payment that succeeds after destroy(), without calling back", async () => {
      let succeed!: (result: { status: "succeeded" }) => void;
      const { ready } = installWix(vi.fn(() => new Promise((resolve) => (succeed = resolve))));
      completeCheckout.mockResolvedValue({ checkout_id: "ORDER1", status: "paid" });
      const onComplete = vi.fn();
      const mount = await mountCheckout(container as any, wixCheckout(), { onComplete }, deps());
      ready();

      const paying = mount.pay!();
      mount.destroy();
      succeed({ status: "succeeded" });
      await paying;

      expect(completeCheckout).toHaveBeenCalledWith("ORDER1");
      expect(onComplete).not.toHaveBeenCalled();
    });

    test("reports a canceled payment and lets the buyer try again", async () => {
      const { element, ready } = installWix(vi.fn().mockResolvedValue({ status: "canceled" }));
      const onCancel = vi.fn();
      const mount = await mountCheckout(container as any, wixCheckout(), { onCancel }, deps());
      ready();

      await mount.pay!();
      await mount.pay!();

      expect(onCancel).toHaveBeenCalledTimes(2);
      expect(completeCheckout).not.toHaveBeenCalled();
      expect(element.confirmPayment).toHaveBeenCalledTimes(2);
    });

    test("reports a failed payment and refuses another, since the element does", async () => {
      const failure = new Error("frame gone");
      const { element, ready } = installWix(vi.fn().mockRejectedValue(failure));
      const onError = vi.fn();
      const mount = await mountCheckout(container as any, wixCheckout(), { onError }, deps());
      ready();

      await mount.pay!();
      await mount.pay!();

      expect(onError).toHaveBeenCalledWith(failure);
      expect(element.confirmPayment).toHaveBeenCalledTimes(1);
    });

    test("rejects a script URL from another host and adds no script", async () => {
      installWix();
      getConfig.mockResolvedValue({ ...config, wix: { script_url: "https://js.stripe.com/v3/" } });

      await expect(mountCheckout(container as any, wixCheckout(), {}, deps())).rejects.toThrow(
        "no valid Wix script URL"
      );
      expect(loadScript).not.toHaveBeenCalled();
    });
  });

  test("rejects a redirect checkout", async () => {
    const checkout = { checkout_id: "cs_1", currency: "usd", embedded: null };

    await expect(mountCheckout(container as any, checkout, {}, deps())).rejects.toThrow(
      "isn't embedded"
    );
    expect(getConfig).not.toHaveBeenCalled();
  });

  test("rejects outside a browser", async () => {
    vi.stubGlobal("window", undefined);
    const checkout = { checkout_id: "ORDER1", currency: "usd", embedded: paypalEmbedded() };

    await expect(mountCheckout(container as any, checkout, {}, deps())).rejects.toThrow(
      "requires a browser"
    );
  });
});

describe("loadScript", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("adds one async script per URL and retries after a failure", async () => {
    vi.resetModules();
    const { loadScript } = await import("../../src/modules/payments-checkout.ts");
    const scripts: any[] = [];
    vi.stubGlobal("document", {
      createElement: () => ({ remove: vi.fn() }),
      head: { appendChild: (script: any) => scripts.push(script) },
    });

    const first = loadScript("https://example.com/a.js");
    expect(loadScript("https://example.com/a.js")).toBe(first);
    expect(scripts).toHaveLength(1);
    expect(scripts[0]).toMatchObject({ src: "https://example.com/a.js", async: true });

    scripts[0].onerror();
    await expect(first).rejects.toThrow("Failed to load https://example.com/a.js");
    expect(scripts[0].remove).toHaveBeenCalled();

    const retry = loadScript("https://example.com/a.js");
    expect(scripts).toHaveLength(2);
    scripts[1].onload();
    await expect(retry).resolves.toBeUndefined();
  });
});

describe("payments config", () => {
  const appId = "test-app-id";
  const serverUrl = "https://base44.app";
  const configPath = `/api/apps/${appId}/payments/config`;
  const config = {
    paypal: { script_url: "https://www.sandbox.paypal.com/web-sdk/v6/core" },
    stripe: { script_url: "https://js.stripe.com/v3/" },
  };
  const checkout: MountableCheckout = {
    checkout_id: "cs_1",
    currency: "usd",
    embedded: { provider: "stripe", publishable_key: "pk_test_1", client_secret: "s" },
  };

  afterEach(() => {
    nock.cleanAll();
    vi.unstubAllGlobals();
  });

  async function setup() {
    vi.resetModules();
    const { createClient: create } = await import("../../src/index.ts");
    const base44 = create({ serverUrl, appId, token: "user-token", analytics: { enabled: false } });
    // Stripe is already on the page, so no script tag is needed.
    const stripe = {
      initEmbeddedCheckout: vi.fn(async () => ({ mount: vi.fn(), destroy: vi.fn() })),
    };
    vi.stubGlobal("window", { Stripe: vi.fn(() => stripe) });
    vi.stubGlobal("document", {});
    return base44;
  }

  test("is fetched once and reused for later mounts", async () => {
    const base44 = await setup();
    const scope = nock(serverUrl).get(configPath).once().reply(200, config);

    await base44.payments.mountCheckout({} as any, checkout);
    await base44.payments.mountCheckout({} as any, checkout);

    expect(scope.isDone()).toBe(true);
  });

  test("is fetched again after a failed fetch", async () => {
    const base44 = await setup();
    const scope = nock(serverUrl)
      .get(configPath)
      .reply(503, { error: { code: "provider_unavailable", message: "Down", details: {} } })
      .get(configPath)
      .reply(200, config);

    await expect(base44.payments.mountCheckout({} as any, checkout)).rejects.toThrow("Down");
    await base44.payments.mountCheckout({} as any, checkout);

    expect(scope.isDone()).toBe(true);
  });
});

describe("preloadCheckout", () => {
  const appId = "test-app-id";
  const serverUrl = "https://base44.app";
  const configPath = `/api/apps/${appId}/payments/config`;
  const scriptUrl = "https://www.sandbox.paypal.com/web-sdk/v6/core";

  afterEach(() => {
    nock.cleanAll();
    vi.unstubAllGlobals();
  });

  async function setup() {
    vi.resetModules();
    const { createClient: create } = await import("../../src/index.ts");
    const scripts: any[] = [];
    vi.stubGlobal("window", {});
    vi.stubGlobal("document", {
      createElement: () => ({ remove: vi.fn() }),
      head: { appendChild: (script: any) => scripts.push(script) },
    });
    const base44 = create({ serverUrl, appId, token: "user-token", analytics: { enabled: false } });
    return { base44, scripts };
  }

  test("fetches the config and loads the script once across calls", async () => {
    const { base44, scripts } = await setup();
    const scope = nock(serverUrl).get(configPath).once().reply(200, { paypal: { script_url: scriptUrl } });

    const preload = base44.payments.preloadCheckout("paypal");
    await vi.waitFor(() => expect(scripts).toHaveLength(1));
    scripts[0].onload();
    await expect(preload).resolves.toBeUndefined();
    base44.payments.preloadCheckout("paypal");

    expect(scripts[0].src).toBe(scriptUrl);
    expect(scripts).toHaveLength(1);
    expect(scope.isDone()).toBe(true);
  });

  test("loads the Wix Payment Element script", async () => {
    const { base44, scripts } = await setup();
    const wixScript = "https://tpa.wixapps.net/payment-elements/payment-elements.js";
    nock(serverUrl).get(configPath).reply(200, { wix: { script_url: wixScript } });

    const preload = base44.payments.preloadCheckout("wix");
    await vi.waitFor(() => expect(scripts).toHaveLength(1));
    scripts[0].onload();

    await expect(preload).resolves.toBeUndefined();
    expect(scripts[0].src).toBe(wixScript);
  });

  test("resolves without loading anything when the config has no valid script URL", async () => {
    const { base44, scripts } = await setup();
    nock(serverUrl).get(configPath).reply(200, { paypal: { script_url: "https://evil.example.com/sdk.js" } });

    await expect(base44.payments.preloadCheckout("paypal")).resolves.toBeUndefined();
    expect(scripts).toHaveLength(0);
  });

  test("resolves when the config fetch fails", async () => {
    const { base44 } = await setup();
    nock(serverUrl)
      .get(configPath)
      .reply(503, { error: { code: "provider_unavailable", message: "Down", details: {} } });

    await expect(base44.payments.preloadCheckout("paypal")).resolves.toBeUndefined();
  });
});
