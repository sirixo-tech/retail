"use client";

import { useParams } from "next/navigation";
import { PromotionFormStudio } from "../../promotion-form-studio";

export default function EditPromotionPage() {
  const params = useParams<{ id: string }>();
  const id = String(params?.id ?? "");
  return <PromotionFormStudio mode="edit" promotionId={id} />;
}
