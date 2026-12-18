import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  getPaymentStatusMeta,
  getRetailerNextStep,
  getRetailerStatusMeta,
  getSupplierNextSteps,
  getSupplierStageMeta,
  isQuotationAccepted,
  resolveRetailerStage,
  resolveSupplierColumn,
} from "./po-status.ts";

describe("po-status: Retailer stage resolution, meta & next step", () => {
  it("maps quote requested / pending POs to step 1 and Nudge supplier", () => {
    const po = { status: "submitted", quotation_status: "requested", lifecycle_stage: "po_created" };
    assert.equal(resolveRetailerStage(po), "quote_requested");
    const meta = getRetailerStatusMeta(po);
    assert.equal(meta.label, "Quote Requested");
    assert.equal(meta.tone, "amber");
    assert.equal(meta.progressCount, 1);
    assert.equal(meta.banner, "Waiting for supplier quotation");
    const step = getRetailerNextStep(po);
    assert.equal(step.id, "nudge_supplier");
    assert.equal(step.label, "Nudge supplier");
    assert.equal(step.variant, "secondary");
  });

  it("maps quote received POs to step 2 with quotation banner and primary Review quotation", () => {
    const po = {
      lifecycle_stage: "quotation_sent",
      quotation_status: "submitted",
      latest_quotation_number: "QT-00003",
    };
    assert.equal(resolveRetailerStage(po), "quote_received");
    const meta = getRetailerStatusMeta(po);
    assert.equal(meta.label, "Quote Received");
    assert.equal(meta.tone, "purple");
    assert.equal(meta.progressCount, 2);
    assert.equal(meta.banner, "Quotation QT-00003 is ready to accept");
    const step = getRetailerNextStep(po);
    assert.equal(step.id, "review_quotation");
    assert.equal(step.variant, "primary");
  });

  it("maps ordered POs to step 3, optional ETA banner, and soft Track order", () => {
    const po = { lifecycle_stage: "order_confirmed", supplier_delivery_date: "2026-12-08" };
    assert.equal(resolveRetailerStage(po), "ordered");
    const meta = getRetailerStatusMeta(po);
    assert.equal(meta.tone, "blue");
    assert.equal(meta.progressCount, 3);
    assert.match(meta.banner ?? "", /^Delivery expected /);
    const step = getRetailerNextStep(po);
    assert.equal(step.id, "track_order");
    assert.equal(step.variant, "soft");
  });

  it("maps dispatched/delivered POs to step 4 and primary Review GRN / Receive", () => {
    const po = { lifecycle_stage: "order_delivered", delivery_qr_token: "GRN-ABC123" };
    assert.equal(resolveRetailerStage(po), "delivered_grn");
    const meta = getRetailerStatusMeta(po);
    assert.equal(meta.progressCount, 4);
    assert.equal(meta.banner, "Delivery arrived. Scan supplier QR to open GRN");
    const step = getRetailerNextStep(po);
    assert.equal(step.id, "review_grn");
    assert.equal(step.label, "Review GRN / Receive");
    assert.equal(step.variant, "primary");
  });

  it("maps received / payment_clearance POs to step 5 and secondary View GRN", () => {
    const po = { lifecycle_stage: "payment_clearance", status: "fully_received" };
    assert.equal(resolveRetailerStage(po), "received");
    const meta = getRetailerStatusMeta(po);
    assert.equal(meta.label, "Received");
    assert.equal(meta.tone, "green");
    assert.equal(meta.progressCount, 5);
    assert.equal(meta.banner, null);
    assert.equal(getRetailerNextStep(po).id, "view_grn");
  });

  it("maps payment status pills accurately", () => {
    assert.deepEqual(getPaymentStatusMeta("paid"), { label: "Paid", tone: "green" });
    assert.deepEqual(getPaymentStatusMeta("partial"), { label: "Partial", tone: "amber" });
    assert.deepEqual(getPaymentStatusMeta("unpaid"), { label: "Unpaid", tone: "red" });
  });
});

describe("po-status: Supplier 4-column pipeline, badges & next steps", () => {
  it("routes new POs to New column and respects canCreateQuotation role guard", () => {
    const po = { lifecycle_stage: "po_created", supplier_stage: "new", quotations: [] };
    assert.equal(resolveSupplierColumn(po), "new");
    const supplierSteps = getSupplierNextSteps(po, { deliveryQrEnabled: true, canCreateQuotation: true });
    assert.equal(supplierSteps.length, 1);
    assert.equal(supplierSteps[0].id, "create_quotation");
    assert.equal(supplierSteps[0].variant, "primary");

    const retailerSteps = getSupplierNextSteps(po, { deliveryQrEnabled: true, canCreateQuotation: false });
    assert.equal(retailerSteps[0].id, "view_detail");
  });

  it("routes quoted-waiting vs quoted-accepted POs correctly", () => {
    const waiting = {
      lifecycle_stage: "quotation_sent",
      quotation_status: "submitted",
      quotations: [{ id: "q1", quote_number: "QT-00003", status: "sent" }],
    };
    assert.equal(resolveSupplierColumn(waiting), "quoted");
    assert.equal(isQuotationAccepted(waiting), false);
    const waitingMeta = getSupplierStageMeta(waiting);
    assert.equal(waitingMeta.note, "Waiting for retailer to accept");
    assert.deepEqual(waitingMeta.quoteBadge, { label: "QT-00003 sent", tone: "purple" });
    assert.equal(
      getSupplierNextSteps(waiting, { deliveryQrEnabled: true, canCreateQuotation: true })[0].id,
      "view_quotation",
    );

    const accepted = {
      lifecycle_stage: "quotation_accepted",
      quotation_status: "accepted",
      quotations: [{ id: "q2", quote_number: "QT-00002", status: "accepted" }],
    };
    assert.equal(resolveSupplierColumn(accepted), "quoted");
    assert.equal(isQuotationAccepted(accepted), true);
    const acceptedMeta = getSupplierStageMeta(accepted);
    assert.equal(acceptedMeta.note, null);
    assert.deepEqual(acceptedMeta.quoteBadge, { label: "QT-00002 accepted", tone: "green" });
    assert.equal(
      getSupplierNextSteps(accepted, { deliveryQrEnabled: true, canCreateQuotation: true })[0].id,
      "confirm_order",
    );
  });

  it("routes confirmed POs to Confirmed column with Set delivery date + Mark delivered", () => {
    const po = { lifecycle_stage: "order_confirmed", supplier_delivery_date: "2026-12-13" };
    assert.equal(resolveSupplierColumn(po), "confirmed");
    const steps = getSupplierNextSteps(po, { deliveryQrEnabled: true, canCreateQuotation: true });
    assert.deepEqual(
      steps.map((s) => s.id),
      ["set_delivery_date", "mark_delivered"],
    );
  });

  it("routes delivered POs to Delivered column and gates Show delivery QR by deliveryQrEnabled", () => {
    const po = { lifecycle_stage: "order_delivered", delivery_qr_token: "GRN-XYZ" };
    assert.equal(resolveSupplierColumn(po), "delivered");

    const qrOn = getSupplierNextSteps(po, { deliveryQrEnabled: true, canCreateQuotation: true });
    assert.equal(qrOn[0].id, "show_delivery_qr");

    const qrOff = getSupplierNextSteps(po, { deliveryQrEnabled: false, canCreateQuotation: true });
    assert.equal(qrOff[0].id, "view_detail");
  });
});
