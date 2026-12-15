import { FormEditor } from "@/components/admin/form-editor";

export const metadata = { title: "建立表單" };

type Props = { searchParams: Promise<{ template?: string | string[] }> };

export default async function NewFormPage({ searchParams }: Props) {
  const { template } = await searchParams;
  const templateKey = Array.isArray(template) ? template[0] : template;
  return <FormEditor key={templateKey ?? "blank"} templateKey={templateKey} />;
}
