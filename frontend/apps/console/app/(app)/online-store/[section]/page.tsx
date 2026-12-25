"use client";

import { use, useEffect } from "react";
import { useRouter } from "next/navigation";
import { OnlineStoreWorkspace, type OnlineStoreSectionId } from "../online-store-workspace";

const VALID_SECTIONS = new Set<OnlineStoreSectionId>([
  "settings",
  "collections",
  "banners",
  "subscribers",
  "shipping",
]);

export default function OnlineStoreSectionPage({ params }: { params: Promise<{ section: string }> }) {
  const { section } = use(params);
  const router = useRouter();

  useEffect(() => {
    if (section === "payments") {
      router.replace("/settings/gateways");
    } else if (section === "taxes") {
      router.replace("/settings/taxes");
    } else if (section === "loyalty") {
      router.replace("/loyalty");
    } else if (section === "orders") {
      router.replace("/orders");
    } else if (section === "invite-codes") {
      router.replace("/online-store/coupons");
    } else if (section === "messages") {
      router.replace("/support");
    } else if (section === "pending-customers" || section === "guest-customers" || section === "registered-customers") {
      router.replace("/customers");
    }
  }, [section, router]);

  if (
    section === "payments" ||
    section === "taxes" ||
    section === "loyalty" ||
    section === "orders" ||
    section === "invite-codes" ||
    section === "messages" ||
    section === "pending-customers" ||
    section === "guest-customers" ||
    section === "registered-customers"
  ) {
    return null;
  }

  const resolvedSection: OnlineStoreSectionId = VALID_SECTIONS.has(section as OnlineStoreSectionId)
    ? (section as OnlineStoreSectionId)
    : "settings";

  return <OnlineStoreWorkspace initialSection={resolvedSection} />;
}
