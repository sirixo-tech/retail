"use client";

import { use } from "react";
import { PurchaseOrderEditor } from "../../purchase-order-editor";

export default function EditPurchasePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  return <PurchaseOrderEditor mode="edit" purchaseId={id} />;
}
