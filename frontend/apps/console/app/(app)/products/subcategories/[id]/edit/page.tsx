"use client";

import { useParams } from "next/navigation";
import { TaxonomyEditorPage } from "../../../taxonomy-editor";

export default function EditSubCategoryPage() {
  const params = useParams();
  return <TaxonomyEditorPage kind="subcategory" editId={String(params?.id ?? "")} />;
}
