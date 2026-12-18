"use client";

import { useParams } from "next/navigation";
import { RoleEditorView } from "../role-editor";

export default function EditRolePage() {
  const params = useParams<{ id: string }>();
  return <RoleEditorView roleId={params?.id} />;
}
