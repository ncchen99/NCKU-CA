import { FormEditor } from "@/components/admin/form-editor";

export const metadata = { title: "編輯表單" };

type Props = { params: Promise<{ form_id: string }> };

export default async function EditFormPage({ params }: Props) {
  const { form_id } = await params;
  return <FormEditor key={form_id} formId={form_id} />;
}
