"use client";

import { useParams } from "next/navigation";
import { TaxonomyEditorPage } from "../../../taxonomy-editor";

export default function EditBrandPage() {
  const params = useParams();
  return <TaxonomyEditorPage kind="brand" editId={String(params?.id ?? "")} />;
}
