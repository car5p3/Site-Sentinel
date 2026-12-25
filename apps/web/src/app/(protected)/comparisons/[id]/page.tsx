import { ComparisonViewer } from "@/components/comparisons/comparison-viewer";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ComparisonViewer comparisonId={id} />;
}
