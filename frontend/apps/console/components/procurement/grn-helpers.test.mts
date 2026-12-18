import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildGrnSubmitPayload,
  deriveGrnJourneyStep,
  getGrnHeaderStatus,
  getGrnLineBadge,
  type GrnLineDraft,
} from "./grn-helpers.ts";

describe("grn-helpers: byte-for-byte POST payload regression", () => {
  it("matches the original inline payload builder byte-for-byte", () => {
    const lines: GrnLineDraft[] = [
      {
        id: "line-1",
        store_item_id: "item-1",
        name: "Artisan Bread",
        sku: "17653080",
        ordered_qty: 12,
        cost_paise: 200000,
        received_qty: 12,
        exception: "",
        exception_qty: 0,
        batch_number: "  BATCH-01  ",
        expires_on: "2026-12-31",
        notes: "",
      },
      {
        id: "line-2",
        store_item_id: "item-2",
        name: "Organic Milk",
        sku: "890123",
        ordered_qty: 10,
        cost_paise: 6500,
        received_qty: 8,
        exception: "damaged",
        exception_qty: 2,
        batch_number: "   ",
        expires_on: "",
        notes: "2 cartons crushed  ",
      },
    ];
    const challanNote = "  Challan #CH-44  ";
    const uuid = "019a0000-0000-7000-8000-000000000001";

    // Original inline serialization from receive/page.tsx before redesign
    const legacyJson = JSON.stringify({
      client_uuid: uuid,
      lines: lines.map((l) => ({
        line_id: l.id,
        store_item_id: l.store_item_id,
        received_qty: l.received_qty,
        exception: l.exception || undefined,
        exception_qty: l.exception ? l.exception_qty : undefined,
        batch_number: l.batch_number.trim() || undefined,
        expires_on: l.expires_on || undefined,
        notes: (l.notes || challanNote).trim() || undefined,
      })),
    });

    const newJson = JSON.stringify(buildGrnSubmitPayload(lines, challanNote, uuid));
    assert.equal(newJson, legacyJson);
  });
});

describe("grn-helpers: line badge derivation", () => {
  it("returns Matches order when good qty equals ordered and no exception", () => {
    assert.deepEqual(
      getGrnLineBadge({ ordered_qty: 12, received_qty: 12, exception: "", exception_qty: 0 }),
      { label: "Matches order", tone: "green" },
    );
  });

  it("returns exception label when damaged or rejected", () => {
    assert.deepEqual(
      getGrnLineBadge({ ordered_qty: 12, received_qty: 10, exception: "damaged", exception_qty: 2 }),
      { label: "2 damaged", tone: "red" },
    );
    assert.deepEqual(
      getGrnLineBadge({ ordered_qty: 12, received_qty: 11, exception: "rejected", exception_qty: 1 }),
      { label: "1 rejected", tone: "red" },
    );
  });

  it("returns short/excess diff when qty differs without explicit exception", () => {
    assert.deepEqual(
      getGrnLineBadge({ ordered_qty: 12, received_qty: 10, exception: "", exception_qty: 0 }),
      { label: "2 short", tone: "amber" },
    );
    assert.deepEqual(
      getGrnLineBadge({ ordered_qty: 12, received_qty: 14, exception: "", exception_qty: 0 }),
      { label: "2 excess", tone: "amber" },
    );
  });
});

describe("grn-helpers: journey step & header status", () => {
  it("maps order_delivered to GRN verification (index 5)", () => {
    assert.equal(deriveGrnJourneyStep({ lifecycle_stage: "order_delivered", status: "sent" }), 5);
    assert.deepEqual(getGrnHeaderStatus({ lifecycle_stage: "order_delivered", status: "sent" }), {
      label: "Awaiting verification",
      tone: "amber",
    });
  });

  it("maps payment_clearance + paid to all completed (index 7)", () => {
    assert.equal(
      deriveGrnJourneyStep({ lifecycle_stage: "payment_clearance", status: "fully_received", payment_status: "paid" }),
      7,
    );
    assert.deepEqual(
      getGrnHeaderStatus({ lifecycle_stage: "payment_clearance", status: "fully_received", payment_status: "paid" }),
      { label: "GRN verified", tone: "green" },
    );
  });
});
