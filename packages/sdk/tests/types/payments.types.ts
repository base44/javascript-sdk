import type {
  Base44Client,
  CheckoutBilling,
  CheckoutElement,
  CreateCheckoutResult,
  MountableCheckout,
} from "../../src/index.js";

declare const base44: Base44Client;
declare const div: HTMLDivElement;
declare const maybeDiv: HTMLElement | null;
declare const checkout: CreateCheckoutResult;

// Any DOM element can hold a checkout, and the full createCheckout() result can be mounted.
const element: CheckoutElement = div;
const mountable: MountableCheckout = checkout;
base44.payments.mountCheckout(element, mountable);

// @ts-expect-error getElementById() can return null, so it needs a check first.
base44.payments.mountCheckout(maybeDiv, checkout);

// @ts-expect-error Creating checkouts is service role only.
base44.payments.createCheckout;

// @ts-expect-error Refunds are service role only.
base44.payments.refund;

// @ts-expect-error The service role runs in backend code, where there is nothing to mount.
base44.asServiceRole.payments.mountCheckout;

// PayPal can create its checkout on click; the mount can grey the button out until a form is valid.
base44.payments
  .mountCheckout(div, { provider: "paypal", currency: "usd", intent: "capture", createCheckout: async () => checkout })
  .then((mount) => mount.setDisabled(true));

// @ts-expect-error Only PayPal creates its checkout on click: Stripe needs its session to render.
base44.payments.mountCheckout(div, { provider: "stripe", currency: "usd", intent: "capture", createCheckout: async () => checkout });

// The embedded data narrows by provider, and Base44 Payments renders the Wix Payment Element.
if (checkout.embedded?.provider === "wix") {
  checkout.embedded.client_id satisfies string | undefined;
  // @ts-expect-error Only PayPal has a merchant ID.
  checkout.embedded.merchant_id;
}

base44.payments.preloadCheckout("paypal");

base44.payments.preloadCheckout("wix");

// @ts-expect-error Only supported checkout providers have a script to preload.
base44.payments.preloadCheckout("square");

// Base44 Payments pays from the app's own button, so pay() is optional on the mount.
base44.payments
  .mountCheckout(div, checkout, { onReadyChange: (ready: boolean) => ready })
  .then((mount) => mount.pay?.() satisfies Promise<void> | undefined);

base44.asServiceRole.payments.listPurchases({ buyer_email: "buyer@example.com" });

// @ts-expect-error Only the service role can filter by another buyer's email.
base44.payments.listPurchases({ buyer_email: "buyer@example.com" });

// Base44 Payments takes a billing address in the same shape as a shipping address.
const billing: CheckoutBilling = { address: { name: "Ada Lovelace", line1: "1 Main St", country: "US" } };
base44.asServiceRole.payments.createCheckout({ items: [], success_path: "/thank-you", presentation: "embedded", billing });

// @ts-expect-error Billing needs an address, as the backend requires one.
base44.asServiceRole.payments.createCheckout({ items: [], success_path: "/thank-you", billing: {} });

// @ts-expect-error A billing address needs a name, like a shipping address.
base44.asServiceRole.payments.createCheckout({ items: [], success_path: "/thank-you", billing: { address: { line1: "1 Main St", country: "US" } } });

// @ts-expect-error A billing address needs a country, like a shipping address.
base44.asServiceRole.payments.createCheckout({ items: [], success_path: "/thank-you", billing: { address: { name: "Ada Lovelace", line1: "1 Main St" } } });

// Base44 Payments takes a shipping fee, tax, and a discount as integers in minor units.
base44.asServiceRole.payments.createCheckout({
  items: [{ name: "T-shirt", amount: 2500, quantity: 1, shippable: true }],
  success_path: "/thank-you",
  presentation: "embedded",
  shipping: { amount: 500 },
  tax: 120,
  discount: 200,
});

// @ts-expect-error Charges are integers in minor units, not decimal strings.
base44.asServiceRole.payments.createCheckout({ items: [], success_path: "/thank-you", tax: "1.20" });
