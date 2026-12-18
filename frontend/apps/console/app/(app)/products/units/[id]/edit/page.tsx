"use client";

import { useParams } from "next/navigation";
import { UnitEditorPage } from "../../unit-editor";

export default function EditUnitPage() {
  const params = useParams<{ id: string }>();
  return <UnitEditorPage unitId={params?.id} />;
}
