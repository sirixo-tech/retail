import test from "node:test";
import assert from "node:assert/strict";
import { sanitizeReceiptHtml } from "../apps/console/app/lib/sanitize-html.ts";
import {
  buildScaleBarcodeValue,
  computeEan13CheckDigit,
  defaultWeighingScaleConfig,
  isValidEan13,
  parseScaleBarcode,
  parseWeightFromSerialLine,
} from "../apps/console/app/lib/weighing-scale.ts";

test("sanitizeReceiptHtml strips script, svg, iframe, event handlers, and javascript: URIs", () => {
  const dirty =
    '<div onclick="alert(1)"><b>Receipt #1001</b><script>fetch("https://evil.test")</script><svg onload="alert(2)"></svg><iframe src="https://evil.test"></iframe><a href="javascript:alert(3)">Pay</a></div>';
  const clean = sanitizeReceiptHtml(dirty);

  assert.ok(clean.includes("Receipt #1001"));
  assert.ok(!clean.includes("<script"));
  assert.ok(!clean.includes("<svg"));
  assert.ok(!clean.includes("<iframe"));
  assert.ok(!clean.includes("onclick="));
  assert.ok(!clean.includes("javascript:"));
});

test("EAN-13 Mod-10 check digit and validation work for GS1 India and internal 25-29 prefixes", () => {
  const base12 = "250000123456";
  const check = computeEan13CheckDigit(base12);
  const full13 = `${base12}${check}`;

  assert.equal(full13.length, 13);
  assert.equal(isValidEan13(full13), true);
  assert.equal(isValidEan13(`${base12}${(Number(check) + 1) % 10}`), false);
});

test("parseScaleBarcode parses 20-series weight & 21-series price scale labels without misclassifying 25-29 internal EAN-13", () => {
  const eanCfg = {
    ...defaultWeighingScaleConfig,
    barcodeType: "ean13",
    barcodePrefix: "20",
    barcodeCarries: "weight_grams",
  };

  const built = buildScaleBarcodeValue("00421", "421", 1.25, 0, eanCfg);
  assert.equal(built.symbology, "EAN13");
  assert.equal(isValidEan13(built.code), true);

  const parsedWeight = parseScaleBarcode(built.code, eanCfg);
  assert.equal(parsedWeight.isScale, true);
  assert.equal(parsedWeight.sku, "00421");
  assert.equal(parsedWeight.qty, 1.25);

  // GS1 21-series price-embedded fallback
  const priceBase12 = "210042108950";
  const priceEan13 = `${priceBase12}${computeEan13CheckDigit(priceBase12)}`;
  const parsedPrice = parseScaleBarcode(priceEan13, eanCfg);
  assert.equal(parsedPrice.isScale, true);
  assert.equal(parsedPrice.pricePaise, 8950);

  // Q0b: Internal non-weighed EAN-13 starting with 25-29 must NOT be treated as a scale label
  const internalBase12 = "250000998877";
  const internalEan13 = `${internalBase12}${computeEan13CheckDigit(internalBase12)}`;
  const parsedInternal = parseScaleBarcode(internalEan13, eanCfg);
  assert.equal(parsedInternal.isScale, false);
  assert.equal(parsedInternal.sku, internalEan13);
  assert.equal(parsedInternal.qty, 1);
});

test("parseWeightFromSerialLine parses kg and gram frames accurately", () => {
  assert.equal(parseWeightFromSerialLine("ST,GS,+  1.450 kg", "auto"), 1.45);
  assert.equal(parseWeightFromSerialLine("WT: 750 g", "auto"), 0.75);
  assert.equal(parseWeightFromSerialLine("250", "g"), 0.25);
});
