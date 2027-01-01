import DraftDesk from "@/components/DraftDesk";
export default async function DraftPage({ params }: { params: Promise<{ id: string }> }) {
  return <DraftDesk id={(await params).id} />;
}
