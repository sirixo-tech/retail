"use client";

import { useParams } from "next/navigation";
import { SizeGuideEditorPage } from "../../size-guide-editor";

export default function EditSizeGuidePage() {
  const params = useParams<{ id: string }>();
  return <SizeGuideEditorPage guideId={params?.id} />;
}
