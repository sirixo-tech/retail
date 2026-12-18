"use client";

import { useParams } from "next/navigation";
import { TaxonomyEditorPage } from "../../../taxonomy-editor";

export default function EditCategoryPage() {
  const params = useParams();
  return <TaxonomyEditorPage kind="category" editId={String(params?.id ?? "")} />;
}
