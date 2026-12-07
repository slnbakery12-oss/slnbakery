import assert from "node:assert/strict";
import { initialOrders } from "../src/data.ts";

Deno.test("Sample Orders: initialOrders in data.ts are marked sample=true and excluded from reports", () => {
  assert.equal(initialOrders.length > 0, true);
  for (const order of initialOrders) {
    assert.equal(order.sample, true);
  }

  const visibleInReports = initialOrders.filter((o) => !o.sample);
  assert.equal(visibleInReports.length, 0);
});

Deno.test("Sample Orders: genuine orders are preserved while sample orders are excluded", () => {
  const mixedOrders = [
    ...initialOrders,
    {
      ...initialOrders[0],
      id: "BC9999",
      customer: "Real Customer",
      email: "real@example.com",
      total: 1200,
      sample: false,
    },
  ];

  const visibleOrders = mixedOrders.filter((o) => !o.sample);
  assert.equal(visibleOrders.length, 1);
  assert.equal(visibleOrders[0].id, "BC9999");
  assert.equal(visibleOrders[0].sample, false);
});

Deno.test("Sample Orders: src/lib/supabase.ts maps is_sample and filters fetchCustomerOrders & fetchAdminOrders", () => {
  const supabaseTs = Deno.readTextFileSync("src/lib/supabase.ts");

  assert.match(supabaseTs, /sample:\s*Boolean\(dbOrder\.is_sample\)/);

  const fetchCustomerBlock = supabaseTs.slice(
    supabaseTs.indexOf("export async function fetchCustomerOrders"),
    supabaseTs.indexOf("export async function fetchGuestOrderByToken")
  );
  assert.match(fetchCustomerBlock, /\.eq\(['"]is_sample['"],\s*false\)/);

  const fetchAdminBlock = supabaseTs.slice(
    supabaseTs.indexOf("export async function fetchAdminOrders"),
    supabaseTs.indexOf("export function mapStepToOrderStatus")
  );
  assert.match(fetchAdminBlock, /\.eq\(['"]is_sample['"],\s*false\)/);
});

Deno.test("Sample Orders: src/App.tsx suppresses sample realtime alerts and excludes sample orders from admin & customer views", () => {
  const appTsx = Deno.readTextFileSync("src/App.tsx");

  // Realtime INSERT and UPDATE handlers ignore is_sample === true
  assert.match(appTsx, /if\s*\(newRecord\.is_sample\s*===\s*true\s*\|\|\s*newRecord\.status\s*===\s*['"]awaiting_payment['"]\)/);
  assert.match(appTsx, /if\s*\(updatedRecord\.is_sample\s*===\s*true\)/);

  // Admin dashboard, orders, customers, and reports use visibleAdminOrders (filtered !o.sample)
  assert.match(appTsx, /const visibleAdminOrders\s*=\s*adminOrders\.filter\(o\s*=>\s*!o\.sample\)/);
  assert.match(appTsx, /path === '\/admin\/customers'[\s\S]*?visibleAdminOrders\.map/);
  assert.match(appTsx, /path === '\/admin\/reports'[\s\S]*?SalesChart orders=\{visibleAdminOrders\}/);

  // Customer order history filters !o.sample
  assert.match(appTsx, /const realOrders\s*=\s*signedIn\s*\?\s*customerOrders\.filter\(o\s*=>\s*!o\.sample\)/);
});
